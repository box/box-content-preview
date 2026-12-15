/* eslint-disable no-unused-expressions */
import React from 'react';
import BaseViewer from '../../BaseViewer';
import ControlsRoot from '../../controls/controls-root';
import MarkdownControls from '../MarkdownControls';
import MarkdownControlsV2 from '../MarkdownControlsV2';
import MarkdownViewer from '../MarkdownViewer';
import Popup from '../../../Popup';
import { linkify, Remarkable } from '../../../../third-party/text/3.167.0/remarkable.min.js';
import { TEXT_STATIC_ASSETS_VERSION, SELECTOR_BOX_PREVIEW } from '../../../constants';
import { VIEWER_EVENT } from '../../../events';
import * as util from '../../../util';
import { MARKDOWN_PRINT_STYLES } from '../printStyles';

jest.mock('../../controls/controls-root');

let containerEl;
let markdown;
let rootEl;

describe('lib/viewers/text/MarkdownViewer', () => {
    const setupFunc = BaseViewer.prototype.setup;

    beforeAll(() => {
        global.remarkable = { linkify, Remarkable };
    });

    beforeEach(() => {
        fixture.load('viewers/text/__tests__/MarkdownViewer-test.html');
        containerEl = document.querySelector('.container');
        rootEl = document.querySelector(SELECTOR_BOX_PREVIEW);
        markdown = new MarkdownViewer({
            file: {
                id: 0,
            },
            container: containerEl,
        });

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
        markdown.containerEl = containerEl;
        markdown.rootEl = rootEl;
        markdown.setup();
    });

    afterEach(() => {
        fixture.cleanup();

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (markdown && typeof markdown.destroy === 'function') {
            markdown.destroy();
        }
        markdown = null;
    });

    describe('setup()', () => {
        test('should set up the markdown container', () => {
            expect(markdown.markdownEl).toHaveClass('markdown-body');
        });
    });

    describe('print()', () => {
        test('should print iframe if print is ready', () => {
            jest.spyOn(markdown, 'printIframe').mockImplementation();
            markdown.printReady = true;

            markdown.print();
            expect(markdown.printIframe).toBeCalled();
        });

        test('should prepare printing and show print popup if print is not ready', () => {
            jest.spyOn(markdown, 'preparePrint').mockImplementation();
            markdown.printReady = false;
            markdown.printPopup = {
                destroy: jest.fn(),
                disableButton: jest.fn(),
                show: jest.fn(),
            };

            markdown.print();

            expect(markdown.preparePrint).toBeCalledWith([
                `third-party/text/${TEXT_STATIC_ASSETS_VERSION}/github.min.css`,
                `third-party/text/${TEXT_STATIC_ASSETS_VERSION}/github-markdown.min.css`,
            ]);
            expect(markdown.printPopup.show).toBeCalledWith('Preparing to print...', 'Print', expect.any(Function));
            expect(markdown.printPopup.disableButton).toBeCalled();
        });

        describe('print stylesheets', () => {
            const baseURI = 'https://cdn.example.com/preview/1.0.0/en-US/';
            const staticBaseURI = 'https://static.example.com/preview/';
            let printDocument;

            const getLinkHrefs = () => Array.from(printDocument.head.querySelectorAll('link')).map(link => link.href);

            beforeEach(() => {
                printDocument = document.implementation.createHTMLDocument('print');
                jest.spyOn(util, 'openContentInsideIframe').mockReturnValue({ contentDocument: printDocument });
                markdown.options.location = { baseURI, staticBaseURI };
                markdown.printReady = false;
                markdown.printPopup = { destroy: jest.fn(), disableButton: jest.fn(), show: jest.fn() };
            });

            afterEach(() => {
                delete global.__BCP_NPM_BUILD__;
            });

            test('should link the Markdown stylesheets and preview.css from baseURI in the CDN build', () => {
                markdown.print();

                expect(getLinkHrefs()).toEqual([
                    `${staticBaseURI}third-party/text/${TEXT_STATIC_ASSETS_VERSION}/github.min.css`,
                    `${staticBaseURI}third-party/text/${TEXT_STATIC_ASSETS_VERSION}/github-markdown.min.css`,
                    `${baseURI}preview.css`,
                ]);
            });

            test('should inline the Markdown print styles and request nothing under baseURI in the npm build', () => {
                global.__BCP_NPM_BUILD__ = true;

                markdown.print();

                expect(getLinkHrefs()).toEqual([
                    `${staticBaseURI}third-party/text/${TEXT_STATIC_ASSETS_VERSION}/github.min.css`,
                    `${staticBaseURI}third-party/text/${TEXT_STATIC_ASSETS_VERSION}/github-markdown.min.css`,
                ]);
                expect(printDocument.head.lastElementChild.tagName).toBe('STYLE');
                expect(printDocument.head.lastElementChild.textContent).toBe(MARKDOWN_PRINT_STYLES);
            });
        });

        test('should hide print popup and print iframe when print button is clicked', () => {
            jest.spyOn(markdown, 'preparePrint').mockImplementation();
            markdown.printPopup = new Popup(containerEl);
            jest.spyOn(markdown.printPopup, 'isButtonDisabled').mockReturnValue(false);
            jest.spyOn(markdown.printPopup, 'hide').mockImplementation();
            jest.spyOn(markdown, 'printIframe').mockImplementation();

            markdown.print();
            const event = {
                preventDefault: () => {},
                stopPropagation: () => {},
                target: markdown.printPopup.buttonEl,
            };
            markdown.printPopup.popupClickHandler(event);

            expect(markdown.printPopup.hide).toBeCalled();
            expect(markdown.printIframe).toBeCalled();
        });
    });

    describe('finishLoading()', () => {
        test('should parse markdown and insert with innerHTML', () => {
            const content = '* sample markdown';
            const expectedMarkdown = '<ul>\n<li>sample markdown</li>\n</ul>';
            markdown.finishLoading(content);

            expect(markdown.markdownEl.innerHTML).toContain(expectedMarkdown);
        });

        test('should use custom renderer for links to add rel', () => {
            const content = 'https://sometestlink.com';
            const expectedMarkdown =
                '<a href="https://sometestlink.com" target="_blank" rel="noopener noreferrer">https://sometestlink.com</a>';

            markdown.finishLoading(content);
            expect(markdown.markdownEl.innerHTML).toContain(expectedMarkdown);
        });

        test('should finish loading, init markdown renderer, show the markdown, and emit load', () => {
            const md = {
                render: jest.fn(),
            };
            jest.spyOn(markdown, 'initRemarkable').mockReturnValue(md);
            jest.spyOn(markdown, 'loadUI');
            jest.spyOn(markdown, 'emit');

            markdown.finishLoading('');

            expect(markdown.initRemarkable).toBeCalled();
            expect(md.render).toBeCalled();
            expect(markdown.loadUI).toBeCalled();
            expect(markdown.emit).toBeCalledWith(VIEWER_EVENT.load);
            expect(markdown.loaded).toBe(true);
            expect(markdown.textEl.classList.contains('bp-is-hidden')).toBe(false);
        });

        test('should show truncated download button if text is truncated', () => {
            jest.spyOn(markdown, 'initRemarkable').mockReturnValue({
                render: () => {},
            });
            jest.spyOn(markdown, 'loadUI');
            jest.spyOn(markdown, 'emit');
            jest.spyOn(markdown, 'showTruncatedDownloadButton');
            markdown.truncated = true;

            markdown.finishLoading('');

            expect(markdown.showTruncatedDownloadButton).toBeCalled();
        });
    });

    describe('loadUI()', () => {
        test('should create controls root and render the controls', () => {
            markdown.loadUI();

            expect(markdown.controls).toBeInstanceOf(ControlsRoot);
            expect(markdown.controls.render).toBeCalledWith(
                <MarkdownControls onFullscreenToggle={markdown.toggleFullscreen} />,
            );
        });

        test.each`
            features                                                 | Controls
            ${{ blueprintMigrationControlsBar: { enabled: true } }}  | ${MarkdownControlsV2}
            ${{ blueprintMigrationControlsBar: { enabled: false } }} | ${MarkdownControls}
            ${{}}                                                    | ${MarkdownControls}
        `('should render $Controls.name for features $features', ({ features, Controls }) => {
            markdown.options.features = features;
            markdown.loadUI();

            expect(markdown.controls.render.mock.calls[0][0].type).toBe(Controls);
        });
    });
});
