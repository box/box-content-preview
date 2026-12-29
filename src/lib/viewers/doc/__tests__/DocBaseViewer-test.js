/* eslint-disable no-unused-expressions */
import * as file from '../../../file';
import * as util from '../../../util';
import AnnotationControlsFSM, {
    AnnotationInput,
    AnnotationMode,
    AnnotationState,
} from '../../../AnnotationControlsFSM';
import Api from '../../../api';
import BaseViewer from '../../BaseViewer';
import Browser from '../../../Browser';
import ControlsRoot from '../../controls/controls-root';
import DocBaseViewer, {
    DISCOVERABILITY_STATES,
    PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER,
    checkPdfOperationLimit,
} from '../DocBaseViewer';
import DocControls from '../DocControls';
import DocControlsV2 from '../DocControlsV2';
import DocFindBar from '../DocFindBar';
import { DocFindBarV2Root } from '../DocFindBarV2';
import DocPreloader from '../DocPreloader';
import GalleryController from '../../gallery/GalleryController';
import { GALLERY_MAX_PAGES, GALLERY_MAX_SCALE, GALLERY_MIN_SCALE } from '../../gallery/constants';
import DocFirstPreloader from '../DocFirstPreloader';
import fullscreen from '../../../Fullscreen';
import {
    ANNOTATOR_EVENT,
    CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_DOCUMENT,
    CLASS_HIDDEN,
    CLASS_IS_TRANSPARENT,
    DOCUMENT_FTUX_CURSOR_SEEN_KEY,
    PERMISSION_DOWNLOAD,
    STATUS_ERROR,
    STATUS_PENDING,
    STATUS_SUCCESS,
    STATUS_VIEWABLE,
    SELECTOR_BOX_PREVIEW_CONTENT,
    CLASS_ANNOTATIONS_DOCUMENT_FTUX_CURSOR_SEEN,
    CLASS_BOX_PREVIEW_THUMBNAILS_CONTAINER,
    CLASS_BOX_PREVIEW_THUMBNAILS_OPEN,
    SELECTOR_BOX_PREVIEW,
    STATUS_NONE,
    BLUEPRINT_MIGRATION_CONTROLS_BAR,
} from '../../../constants';

import { ICON_PRINT_CHECKMARK } from '../../../icons';
import {
    ERROR_CODE,
    LOAD_METRIC,
    RENDER_EVENT,
    REPORT_ACI,
    USER_DOCUMENT_GALLERY_EVENTS,
    USER_DOCUMENT_THUMBNAIL_EVENTS,
    VIEWER_EVENT,
} from '../../../events';
import Timer from '../../../Timer';
import Thumbnail from '../../../Thumbnail';
import PageTracker from '../../../PageTracker';
import { CMAP, EXIF, EXIF_READER, IMAGES, JS, CSS, JS_NO_EXIF, PRELOAD_JS } from '../docAssets';
import ThumbnailsSidebar from '../../../ThumbnailsSidebar';
import ThumbnailsSidebarV2 from '../../../ThumbnailsSidebarV2';

const LOAD_TIMEOUT_MS = 180000; // 3 min timeout
const PRINT_TIMEOUT_MS = 1000; // Wait 1s before trying to print
const PRINT_DIALOG_TIMEOUT_MS = 500;
const DEFAULT_SCALE_DELTA = 1.1;
const MAX_SCALE = 10.0;
const MIN_SCALE = 0.1;
const SCROLL_END_TIMEOUT = 500;
const NPM_PDFJS_MAX_CANVAS_SIZE = 2 ** 25;
const MOBILE_MAX_CANVAS_SIZE = 2949120; // ~3MP 1920x1536
const PAGES_UNIT_NAME = 'pages';
const READ_ONLY_FORM_FIELDS_FLAGS = ['enableReadOnlyFormFields', 'useNpmPdfjs', 'enablePdfjsFork'];

const sandbox = sinon.createSandbox();
let docBase;
let containerEl;
let rootEl;
let stubs = {};

describe('src/lib/viewers/doc/DocBaseViewer', () => {
    const setupFunc = BaseViewer.prototype.setup;
    const pdfjsLib = { GlobalWorkerOptions: {} };
    const pdfjsViewer = {};

    beforeEach(() => {
        fixture.load('viewers/doc/__tests__/DocBaseViewer-test.html');

        containerEl = document.querySelector(SELECTOR_BOX_PREVIEW_CONTENT);
        stubs = {};

        Object.defineProperty(window, 'pdfjsLib', { value: pdfjsLib, writable: true });
        Object.defineProperty(window, 'pdfjsViewer', { value: pdfjsViewer, writable: true });
        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });

        rootEl = document.querySelector(SELECTOR_BOX_PREVIEW);
        stubs.api = new Api();
        stubs.classListAdd = jest.spyOn(rootEl.classList, 'add').mockImplementation();
        stubs.classListRemove = jest.spyOn(rootEl.classList, 'remove').mockImplementation();
        stubs.checkPermission = jest.spyOn(file, 'checkPermission').mockImplementation();
        stubs.urlCreator = jest.spyOn(util, 'createAssetUrlCreator').mockReturnValue(() => 'asset');
        stubs.getPreloadImageRequestPromises = jest.spyOn(util, 'getPreloadImageRequestPromises').mockReturnValue([]);
    });

    afterEach(() => {
        sandbox.verifyAndRestore();
        fixture.cleanup();

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (docBase) {
            docBase.pdfViewer = undefined;
            if (typeof docBase.destroy === 'function') {
                docBase.destroy();
            }
        }

        docBase = null;
        stubs = null;
        jest.restoreAllMocks();
    });

    describe('setup()', () => {
        test('should correctly set a doc element, viewer element, thumbnails sidebar element, and a timeout', () => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                enableThumbnailsSidebar: true,
            });

            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.options.enableAnnotationsDiscoverability = true;
            docBase.setup();

            expect(docBase.docEl.classList.contains('bp-doc')).toBe(true);
            expect(docBase.docEl.parentNode).toBe(docBase.containerEl);

            expect(docBase.viewerEl.classList.contains('pdfViewer')).toBe(true);
            expect(docBase.viewerEl.parentNode).toBe(docBase.docEl);

            expect(docBase.thumbnailsSidebarEl.classList.contains(CLASS_BOX_PREVIEW_THUMBNAILS_CONTAINER)).toBe(true);
            expect(docBase.thumbnailsSidebarEl.parentNode).toBe(docBase.containerEl.parentNode);

            expect(docBase.loadTimeout).toBe(LOAD_TIMEOUT_MS);
            expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('true');
        });

        test('should not set a thumbnails sidebar element if the option is not enabled', () => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                enableThumbnailsSidebar: false,
            });
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();

            expect(docBase.thumbnailsSidebarEl).toBeUndefined();
        });

        test.each`
            toggleType            | markToggle
            ${'v1'}               | ${toggle => toggle.classList.add('bp-GalleryToggle')}
            ${'v2'}               | ${toggle => toggle.setAttribute('data-bp-gallery-toggle', '')}
            ${'v2 overflow menu'} | ${toggle => toggle.setAttribute('data-overflow-ids', 'find gallery')}
        `('should focus the $toggleType gallery toggle when the gallery controller returns focus', ({ markToggle }) => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
            });
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();

            const toggle = document.createElement('button');
            markToggle(toggle);
            docBase.containerEl.appendChild(toggle);

            docBase.galleryController.focusToggle();

            expect(document.activeElement).toBe(toggle);
        });

        test.each`
            features                                                 | isSync
            ${{ blueprintMigrationControlsBar: { enabled: true } }}  | ${true}
            ${{ blueprintMigrationControlsBar: { enabled: false } }} | ${false}
        `('should commit the controls synchronously for the gallery only with the v2 bar', ({ features, isSync }) => {
            // The module object, not a namespace copy, so the spy sees the viewer's calls
            const ReactDOM = require('react-dom');
            jest.spyOn(ReactDOM, 'flushSync');
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                features,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
            });
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();
            jest.spyOn(docBase, 'renderUI').mockImplementation();

            docBase.galleryController.requestUiUpdate();

            expect(docBase.renderUI).toHaveBeenCalledTimes(1);
            expect(ReactDOM.flushSync).toHaveBeenCalledTimes(isSync ? 1 : 0);
        });

        test('should default the thumbnails open if thumbnails toggle state is open', () => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                enableThumbnailsSidebar: true,
            });
            jest.spyOn(docBase, 'getCachedThumbnailsToggledState').mockReturnValue(true);
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();
        });

        test('should default the thumbnails closed if thumbnails toggle state is closed', () => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                enableThumbnailsSidebar: true,
            });
            jest.spyOn(docBase, 'getCachedThumbnailsToggledState').mockReturnValue(false);
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();

            expect(stubs.classListAdd).not.toBeCalledWith(CLASS_BOX_PREVIEW_THUMBNAILS_OPEN);
        });

        test('should not create a new Page Tracker object', () => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                enableThumbnailsSidebar: true,
            });
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();
            expect(docBase.pageTracker === undefined).toBe(true);
        });

        test('should create a new Page Tracker object', () => {
            docBase = new DocBaseViewer({
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                features: { advancedContentInsights: { enabled: true } },
            });
            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;
            docBase.setup();
            expect(docBase.pageTracker).toBeInstanceOf(PageTracker);
        });
    });

    describe('Non setup methods', () => {
        beforeEach(() => {
            docBase = new DocBaseViewer({
                api: stubs.api,
                cache: {
                    set: () => {},
                    has: () => {},
                    get: () => {},
                    unset: () => {},
                },
                container: containerEl,
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
                file: {
                    id: '0',
                    extension: 'ppt',
                },
                enableThumbnailsSidebar: true,
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });

            docBase.containerEl = containerEl;
            docBase.rootEl = rootEl;

            docBase.setup();
        });

        describe('destroy()', () => {
            beforeEach(() => {
                jest.spyOn(docBase.rootEl, 'removeChild').mockImplementation();
            });

            test('should unbind listeners and clear the print blob', () => {
                const unbindDomStub = jest.spyOn(docBase, 'unbindDOMListeners').mockImplementation();
                const unbindEventBusStub = jest.spyOn(docBase, 'unbindEventBusListeners').mockImplementation();
                docBase.printURL = 'someblob';
                jest.spyOn(URL, 'revokeObjectURL').mockImplementation();

                docBase.destroy();
                expect(unbindDomStub).toBeCalled();
                expect(unbindEventBusStub).toBeCalled();
                expect(docBase.printBlob).toBeNull();
                expect(URL.revokeObjectURL).toBeCalledWith(docBase.printURL);
            });

            test('should destroy the controls', () => {
                docBase.controls = {
                    destroy: jest.fn(),
                };

                docBase.destroy();
                expect(docBase.controls.destroy).toBeCalled();
            });

            test('should destroy the gallery controller before removing metric listeners', () => {
                const order = [];
                jest.spyOn(docBase.galleryController, 'destroy').mockImplementation(() => order.push('gallery'));
                jest.spyOn(docBase, 'removeAllListeners').mockImplementation(() => order.push('listeners'));

                docBase.destroy();

                expect(order).toEqual(['gallery', 'listeners']);
            });

            test('should destroy the find bar', () => {
                docBase.findBar = {
                    destroy: jest.fn(),
                    removeListener: jest.fn(),
                };

                docBase.destroy();
                expect(docBase.findBar.destroy).toBeCalled();
            });

            test('should clean up the PDF network requests', () => {
                docBase.pdfLoadingTask = {
                    destroy: jest.fn(),
                };

                docBase.destroy();
                expect(docBase.pdfLoadingTask.destroy).toBeCalled();
            });

            test('should cancel a pending ocr_pdf swap loading task', () => {
                docBase.ocrSwapLoadingTask = {
                    destroy: jest.fn(),
                };
                const { ocrSwapLoadingTask } = docBase;

                docBase.destroy();

                expect(ocrSwapLoadingTask.destroy).toBeCalled();
                expect(docBase.ocrSwapLoadingTask).toBeNull();
            });

            test('should unsubscribe from the annotator store', () => {
                const unsubscribe = jest.fn();
                docBase.unsubscribeAnnotatorStore = unsubscribe;

                docBase.destroy();

                expect(unsubscribe).toBeCalled();
                expect(docBase.unsubscribeAnnotatorStore).toBeNull();
            });

            test('should discard an ocr_pdf held for an open annotation popup', () => {
                const loadingTask = { destroy: jest.fn() };
                docBase.pendingOcrSwap = { doc: {}, loadingTask, pdfUrl: 'ocr-url', representation: {} };

                docBase.destroy();

                expect(loadingTask.destroy).toBeCalled();
                expect(docBase.pendingOcrSwap).toBeNull();
            });

            test('should clean up the viewer', () => {
                docBase.pdfViewer = {
                    cleanup: jest.fn(),
                    setDocument: jest.fn(),
                };

                docBase.destroy();
                expect(docBase.pdfViewer.cleanup).toBeCalled();
                expect(docBase.pdfViewer.setDocument).toBeCalledWith(null);
            });

            test('should detach the document from the link service', () => {
                docBase.pdfLinkService = {
                    setDocument: jest.fn(),
                };

                docBase.destroy();
                expect(docBase.pdfLinkService.setDocument).toBeCalledWith(null);
            });

            test('should release the stored PDF document', () => {
                docBase.doc = {};

                docBase.destroy();

                expect(docBase.doc).toBeNull();
            });

            test('should safely handle repeated destruction', () => {
                docBase.pdfViewer = {
                    cleanup: jest.fn(),
                    setDocument: jest.fn(),
                };
                docBase.pdfLinkService = {
                    setDocument: jest.fn(),
                };

                expect(() => {
                    docBase.destroy();
                    docBase.destroy();
                }).not.toThrow();
            });

            test('should clean up the thumbnails sidebar instance and DOM element', () => {
                docBase.thumbnailsSidebar = {
                    destroy: jest.fn(),
                };
                docBase.thumbnailsSidebarEl = document.createElement('div');

                docBase.destroy();
                expect(docBase.thumbnailsSidebar.destroy).toBeCalled();
                expect(docBase.rootEl.removeChild).toBeCalled();
                expect(stubs.classListRemove).toBeCalled();
            });

            test('should clean up the advanced insights thumbnails', () => {
                const advancedInsightsThumbs = {
                    destroy: jest.fn(),
                };
                docBase.advancedInsightsThumbs = advancedInsightsThumbs;

                docBase.destroy();

                expect(advancedInsightsThumbs.destroy).toBeCalled();
                expect(docBase.advancedInsightsThumbs).toBeNull();
            });

            test('should destroy the page tracker object', () => {
                docBase.pageTracker = new PageTracker();
                jest.spyOn(docBase.pageTracker, 'destroy').mockImplementation();
                docBase.destroy();
                expect(docBase.pageTracker.destroy).toBeCalled();
            });
        });

        describe('prefetch()', () => {
            beforeEach(() => {
                docBase.options.isDocFirstPrefetchEnabled = false;
            });

            test('should prefetch assets if assets is true', () => {
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();
                jest.spyOn(stubs.api, 'get').mockImplementation();
                docBase.prefetch({ assets: true, preload: false, content: false });
                expect(docBase.prefetchAssets).toBeCalled();
            });

            test('should prefetch doc first pages if assets is true and ff is on and preload is true', () => {
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();
                jest.spyOn(docBase, 'prefetchPreloaderImages').mockImplementation();

                docBase.options.isDocFirstPrefetchEnabled = true;
                docBase.prefetch({ assets: true, preload: true, content: false });
                expect(docBase.prefetchPreloaderImages).toHaveBeenCalled();
            });

            test('should prefetch doc first assets if doc first pages is enabled', () => {
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();
                docBase.options.features = {
                    'docFirstPages.enabled': true,
                };
                jest.spyOn(docBase, 'prefetchPreloaderImages').mockImplementation();
                docBase.options.isDocFirstPrefetchEnabled = true;
                docBase.prefetch({ assets: true, preload: true, content: false });
                expect(docBase.prefetchPreloaderImages).toHaveBeenCalled();
                expect(docBase.prefetchAssets).toHaveBeenCalledWith([...JS_NO_EXIF, ...EXIF_READER], CSS);
            });

            test('should not prefetch doc first assets if doc first pages is disabled', () => {
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();
                docBase.options.features = {
                    'docFirstPages.enabled': false,
                };
                jest.spyOn(docBase, 'prefetchPreloaderImages').mockImplementation();
                docBase.options.isDocFirstPrefetchEnabled = true;
                docBase.prefetch({ assets: true, preload: true, content: false });
                expect(docBase.prefetchAssets).toHaveBeenCalledWith(JS, CSS);
            });

            test('npm build prefetches exif only and skips vendored pdf.js scripts and stylesheets', () => {
                global.__BCP_NPM_BUILD__ = true;
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();

                try {
                    docBase.prefetch({ assets: true, preload: false, content: false });
                    expect(docBase.prefetchAssets).toHaveBeenCalledWith(EXIF_READER, []);
                    expect(docBase.prefetchAssets).not.toHaveBeenCalledWith(PRELOAD_JS, [], true);
                } finally {
                    delete global.__BCP_NPM_BUILD__;
                }
            });

            test('useNpmPdfjs prefetches exif only and skips vendored pdf.js scripts and stylesheets', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();

                docBase.prefetch({ assets: true, preload: false, content: false });

                expect(docBase.prefetchAssets).toHaveBeenCalledWith(EXIF_READER, []);
                expect(docBase.prefetchAssets).not.toHaveBeenCalledWith(PRELOAD_JS, [], true);
            });

            test('should not prefetch doc first pages if assets is true and ff is on and preload is true and is watermarked', () => {
                docBase.options.file.watermark_info = {
                    is_watermarked: true,
                };
                jest.spyOn(docBase, 'prefetchAssets').mockImplementation();
                jest.spyOn(docBase, 'prefetchPreloaderImages').mockImplementation();
                docBase.options.isDocFirstPrefetchEnabled = true;
                docBase.prefetch({ assets: true, preload: true, content: false });
                expect(docBase.prefetchPreloaderImages).not.toHaveBeenCalled();
            });

            test('should prefetch preload if preload is true and representation is ready', () => {
                const template = 'someTemplate';
                const preloadRep = {
                    content: {
                        url_template: template,
                    },
                    status: {
                        state: 'success',
                    },
                };
                jest.spyOn(stubs.api, 'get').mockImplementation();
                jest.spyOn(file, 'getRepresentation').mockReturnValue(preloadRep);
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation();

                docBase.prefetch({ assets: false, preload: true, content: false });

                expect(docBase.createContentUrlV2).toHaveBeenCalledWith(template);
            });

            test('should not prefetch preload if preload is true and representation is not ready', () => {
                const template = 'someTemplate';
                const preloadRep = {
                    content: {
                        url_template: template,
                    },
                    status: {
                        state: 'pending',
                    },
                };
                jest.spyOn(stubs.api, 'get');
                jest.spyOn(file, 'getRepresentation').mockReturnValue(preloadRep);
                jest.spyOn(docBase, 'createContentUrlV2');

                docBase.prefetch({ assets: false, preload: true, content: false });

                expect(docBase.createContentUrlV2).not.toBeCalledWith(template);
            });

            test('should not prefetch preload if file is watermarked', () => {
                docBase.options.file.watermark_info = {
                    is_watermarked: true,
                };
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation();

                docBase.prefetch({ assets: false, preload: true, content: false });

                expect(docBase.createContentUrlV2).not.toHaveBeenCalled();
            });

            test('should prefetch content if content is true and representation is ready', () => {
                docBase.options.file.watermark_info = {
                    is_watermarked: false,
                };

                docBase.options.file.representations = {};
                docBase.options.file.representations.entries = [
                    {
                        representation: 'jpg',
                        status: {
                            state: 'success',
                        },
                        content: {
                            url_template: 'someContentUrl',
                        },
                    },
                    {
                        representation: 'webp',
                        status: {
                            state: 'success',
                        },
                        content: {
                            url_template: 'someContentUrl',
                        },
                    },
                ];
                docBase.options.isDocFirstPrefetchEnabled = true;
                const contentUrl = 'someContentUrl';
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue(contentUrl);
                jest.spyOn(docBase, 'isRepresentationReady').mockReturnValue(true);
                docBase.prefetch({ assets: false, preload: true, content: true });
                expect(stubs.getPreloadImageRequestPromises).toBeCalled();
            });

            test('should not prefetch content if content is true but representation is not ready', () => {
                jest.spyOn(docBase, 'isRepresentationReady').mockReturnValue(false);
                sandbox.mock(stubs.api).expects('get').never();
                docBase.prefetch({ assets: false, preload: false, content: true });
            });

            test('should not prefetch content if file is watermarked', () => {
                docBase.options.file.watermark_info = {
                    is_watermarked: true,
                };
                sandbox.mock(stubs.api).expects('get').never();
                docBase.prefetch({ assets: false, preload: false, content: true });
            });

            test('should use createContentUrlV2 and pass headers when prefetching preload', () => {
                const preloadRep = {
                    content: {
                        url_template: 'preload-template',
                    },
                    status: {
                        state: 'success',
                    },
                };
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(file, 'getRepresentation').mockReturnValue(preloadRep);
                jest.spyOn(docBase, 'isRepresentationReady').mockReturnValue(true);
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue('url-without-token');
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);
                jest.spyOn(stubs.api, 'get');

                docBase.prefetch({ assets: false, preload: true, content: false });

                expect(docBase.createContentUrlV2).toHaveBeenCalledWith('preload-template');
                expect(stubs.api.get).toHaveBeenCalledWith('url-without-token', { type: 'blob', headers: mockHeaders });
            });

            test('should use createContentUrlV2 and pass headers when prefetching content', () => {
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(docBase, 'isRepresentationReady').mockReturnValue(true);
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue('url-without-token');
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);
                jest.spyOn(stubs.api, 'get');

                docBase.prefetch({ assets: false, preload: false, content: true });

                expect(docBase.createContentUrlV2).toHaveBeenCalledWith('foo');
                expect(stubs.api.get).toHaveBeenCalledWith('url-without-token', {
                    type: 'document',
                    headers: mockHeaders,
                });
            });
        });

        describe('showPreload()', () => {
            let startPreloadTimerStub;
            const jpegUrlTemplate = 'https://preload-url-template';
            const webpUrlTemplate = 'https://url/{+asset_path}';
            let webpRep;
            let jpegRep;
            beforeEach(() => {
                docBase.preloader = new DocPreloader();
                startPreloadTimerStub = jest.spyOn(docBase, 'startPreloadTimer');
                webpRep = {
                    content: {
                        url_template: webpUrlTemplate,
                    },
                    metadata: {
                        pages: 4,
                    },
                    status: {
                        state: STATUS_SUCCESS,
                    },
                };

                jpegRep = {
                    content: {
                        url_template: jpegUrlTemplate,
                    },
                    status: {
                        state: STATUS_SUCCESS,
                    },
                };

                jest.spyOn(file, 'getRepresentation').mockImplementation((theFile, repName) => {
                    if (theFile && repName === 'jpg') {
                        return jpegRep;
                    }
                    if (theFile && repName === 'webp') {
                        return webpRep;
                    }

                    return '';
                });

                jest.spyOn(docBase, 'getViewerOption').mockImplementation(option => {
                    if (option === 'preload') {
                        return true;
                    }
                    return false;
                });
            });

            test('should not do anything if there is a previously cached page', () => {
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(2);
                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if startAt is not page 1', () => {
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                docBase.startPageNum = 3;
                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if file is watermarked', () => {
                docBase.options.file = {
                    watermark_info: {
                        is_watermarked: true,
                    },
                };
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                jest.spyOn(file, 'getRepresentation').mockReturnValue({});
                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if both reps are missing', () => {
                docBase.options.file = {};
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                webpRep = null;
                jpegRep = null;

                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if no preload or paged preload rep is available', () => {
                docBase.options.file = {};
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                webpRep.status.state = STATUS_NONE;
                jpegRep.status.state = STATUS_NONE;

                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if preload option is not set', () => {
                docBase.options.file = {};
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(false);
                jest.spyOn(file, 'getRepresentation').mockReturnValue(null);
                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if reps have an error', () => {
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                webpRep.status.state = STATUS_ERROR;
                jpegRep.status.state = STATUS_ERROR;
                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should not do anything if preload reps are pending', () => {
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                webpRep.status.state = STATUS_PENDING;
                jpegRep.status.state = STATUS_PENDING;
                sandbox.mock(docBase.preloader).expects('showPreload').never();

                docBase.showPreload();
            });

            test('should show preload if webp paged rep is unavalable but jpeg preload rep is available', () => {
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                webpRep.status.state = STATUS_NONE;
                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.showPreload();
                expect(docBase.preloader.showPreload).toHaveBeenCalled();
            });

            test('should show preload of webp paged rep is available but jpeg preload rep is unavailable', () => {
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                jpegRep.status.state = STATUS_NONE;
                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.showPreload();
                expect(docBase.preloader.showPreload).toHaveBeenCalled();
            });

            test('should show preload with correct authed URL', () => {
                const preloadUrl = 'someUrl';
                docBase.options.file = {};
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                jest.spyOn(file, 'getRepresentation').mockReturnValue({
                    content: {
                        url_template: '',
                    },
                    status: {
                        state: STATUS_SUCCESS,
                    },
                });
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue(preloadUrl);
                sandbox.mock(docBase.preloader).expects('showPreload').withArgs(preloadUrl, docBase.containerEl);

                docBase.showPreload();
            });

            test('should start preload timer for metrics', () => {
                const preloadUrl = 'someUrl';
                docBase.options.file = {};
                jest.spyOn(docBase, 'getCachedPage').mockReturnValue(1);
                jest.spyOn(file, 'getRepresentation').mockReturnValue({
                    content: {
                        url_template: '',
                    },
                    status: {
                        state: STATUS_SUCCESS,
                    },
                });
                sandbox.stub(docBase, 'getViewerOption').withArgs('preload').returns(true);
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue(preloadUrl);

                sandbox.mock(docBase.preloader).expects('showPreload');

                docBase.showPreload();

                expect(startPreloadTimerStub).toBeCalled();
            });

            test('should load doc first preloader properly for doc first pages when webp rep available', () => {
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    // pagedUrlTemplate gets turned into this url in the code as {+asset_path} is replaced with PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER
                    if (url === `https://url/${PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER}`) {
                        return 'paged-url';
                    }
                    if (url === jpegUrlTemplate) {
                        return 'preload-url';
                    }

                    return '';
                });

                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.docFirstPagesEnabled = true;
                docBase.showPreload();
                expect(startPreloadTimerStub).toHaveBeenCalled();
                expect(docBase.preloader.showPreload).toHaveBeenCalledWith(
                    null,
                    containerEl,
                    'paged-url',
                    4,
                    docBase,
                    expect.objectContaining({ headers: expect.any(Object) }),
                );
            });

            test('should not throw an error in doc first preloader and use jpeg rep if no webp rep available', () => {
                webpRep = null;
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    if (url === jpegUrlTemplate) {
                        return 'jpeg-preload-url';
                    }

                    return 'url without template';
                });

                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.docFirstPagesEnabled = true;
                docBase.showPreload();
                expect(startPreloadTimerStub).toHaveBeenCalled();
                expect(docBase.preloader.showPreload).toHaveBeenCalledWith(
                    'jpeg-preload-url',
                    containerEl,
                    null,
                    1,
                    docBase,
                    expect.objectContaining({ headers: expect.any(Object) }),
                );
            });

            test('should not throw an error in doc first preloader and use jpeg rep if webp is in error', () => {
                webpRep = {
                    content: {
                        url_template: webpUrlTemplate,
                    },
                    status: {
                        state: STATUS_ERROR,
                    },
                };

                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    // the webpRep template gets turned into this url in the code as {+asset_path} is replaced with PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER
                    if (url === `https://url/${PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER}`) {
                        return 'paged-url';
                    }
                    if (url === jpegUrlTemplate) {
                        return 'preload-url';
                    }

                    return '';
                });

                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.docFirstPagesEnabled = true;
                docBase.showPreload();
                expect(startPreloadTimerStub).toHaveBeenCalled();
                expect(docBase.preloader.showPreload).toHaveBeenCalledWith(
                    'preload-url',
                    containerEl,
                    null,
                    1,
                    docBase,
                    expect.objectContaining({ headers: expect.any(Object) }),
                );
            });

            test('should skip preload when preloaderImagesPrefetched is true and only jpeg rep available (single-page path)', () => {
                webpRep = null;
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    if (url === jpegUrlTemplate) {
                        return 'jpeg-preload-url';
                    }
                    return 'url without template';
                });

                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.docFirstPagesEnabled = true;
                docBase.preloaderImagesPrefetched = true;

                docBase.showPreload();

                // Should NOT call preloader.showPreload because images were prefetched
                expect(docBase.preloader.showPreload).not.toHaveBeenCalled();
            });

            test('should show preload when preloaderImagesPrefetched is false even for single-page path', () => {
                webpRep = null;
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    if (url === jpegUrlTemplate) {
                        return 'jpeg-preload-url';
                    }
                    return 'url without template';
                });

                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.docFirstPagesEnabled = true;
                docBase.preloaderImagesPrefetched = false;

                docBase.showPreload();

                // Should call preloader.showPreload because images were NOT prefetched
                expect(docBase.preloader.showPreload).toHaveBeenCalledWith(
                    'jpeg-preload-url',
                    containerEl,
                    null,
                    1,
                    docBase,
                    expect.objectContaining({ headers: expect.any(Object) }),
                );
            });

            test('should use createContentUrlV2 and pass headers for jpeg preload', () => {
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue('url-without-token');
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);
                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();

                docBase.showPreload();

                expect(docBase.createContentUrlV2).toHaveBeenCalled();
                expect(docBase.appendAuthHeader).toHaveBeenCalled();
                expect(docBase.preloader.showPreload).toHaveBeenCalledWith('url-without-token', containerEl, {
                    headers: mockHeaders,
                });
            });

            test('should use createContentUrlV2 for paged preload', () => {
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    if (url.includes(PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER)) {
                        return 'paged-url-without-token';
                    }
                    return 'preload-url-without-token';
                });
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);
                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                docBase.docFirstPagesEnabled = true;

                docBase.showPreload();

                expect(docBase.createContentUrlV2).toHaveBeenCalled();
                expect(docBase.preloader.showPreload).toHaveBeenCalledWith(
                    null,
                    containerEl,
                    'paged-url-without-token',
                    4,
                    docBase,
                    { headers: mockHeaders },
                );
            });
        });

        describe('hidePreload', () => {
            beforeEach(() => {
                docBase.preloader = new DocPreloader();
            });

            test('should hide the preload with instant=true when preloader.config.showPreloadForNonPaged is true', () => {
                docBase.preloader.config = { showPreloadForNonPaged: true };
                jest.spyOn(docBase.preloader, 'hidePreload');
                docBase.hidePreload();
                expect(docBase.preloader.hidePreload).toHaveBeenCalledWith(true);
            });

            test('should hide the preload with instant=false when preloader.config.showPreloadForNonPaged is false', () => {
                docBase.preloader.config = { showPreloadForNonPaged: false };
                jest.spyOn(docBase.preloader, 'hidePreload');
                docBase.hidePreload();
                expect(docBase.preloader.hidePreload).toHaveBeenCalledWith(false);
            });

            test('should hide the preload with instant=false when preloader.config is undefined', () => {
                docBase.preloader.config = undefined;
                jest.spyOn(docBase.preloader, 'hidePreload');
                docBase.hidePreload();
                expect(docBase.preloader.hidePreload).toHaveBeenCalledWith(false);
            });
        });

        describe('load()', () => {
            const loadFunc = BaseViewer.prototype.load;

            beforeEach(() => {
                jest.spyOn(stubs.api, 'get').mockImplementation();
                jest.spyOn(docBase, 'setup').mockImplementation();
                Object.defineProperty(BaseViewer.prototype, 'load', { value: sandbox.mock() });
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation();
                jest.spyOn(docBase, 'handleAssetAndRepLoad').mockImplementation();
                jest.spyOn(docBase, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
                jest.spyOn(docBase, 'loadAssets').mockResolvedValue();
                jest.spyOn(docBase, 'loadBoxAnnotations').mockImplementation();
                jest.spyOn(docBase, 'loadPdfjsFromNpm').mockResolvedValue();
            });

            afterEach(() => {
                Object.defineProperty(BaseViewer.prototype, 'load', { value: loadFunc });
            });

            test('should load a document', () => {
                return docBase.load().then(() => {
                    expect(docBase.loadAssets).toHaveBeenCalledWith(JS, CSS);
                    expect(docBase.setup).not.toHaveBeenCalled();
                    expect(docBase.createContentUrlV2).toHaveBeenCalledWith('foo');
                    expect(docBase.handleAssetAndRepLoad).toHaveBeenCalled();
                    expect(docBase.loadAssets).not.toHaveBeenCalledWith(EXIF_READER);
                });
            });

            test('should load new exif reader if docfirst pages enabled', () => {
                docBase.docFirstPagesEnabled = true;
                return docBase.load().then(() => {
                    expect(docBase.loadAssets).toHaveBeenNthCalledWith(2, JS_NO_EXIF, CSS);
                    expect(docBase.loadAssets).toHaveBeenNthCalledWith(1, EXIF_READER);
                    expect(docBase.setup).not.toHaveBeenCalled();
                    expect(docBase.createContentUrlV2).toHaveBeenCalledWith('foo');
                    expect(docBase.handleAssetAndRepLoad).toHaveBeenCalled();
                });
            });

            test('should start polling the webp preload rep after showing the preload if docfirst pages enabled', () => {
                docBase.docFirstPagesEnabled = true;
                jest.spyOn(Date, 'now').mockReturnValue(1000);
                const showPreloadStub = jest.spyOn(docBase, 'showPreload').mockImplementation();
                const pollStub = jest.spyOn(docBase, 'pollWebpPreloadRep').mockImplementation();

                return docBase.load().then(() => {
                    expect(pollStub).toHaveBeenCalledWith(1000);
                    expect(showPreloadStub.mock.invocationCallOrder[0]).toBeLessThan(
                        pollStub.mock.invocationCallOrder[0],
                    );
                });
            });

            test('should not poll the webp preload rep if docfirst pages disabled', () => {
                const pollStub = jest.spyOn(docBase, 'pollWebpPreloadRep').mockImplementation();

                return docBase.load().then(() => {
                    expect(pollStub).not.toHaveBeenCalled();
                });
            });

            test('should set pdfUrl from createContentUrlV2', () => {
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue('url-without-token');

                return docBase.load().then(() => {
                    expect(docBase.createContentUrlV2).toHaveBeenCalledWith('foo');
                    expect(docBase.pdfUrl).toBe('url-without-token');
                });
            });

            test('should load pdfjs from npm and skip vendored JS/CSS when useNpmPdfjs flag is on', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                return docBase.load().then(() => {
                    expect(docBase.loadPdfjsFromNpm).toHaveBeenCalled();
                    expect(docBase.loadAssets).toHaveBeenCalledWith(EXIF, []);
                    expect(docBase.loadAssets).not.toHaveBeenCalledWith(JS, CSS);
                    expect(docBase.handleAssetAndRepLoad).toHaveBeenCalled();
                });
            });

            test('should load EXIF_READER from vendored when useNpmPdfjs and docfirst pages are both on', () => {
                docBase.docFirstPagesEnabled = true;
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                return docBase.load().then(() => {
                    expect(docBase.loadPdfjsFromNpm).toHaveBeenCalled();
                    expect(docBase.loadAssets).toHaveBeenCalledWith(EXIF_READER, []);
                });
            });

            test('should not call loadPdfjsFromNpm when useNpmPdfjs flag is off', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);

                return docBase.load().then(() => {
                    expect(docBase.loadPdfjsFromNpm).not.toHaveBeenCalled();
                });
            });
        });

        describe('loadViewerAssets()', () => {
            let testDocBase;
            beforeEach(() => {
                testDocBase = new DocBaseViewer({
                    cache: {
                        set: () => {},
                        has: () => {},
                        get: () => {},
                        unset: () => {},
                    },
                    container: containerEl,
                    representation: {
                        content: {
                            url_template: 'foo',
                        },
                    },
                    file: {
                        id: '0',
                        extension: 'ppt',
                    },
                    options: {
                        features: {
                            'docFirstPages.enabled': false,
                        },
                    },
                });
                jest.spyOn(testDocBase, 'loadAssets').mockImplementation();
            });

            afterEach(() => {
                jest.restoreAllMocks();
            });

            test('should load PDFJS and EXIF_READER', () => {
                testDocBase.loadViewerAssets();
                expect(testDocBase.loadAssets).toHaveBeenCalledTimes(2);
                expect(testDocBase.loadAssets).toHaveBeenNthCalledWith(1, [...JS_NO_EXIF, ...EXIF_READER], CSS);
                expect(testDocBase.loadAssets).toHaveBeenNthCalledWith(2, PRELOAD_JS, []);
            });

            test('warms the npm pdfjs chunks instead of CDN scripts when isUseNpmPdfjsEnabled is true', () => {
                const loadPdfjsFromNpmStub = jest.spyOn(testDocBase, 'loadPdfjsFromNpm').mockResolvedValue(undefined);

                testDocBase.loadViewerAssets({ isUseNpmPdfjsEnabled: true });

                expect(testDocBase.loadAssets).toHaveBeenCalledTimes(1);
                expect(testDocBase.loadAssets).toHaveBeenCalledWith(EXIF_READER, []);
                expect(loadPdfjsFromNpmStub).toHaveBeenCalledTimes(1);
            });

            test('npm build skips the vendored worker even when the caller omits isUseNpmPdfjsEnabled', () => {
                global.__BCP_NPM_BUILD__ = true;
                const loadPdfjsFromNpmStub = jest.spyOn(testDocBase, 'loadPdfjsFromNpm').mockResolvedValue(undefined);

                try {
                    testDocBase.loadViewerAssets();

                    expect(testDocBase.loadAssets).toHaveBeenCalledTimes(1);
                    expect(testDocBase.loadAssets).toHaveBeenCalledWith(EXIF_READER, []);
                    expect(testDocBase.loadAssets).not.toHaveBeenCalledWith(PRELOAD_JS, []);
                    expect(loadPdfjsFromNpmStub).toHaveBeenCalledTimes(1);
                } finally {
                    delete global.__BCP_NPM_BUILD__;
                }
            });
        });

        describe('handleAssetAndRepLoad', () => {
            test('should setup pdfjs, init viewer, print, and find', () => {
                const url = 'foo';
                docBase.pdfUrl = url;
                docBase.pdfViewer = {
                    currentScale: 1,
                };

                const setupPdfjsStub = jest.spyOn(docBase, 'setupPdfjs').mockImplementation();
                const initViewerStub = jest.spyOn(docBase, 'initViewer').mockImplementation();
                const initPrintStub = jest.spyOn(docBase, 'initPrint').mockImplementation();
                const initFindStub = jest.spyOn(docBase, 'initFind').mockImplementation();
                const loadBoxAnnotations = jest.spyOn(docBase, 'loadBoxAnnotations').mockResolvedValue();

                docBase.handleAssetAndRepLoad();

                expect(setupPdfjsStub).toBeCalled();
                expect(initViewerStub).toBeCalledWith(docBase.pdfUrl);
                expect(initPrintStub).toBeCalled();
                expect(initFindStub).toBeCalled();
                expect(loadBoxAnnotations).toBeCalled();
            });
        });

        describe('getRepFallback()', () => {
            const makeFile = (entries, extension = 'pdf') => ({ id: '0', extension, representations: { entries } });

            test('should return null when the current representation is not ocr_pdf', () => {
                docBase.options.representation = { representation: 'pdf' };
                docBase.options.file = makeFile([{ representation: 'pdf', status: { state: 'success' } }]);

                expect(docBase.getRepFallback()).toBeNull();
            });

            test('should prefer a successful pdf rep when falling back from ocr_pdf', () => {
                const pdfRep = { representation: 'pdf', status: { state: 'success' } };
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile([pdfRep, { representation: 'ORIGINAL', status: { state: 'success' } }]);

                expect(docBase.getRepFallback()).toBe(pdfRep);
            });

            test('should fall back to the original rep when the pdf rep is not ready', () => {
                const originalRep = { representation: 'ORIGINAL', status: { state: 'success' } };
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile([{ representation: 'pdf', status: { state: 'none' } }, originalRep]);

                expect(docBase.getRepFallback()).toBe(originalRep);
            });

            test('should fall back to the original rep when no pdf rep exists', () => {
                const originalRep = { representation: 'ORIGINAL', status: { state: 'success' } };
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile([
                    { representation: 'ocr_pdf', status: { state: 'none' } },
                    originalRep,
                ]);

                expect(docBase.getRepFallback()).toBe(originalRep);
            });

            test('should return null when no fallback representation is available', () => {
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile([{ representation: 'ocr_pdf', status: { state: 'none' } }]);

                expect(docBase.getRepFallback()).toBeNull();
            });

            test('should wait for a converting pdf rep rather than the unrenderable original for non-pdf files', () => {
                const pdfRep = { representation: 'pdf', status: { state: 'none' } };
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile(
                    [pdfRep, { representation: 'ORIGINAL', status: { state: 'success' } }],
                    'docx',
                );

                expect(docBase.getRepFallback()).toBe(pdfRep);
            });

            test('should return null for non-pdf files when the pdf rep has errored', () => {
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile(
                    [
                        { representation: 'pdf', status: { state: 'error' } },
                        { representation: 'ORIGINAL', status: { state: 'success' } },
                    ],
                    'docx',
                );

                expect(docBase.getRepFallback()).toBeNull();
            });

            test('should return null for non-pdf files when no pdf rep exists', () => {
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile(
                    [
                        { representation: 'ocr_pdf', status: { state: 'none' } },
                        { representation: 'ORIGINAL', status: { state: 'success' } },
                    ],
                    'docx',
                );

                expect(docBase.getRepFallback()).toBeNull();
            });
        });

        describe('handleAssetError()', () => {
            // RepStatus rejects with a PreviewError carrying the failed representation in details.
            const ocrRepError = () => ({ details: { representation: { representation: 'ocr_pdf' } } });

            test('should fall back to another representation and reload when the ocr_pdf rep fails', () => {
                const fallbackRep = { representation: 'ORIGINAL', status: { state: 'success' } };
                jest.spyOn(docBase, 'getRepFallback').mockReturnValue(fallbackRep);
                const loadStub = jest.spyOn(docBase, 'load').mockImplementation();
                const triggerErrorStub = jest.spyOn(docBase, 'triggerError').mockImplementation();

                docBase.handleAssetError(ocrRepError());

                expect(docBase.hasAttemptedRepFallback).toBe(true);
                expect(docBase.options.representation).toBe(fallbackRep);
                expect(loadStub).toBeCalled();
                expect(triggerErrorStub).not.toBeCalled();
            });

            test('should not fall back for a non-representation error (asset/chunk failure)', () => {
                const getRepFallbackStub = jest.spyOn(docBase, 'getRepFallback');
                const loadStub = jest.spyOn(docBase, 'load').mockImplementation();
                const triggerErrorStub = jest.spyOn(docBase, 'triggerError').mockImplementation();

                docBase.handleAssetError(new Error('Loading chunk pdfjs-lib failed'));

                expect(getRepFallbackStub).not.toBeCalled();
                expect(loadStub).not.toBeCalled();
                expect(triggerErrorStub).toBeCalled();
            });

            test('should only attempt the representation fallback once', () => {
                docBase.hasAttemptedRepFallback = true;
                const getRepFallbackStub = jest.spyOn(docBase, 'getRepFallback');
                const loadStub = jest.spyOn(docBase, 'load').mockImplementation();
                const triggerErrorStub = jest.spyOn(docBase, 'triggerError').mockImplementation();

                docBase.handleAssetError(ocrRepError());

                expect(getRepFallbackStub).not.toBeCalled();
                expect(loadStub).not.toBeCalled();
                expect(triggerErrorStub).toBeCalled();
            });

            test('should trigger an error when no fallback representation is available', () => {
                jest.spyOn(docBase, 'getRepFallback').mockReturnValue(null);
                const loadStub = jest.spyOn(docBase, 'load').mockImplementation();
                const triggerErrorStub = jest.spyOn(docBase, 'triggerError').mockImplementation();

                docBase.handleAssetError(ocrRepError());

                expect(loadStub).not.toBeCalled();
                expect(triggerErrorStub).toBeCalled();
            });
        });

        describe('handleDownloadError()', () => {
            test('should route an ocr_pdf content failure through the rep fallback', () => {
                const fallbackRep = { representation: 'pdf', status: { state: 'success' } };
                jest.spyOn(docBase, 'getRepFallback').mockReturnValue(fallbackRep);
                const loadStub = jest.spyOn(docBase, 'load').mockImplementation();

                docBase.handleDownloadError(new Error('content failed'), 'https://dl.boxcloud.com/foo');

                expect(docBase.hasAttemptedRepFallback).toBe(true);
                expect(docBase.options.representation).toBe(fallbackRep);
                expect(loadStub).toBeCalled();
                expect(docBase.hasRetriedContentDownload).toBeFalsy();
            });

            test('should delegate to the base reachability retry when no rep fallback applies', () => {
                jest.spyOn(docBase, 'getRepFallback').mockReturnValue(null);
                const loadStub = jest.spyOn(docBase, 'load').mockImplementation();

                docBase.handleDownloadError(new Error('content failed'), 'https://dl.boxcloud.com/foo');

                expect(docBase.hasAttemptedRepFallback).toBeFalsy();
                expect(docBase.hasRetriedContentDownload).toBe(true);
                expect(loadStub).toBeCalled();
            });
        });

        describe('requestOcrPdfConversion()', () => {
            const flush = () =>
                new Promise(resolve => {
                    setTimeout(resolve, 0);
                });
            const makeFile = entries => ({ id: '0', extension: 'docx', representations: { entries } });

            beforeEach(() => {
                docBase.options.representation = { representation: 'pdf' };
                docBase.options.viewer = { NAME: 'Document', REP: 'ocr_pdf' };
                stubs.consoleWarn = jest.spyOn(console, 'warn').mockImplementation();
            });

            test('should do nothing when destroyed', () => {
                jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                const getRepStatusStub = jest.spyOn(docBase, 'getRepStatus');

                docBase.requestOcrPdfConversion();

                expect(getRepStatusStub).not.toBeCalled();
            });

            test.each([
                ['Presentation', 'pdf'],
                ['AutoCAD', 'pdf'],
                ['SinglePage', 'pdf'],
                ['Document', 'pdf'],
            ])('should do nothing for a viewer that was not chosen for ocr_pdf (%s, %s)', (NAME, REP) => {
                docBase.options.viewer = { NAME, REP };
                docBase.options.file = makeFile([{ representation: 'ocr_pdf', status: { state: 'none' } }]);
                const getRepStatusStub = jest.spyOn(docBase, 'getRepStatus');

                docBase.requestOcrPdfConversion();

                expect(getRepStatusStub).not.toBeCalled();
            });

            test('should do nothing when the current representation is ocr_pdf', () => {
                docBase.options.representation = { representation: 'ocr_pdf' };
                docBase.options.file = makeFile([{ representation: 'ocr_pdf', status: { state: 'none' } }]);
                const getRepStatusStub = jest.spyOn(docBase, 'getRepStatus');

                docBase.requestOcrPdfConversion();

                expect(getRepStatusStub).not.toBeCalled();
            });

            test('should do nothing when the file has no ocr_pdf rep', () => {
                docBase.options.file = makeFile([{ representation: 'pdf', status: { state: 'success' } }]);
                const getRepStatusStub = jest.spyOn(docBase, 'getRepStatus');

                docBase.requestOcrPdfConversion();

                expect(getRepStatusStub).not.toBeCalled();
            });

            test.each(['success', 'viewable', 'error'])(
                'should do nothing when the ocr_pdf rep is already resolved (%s)',
                state => {
                    docBase.options.file = makeFile([{ representation: 'ocr_pdf', status: { state } }]);
                    const getRepStatusStub = jest.spyOn(docBase, 'getRepStatus');

                    docBase.requestOcrPdfConversion();

                    expect(getRepStatusStub).not.toBeCalled();
                },
            );

            test.each(['none', 'pending'])(
                'should warm the ocr_pdf rep and swap it in once ready (%s)',
                async state => {
                    const ocrPdfRep = { representation: 'ocr_pdf', status: { state } };
                    docBase.options.file = makeFile([ocrPdfRep]);
                    const repStatus = {
                        getPromise: jest.fn().mockResolvedValue(),
                        removeListener: jest.fn(),
                    };
                    jest.spyOn(docBase, 'getRepStatus').mockReturnValue(repStatus);
                    const swapStub = jest.spyOn(docBase, 'swapToOcrPdf').mockImplementation();

                    docBase.requestOcrPdfConversion();
                    await flush();

                    expect(docBase.getRepStatus).toBeCalledWith(ocrPdfRep, {
                        backoff: { factor: 1.5, maxIntervalMs: 10000, maxWaitMs: 600000 },
                    });
                    expect(repStatus.removeListener).toBeCalledWith('conversionpending', docBase.resetLoadTimeout);
                    expect(swapStub).toBeCalledWith(ocrPdfRep);
                },
            );

            test('should not swap when the conversion fails', async () => {
                const ocrPdfRep = { representation: 'ocr_pdf', status: { state: 'pending' } };
                docBase.options.file = makeFile([ocrPdfRep]);
                const repStatus = {
                    getPromise: jest.fn().mockRejectedValue(new Error('conversion failed')),
                    removeListener: jest.fn(),
                };
                jest.spyOn(docBase, 'getRepStatus').mockReturnValue(repStatus);
                const swapStub = jest.spyOn(docBase, 'swapToOcrPdf').mockImplementation();

                docBase.requestOcrPdfConversion();
                await flush();

                expect(swapStub).not.toBeCalled();
                expect(stubs.consoleWarn).toBeCalledWith(expect.stringContaining('ocr_pdf'), expect.any(Error));
            });

            test('should not warn when the conversion fails after the viewer is destroyed', async () => {
                docBase.options.file = makeFile([{ representation: 'ocr_pdf', status: { state: 'pending' } }]);
                let rejectConversion;
                const repStatus = {
                    getPromise: jest.fn(
                        () =>
                            new Promise((resolve, reject) => {
                                rejectConversion = reject;
                            }),
                    ),
                    removeListener: jest.fn(),
                };
                jest.spyOn(docBase, 'getRepStatus').mockReturnValue(repStatus);

                docBase.requestOcrPdfConversion();
                jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                rejectConversion(new Error('conversion failed'));
                await flush();

                expect(stubs.consoleWarn).not.toBeCalled();
            });
        });

        describe('pollWebpPreloadRep()', () => {
            const flush = () =>
                new Promise(resolve => {
                    setTimeout(resolve, 0);
                });
            const loadStartTime = 1000;
            let webpRep;
            let jpegRep;
            let repStatus;

            beforeEach(() => {
                webpRep = { representation: 'webp', status: { state: STATUS_PENDING } };
                jpegRep = { representation: 'jpg', status: { state: STATUS_PENDING } };
                docBase.options.file = { id: '0', representations: { entries: [webpRep, jpegRep] } };
                docBase.options.representation = { representation: 'pdf', status: { state: STATUS_PENDING } };
                docBase.options.features = { docFirstPages: { enabled: true, isWebpPreloadPollingEnabled: true } };
                docBase.docFirstPagesEnabled = true;
                docBase.preloader = { config: {} };
                repStatus = { getPromise: jest.fn().mockResolvedValue(), removeListener: jest.fn() };
                jest.spyOn(docBase, 'canShowPreload').mockReturnValue(true);
                jest.spyOn(docBase, 'getRepStatus').mockReturnValue(repStatus);
                jest.spyOn(docBase, 'showPolledWebpPreload').mockImplementation();
                stubs.consoleWarn = jest.spyOn(console, 'warn').mockImplementation();
            });

            test.each([STATUS_NONE, STATUS_PENDING])(
                'should poll the webp preload rep and show it once ready (%s)',
                async state => {
                    webpRep.status.state = state;

                    docBase.pollWebpPreloadRep(loadStartTime);
                    await flush();

                    expect(docBase.getRepStatus).toHaveBeenCalledWith(webpRep, {
                        backoff: { factor: 1.5, maxIntervalMs: 5000, maxWaitMs: LOAD_TIMEOUT_MS },
                    });
                    expect(repStatus.removeListener).toHaveBeenCalledWith(
                        'conversionpending',
                        docBase.resetLoadTimeout,
                    );
                    expect(docBase.showPolledWebpPreload).toHaveBeenCalledWith(loadStartTime);
                },
            );

            test.each([
                [
                    'the preload images were prefetched',
                    () => {
                        docBase.preloaderImagesPrefetched = true;
                    },
                ],
                ['showPreloadForNonPaged is off, so only the loading mask was shown', () => {}],
            ])('should poll when the jpg preload rep is ready but %s', async (_, setUp) => {
                jpegRep.status.state = STATUS_SUCCESS;
                setUp();

                docBase.pollWebpPreloadRep(loadStartTime);
                await flush();

                expect(docBase.showPolledWebpPreload).toHaveBeenCalledWith(loadStartTime);
            });

            test.each([
                [
                    'doc first pages is off',
                    () => {
                        docBase.docFirstPagesEnabled = false;
                    },
                ],
                [
                    'the isWebpPreloadPollingEnabled option is off',
                    () => {
                        docBase.options.features = { docFirstPages: { enabled: true } };
                    },
                ],
                [
                    'the viewer is destroyed',
                    () => {
                        jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                    },
                ],
                [
                    'a preload cannot be shown',
                    () => {
                        docBase.canShowPreload.mockReturnValue(false);
                    },
                ],
                [
                    'the webp preload rep is already being polled',
                    () => {
                        docBase.webpPreloadRepStatus = repStatus;
                    },
                ],
                [
                    'the file has no webp preload rep',
                    () => {
                        docBase.options.file.representations.entries = [jpegRep];
                    },
                ],
                [
                    'the webp preload rep is already ready',
                    () => {
                        webpRep.status.state = STATUS_SUCCESS;
                    },
                ],
                [
                    'the main rep is already ready',
                    () => {
                        docBase.options.representation.status.state = STATUS_SUCCESS;
                    },
                ],
                [
                    'the jpg preload was shown',
                    () => {
                        jpegRep.status.state = STATUS_SUCCESS;
                        docBase.preloader.config.showPreloadForNonPaged = true;
                    },
                ],
            ])('should not poll when %s', (_, setUp) => {
                setUp();

                docBase.pollWebpPreloadRep(loadStartTime);

                expect(docBase.getRepStatus).not.toHaveBeenCalled();
            });

            test('should show the webp preload once a real poll sees the rep finish converting', async () => {
                docBase.getRepStatus.mockRestore();
                docBase.showPolledWebpPreload.mockRestore();
                Object.assign(webpRep, {
                    status: { state: STATUS_NONE },
                    info: { url: 'https://info' },
                    content: { url_template: 'https://webp/{+asset_path}' },
                    metadata: { pages: 3 },
                });
                docBase.docFirstPagesEnabled = true;
                docBase.preloader = new DocFirstPreloader();
                const preloaderShowStub = jest.spyOn(docBase.preloader, 'showPreload').mockImplementation();
                jest.spyOn(docBase.api, 'get').mockResolvedValue({ status: { state: STATUS_SUCCESS } });
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => url);

                docBase.pollWebpPreloadRep(loadStartTime);
                await flush();
                await flush();

                expect(preloaderShowStub).toHaveBeenCalledWith(
                    null,
                    docBase.containerEl,
                    `https://webp/${PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER}`,
                    3,
                    docBase,
                    expect.any(Object),
                );
            });

            test.each([
                [false, [[expect.stringContaining('webp preload rep'), expect.any(Error)]]],
                [true, []],
            ])(
                'should not show the preload when polling fails, and warn only if the viewer is alive (destroyed: %s)',
                async (isDestroyed, expectedWarnings) => {
                    repStatus.getPromise.mockRejectedValue(new Error('conversion failed'));

                    docBase.pollWebpPreloadRep(loadStartTime);
                    jest.spyOn(docBase, 'isDestroyed').mockReturnValue(isDestroyed);
                    await flush();

                    expect(docBase.showPolledWebpPreload).not.toHaveBeenCalled();
                    expect(stubs.consoleWarn.mock.calls).toEqual(expectedWarnings);
                },
            );

            test('should stop polling when the viewer is destroyed', () => {
                docBase.getRepStatus.mockRestore();
                docBase.pollWebpPreloadRep(loadStartTime);
                const destroyStub = jest.spyOn(docBase.webpPreloadRepStatus, 'destroy');

                docBase.destroy();

                expect(destroyStub).toHaveBeenCalled();
            });
        });

        describe('showPolledWebpPreload()', () => {
            beforeEach(() => {
                docBase.preloader = new DocFirstPreloader();
                jest.spyOn(docBase, 'showPreload').mockImplementation();
                stubs.emitMetric = jest.spyOn(docBase, 'emitMetric').mockImplementation();
            });

            test('should show the preload and report the time from load to its first render', () => {
                jest.spyOn(Date, 'now').mockReturnValue(5000);

                docBase.showPolledWebpPreload(1000);
                docBase.preloader.emit('firstRender');

                expect(docBase.showPreload).toHaveBeenCalled();
                expect(stubs.emitMetric).toHaveBeenCalledWith({
                    name: LOAD_METRIC.polledPreloadRenderTime,
                    data: 4000,
                });
            });

            test('should clear a mask-only preload wrapper before showing the webp preload', () => {
                const hidePreloadStub = jest.spyOn(docBase.preloader, 'hidePreload').mockImplementation();

                docBase.showPolledWebpPreload(1000);

                expect(hidePreloadStub).toHaveBeenCalledWith(true);
                expect(hidePreloadStub.mock.invocationCallOrder[0]).toBeLessThan(
                    docBase.showPreload.mock.invocationCallOrder[0],
                );
            });

            test('should not report the metric when the preload renders after the viewer is destroyed', () => {
                docBase.showPolledWebpPreload(1000);
                jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                docBase.preloader.emit('firstRender');

                expect(stubs.emitMetric).not.toHaveBeenCalled();
            });

            test.each([
                [
                    'pdf.js has rendered a page',
                    () => {
                        docBase.somePageRendered = true;
                    },
                ],
                [
                    'the viewer is destroyed',
                    () => {
                        jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                    },
                ],
            ])('should not show the preload when %s', (_, setUp) => {
                setUp();

                docBase.showPolledWebpPreload(1000);

                expect(docBase.showPreload).not.toHaveBeenCalled();
            });
        });

        describe('webp preload and main rep polling race', () => {
            const PDF_INFO_URL = 'https://info/pdf';
            const WEBP_INFO_URL = 'https://info/webp';
            const WEBP_PAGED_URL = `https://webp/${PAGED_URL_TEMPLATE_PAGE_NUMBER_HOLDER}`;
            const NEVER_FINISHES = 'never finishes';
            const NO_RESPONSE = 'no response';
            const SERVER_ERROR = 'info request 5xx';
            const RACE_WINDOW_MS = 30 * 1000;
            const SETTLE_MS = 5 * 60 * 1000;
            const WEBP_FIRST = { order: 'webp first', webpFinishAt: 4000, pdfFinishAt: 8000 };
            const PDF_FIRST = { order: 'pdf first', webpFinishAt: 8000, pdfFinishAt: 4000 };
            let infoResponses;
            let infoRequestUrls;
            let renderDelayMs;
            let onError;
            let requestCountAtSettle;

            const getInfoResponse = ({ outcome, finishAt = 0, metadata }, elapsedMs) => {
                if (outcome === NEVER_FINISHES || elapsedMs < finishAt) {
                    return Promise.resolve({ status: { state: STATUS_PENDING } });
                }
                if (outcome === SERVER_ERROR) {
                    return Promise.reject(new Error('Request failed with status 500'));
                }
                if (outcome === NO_RESPONSE) {
                    return new Promise(() => {});
                }
                return Promise.resolve({ status: { state: outcome }, metadata });
            };
            const isPreloadVisible = () =>
                [...containerEl.querySelectorAll(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_DOCUMENT}`)].some(
                    wrapper => !wrapper.classList.contains(CLASS_IS_TRANSPARENT),
                );
            const hasShownWebpPreload = () =>
                docBase.preloader.showPreload.mock.calls.some(([, , pagedUrl]) => pagedUrl === WEBP_PAGED_URL);
            const countInfoRequests = url => infoRequestUrls.filter(requestUrl => requestUrl === url).length;
            const getLoadOutcome = () => {
                if (!onError.mock.calls.length) {
                    return docBase.somePageRendered ? 'pdf' : 'loading';
                }
                const [[error]] = onError.mock.calls;
                return error.details?.representation?.representation === 'pdf'
                    ? 'pdf error'
                    : `other error: ${error.message}`;
            };
            const recordRequestCountAtSettle = () => {
                requestCountAtSettle = infoRequestUrls.length;
            };
            const setStatusesAtLoad = (webpState, pdfState) => {
                docBase.options.file.representations.entries[0].status.state = webpState;
                docBase.options.representation.status.state = pdfState;
            };

            beforeEach(() => {
                jest.useFakeTimers();
                const loadStartTime = Date.now();
                infoRequestUrls = [];
                requestCountAtSettle = undefined;
                renderDelayMs = 500;
                infoResponses = {
                    [PDF_INFO_URL]: { outcome: NEVER_FINISHES },
                    [WEBP_INFO_URL]: { outcome: NEVER_FINISHES },
                };
                jest.spyOn(docBase.api, 'get').mockImplementation(url => {
                    const infoUrl = [PDF_INFO_URL, WEBP_INFO_URL].find(repInfoUrl => url.startsWith(repInfoUrl));
                    infoRequestUrls.push(infoUrl);
                    return getInfoResponse(infoResponses[infoUrl], Date.now() - loadStartTime);
                });

                docBase.options.file = {
                    id: '0',
                    representations: {
                        entries: [
                            {
                                representation: 'webp',
                                info: { url: WEBP_INFO_URL },
                                status: { state: STATUS_PENDING },
                                content: { url_template: 'https://webp/{+asset_path}' },
                            },
                        ],
                    },
                };
                docBase.options.representation = {
                    representation: 'pdf',
                    info: { url: PDF_INFO_URL },
                    status: { state: STATUS_PENDING },
                    content: { url_template: 'pdf-template' },
                };
                docBase.options.features = { docFirstPages: { enabled: true, isWebpPreloadPollingEnabled: true } };
                docBase.options.viewer = { NAME: 'Document' };
                docBase.options.viewers = { Document: { preload: true } };
                docBase.docFirstPagesEnabled = true;

                // Mounts only the preload wrapper so isPreloadVisible can find it. Skips the image fetch and
                // the real preloader's check for an already loaded document.
                docBase.preloader = new DocFirstPreloader();
                jest.spyOn(docBase.preloader, 'showPreload').mockImplementation((preloadUrl, container) => {
                    docBase.preloader.initializePreloadContainerComponents(container);
                });

                jest.spyOn(docBase, 'loadAssets').mockResolvedValue();
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => url);
                jest.spyOn(docBase, 'renderUI').mockImplementation();
                jest.spyOn(docBase, 'initThumbnails').mockImplementation();
                jest.spyOn(docBase, 'resize').mockImplementation();
                jest.spyOn(docBase, 'handleAssetAndRepLoad').mockImplementation(() => {
                    setTimeout(() => {
                        docBase.pdfViewer = { currentScale: 1 };
                        docBase.loaded = true;
                        docBase.pagerenderedHandler({ pageNumber: 1 });
                        recordRequestCountAtSettle();
                    }, renderDelayMs);
                });

                // Preview destroys the viewer when it emits an error
                onError = jest.fn(() => {
                    recordRequestCountAtSettle();
                    docBase.destroy();
                });
                docBase.on('error', onError);
                stubs.consoleWarn = jest.spyOn(console, 'warn').mockImplementation();
            });

            test.each`
                webpAtLoad        | pdfAtLoad          | preloadShown | outcome
                ${STATUS_SUCCESS} | ${STATUS_PENDING}  | ${true}      | ${'pdf'}
                ${STATUS_ERROR}   | ${STATUS_PENDING}  | ${false}     | ${'pdf'}
                ${STATUS_PENDING} | ${STATUS_SUCCESS}  | ${false}     | ${'pdf'}
                ${STATUS_PENDING} | ${STATUS_VIEWABLE} | ${false}     | ${'pdf'}
                ${STATUS_PENDING} | ${STATUS_ERROR}    | ${false}     | ${'pdf error'}
                ${STATUS_SUCCESS} | ${STATUS_SUCCESS}  | ${true}      | ${'pdf'}
            `(
                'should not poll the webp rep when it is $webpAtLoad and the main rep is $pdfAtLoad at load',
                async ({ webpAtLoad, pdfAtLoad, preloadShown, outcome }) => {
                    setStatusesAtLoad(webpAtLoad, pdfAtLoad);
                    infoResponses[PDF_INFO_URL] = { outcome: STATUS_SUCCESS, finishAt: 4000 };

                    docBase.load();
                    await jest.advanceTimersByTimeAsync(SETTLE_MS);

                    expect(docBase.webpPreloadRepStatus).toBeUndefined();
                    expect(countInfoRequests(WEBP_INFO_URL)).toBe(0);
                    expect(hasShownWebpPreload()).toBe(preloadShown);
                    expect(getLoadOutcome()).toBe(outcome);
                    expect(isPreloadVisible()).toBe(false);

                    const pdfRequests = countInfoRequests(PDF_INFO_URL);
                    await jest.advanceTimersByTimeAsync(SETTLE_MS);

                    expect(countInfoRequests(PDF_INFO_URL)).toBe(pdfRequests);
                    expect(stubs.consoleWarn).not.toHaveBeenCalled();
                },
            );

            test('should poll the webp rep when both reps are none at load', async () => {
                setStatusesAtLoad(STATUS_NONE, STATUS_NONE);
                infoResponses[WEBP_INFO_URL] = { outcome: STATUS_SUCCESS, finishAt: WEBP_FIRST.webpFinishAt };
                infoResponses[PDF_INFO_URL] = { outcome: STATUS_SUCCESS, finishAt: WEBP_FIRST.pdfFinishAt };

                docBase.load();
                await jest.advanceTimersByTimeAsync(SETTLE_MS);

                expect(countInfoRequests(WEBP_INFO_URL)).toBeGreaterThan(0);
                expect(hasShownWebpPreload()).toBe(true);
                expect(getLoadOutcome()).toBe('pdf');
                expect(isPreloadVisible()).toBe(false);
            });

            test.each([
                { ...WEBP_FIRST, webp: STATUS_SUCCESS, pdf: STATUS_SUCCESS, preloadShown: true, outcome: 'pdf' },
                { ...WEBP_FIRST, webp: STATUS_SUCCESS, pdf: STATUS_ERROR, preloadShown: true, outcome: 'pdf error' },
                { ...WEBP_FIRST, webp: STATUS_ERROR, pdf: STATUS_SUCCESS, preloadShown: false, outcome: 'pdf' },
                { ...WEBP_FIRST, webp: STATUS_ERROR, pdf: STATUS_ERROR, preloadShown: false, outcome: 'pdf error' },
                { ...WEBP_FIRST, webp: SERVER_ERROR, pdf: STATUS_SUCCESS, preloadShown: false, outcome: 'pdf' },
                { ...WEBP_FIRST, webp: SERVER_ERROR, pdf: STATUS_ERROR, preloadShown: false, outcome: 'pdf error' },
                { ...PDF_FIRST, webp: STATUS_SUCCESS, pdf: STATUS_SUCCESS, preloadShown: false, outcome: 'pdf' },
                { ...PDF_FIRST, webp: STATUS_SUCCESS, pdf: STATUS_ERROR, preloadShown: false, outcome: 'pdf error' },
                { ...PDF_FIRST, webp: STATUS_ERROR, pdf: STATUS_SUCCESS, preloadShown: false, outcome: 'pdf' },
                { ...PDF_FIRST, webp: STATUS_ERROR, pdf: STATUS_ERROR, preloadShown: false, outcome: 'pdf error' },
                { ...PDF_FIRST, webp: SERVER_ERROR, pdf: STATUS_SUCCESS, preloadShown: false, outcome: 'pdf' },
                { ...PDF_FIRST, webp: SERVER_ERROR, pdf: STATUS_ERROR, preloadShown: false, outcome: 'pdf error' },
                { ...WEBP_FIRST, webp: NEVER_FINISHES, pdf: STATUS_SUCCESS, preloadShown: false, outcome: 'pdf' },
                { ...WEBP_FIRST, webp: NEVER_FINISHES, pdf: STATUS_ERROR, preloadShown: false, outcome: 'pdf error' },
                { ...WEBP_FIRST, webp: STATUS_SUCCESS, pdf: NEVER_FINISHES, preloadShown: true, outcome: 'loading' },
                { ...WEBP_FIRST, webp: STATUS_ERROR, pdf: NEVER_FINISHES, preloadShown: false, outcome: 'loading' },
                { ...WEBP_FIRST, webp: SERVER_ERROR, pdf: NEVER_FINISHES, preloadShown: false, outcome: 'loading' },
                { ...WEBP_FIRST, webp: NEVER_FINISHES, pdf: NEVER_FINISHES, preloadShown: false, outcome: 'loading' },
            ])(
                'should settle the race with webp $webp and pdf $pdf ($order)',
                async ({ order, webp, pdf, webpFinishAt, pdfFinishAt, preloadShown, outcome }) => {
                    infoResponses[WEBP_INFO_URL] = { outcome: webp, finishAt: webpFinishAt };
                    infoResponses[PDF_INFO_URL] = { outcome: pdf, finishAt: pdfFinishAt };

                    docBase.load();
                    await jest.advanceTimersByTimeAsync(RACE_WINDOW_MS);

                    expect(countInfoRequests(WEBP_INFO_URL)).toBeGreaterThan(0);
                    expect(hasShownWebpPreload()).toBe(preloadShown);
                    expect(getLoadOutcome()).toBe(outcome);
                    expect(isPreloadVisible()).toBe(preloadShown && outcome === 'loading');

                    const webpRequests = countInfoRequests(WEBP_INFO_URL);
                    const pdfRequests = countInfoRequests(PDF_INFO_URL);
                    await jest.advanceTimersByTimeAsync(SETTLE_MS);

                    const isNeitherRepDone = webp === NEVER_FINISHES && pdf === NEVER_FINISHES;
                    expect(countInfoRequests(WEBP_INFO_URL) > webpRequests).toBe(isNeitherRepDone);
                    expect(countInfoRequests(PDF_INFO_URL) > pdfRequests).toBe(pdf === NEVER_FINISHES);
                    expect(requestCountAtSettle).toBe(outcome === 'loading' ? undefined : infoRequestUrls.length);

                    const hasWebpFailedWhilePolled =
                        isNeitherRepDone || (order === WEBP_FIRST.order && [STATUS_ERROR, SERVER_ERROR].includes(webp));
                    expect(stubs.consoleWarn).toHaveBeenCalledTimes(hasWebpFailedWhilePolled ? 1 : 0);
                },
            );

            test('should hide a webp preload that finishes after the main rep but before page 1 renders', async () => {
                renderDelayMs = 2000;
                infoResponses[PDF_INFO_URL] = { outcome: STATUS_SUCCESS, finishAt: 4000 };
                infoResponses[WEBP_INFO_URL] = { outcome: STATUS_SUCCESS, finishAt: 4500 };

                docBase.load();
                await jest.advanceTimersByTimeAsync(5500);

                expect(docBase.handleAssetAndRepLoad).toHaveBeenCalled();
                expect(docBase.somePageRendered).toBeFalsy();
                expect(isPreloadVisible()).toBe(true);

                await jest.advanceTimersByTimeAsync(1000);

                expect(docBase.somePageRendered).toBe(true);
                expect(isPreloadVisible()).toBe(false);
            });

            test('should leave no preload or poll behind when the main rep errors after the webp preload shows', async () => {
                infoResponses[WEBP_INFO_URL] = { outcome: STATUS_SUCCESS, finishAt: 4000 };
                infoResponses[PDF_INFO_URL] = { outcome: STATUS_ERROR, finishAt: 8000 };

                docBase.load();
                await jest.advanceTimersByTimeAsync(6000);

                expect(isPreloadVisible()).toBe(true);

                await jest.advanceTimersByTimeAsync(3000);

                expect(getLoadOutcome()).toBe('pdf error');

                await jest.advanceTimersByTimeAsync(SETTLE_MS);

                expect(infoRequestUrls.length).toBe(requestCountAtSettle);
                expect(containerEl.querySelector(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_DOCUMENT}`)).toBeNull();
            });

            test('should not let the webp poll extend the load timeout once the main rep stops responding', async () => {
                infoResponses[PDF_INFO_URL] = { outcome: NO_RESPONSE };

                docBase.load();
                await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS - 1);

                expect(countInfoRequests(WEBP_INFO_URL)).toBeGreaterThan(1);
                expect(onError).not.toHaveBeenCalled();

                await jest.advanceTimersByTimeAsync(1);

                expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: ERROR_CODE.VIEWER_LOAD_TIMEOUT }));
            });

            test('should stop polling the webp rep at the load timeout while the main rep keeps the load alive', async () => {
                docBase.load();
                await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);

                expect(stubs.consoleWarn).toHaveBeenCalledWith(
                    expect.stringContaining('webp preload rep'),
                    expect.objectContaining({ code: ERROR_CODE.CONVERSION_TRY_AGAIN_LATER }),
                );

                const webpRequests = countInfoRequests(WEBP_INFO_URL);
                await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);

                expect(countInfoRequests(WEBP_INFO_URL)).toBe(webpRequests);
                expect(onError).not.toHaveBeenCalled();
            });

            test.each([
                { metadata: undefined, pageCount: 1 },
                { metadata: {}, pageCount: 1 },
                { metadata: { pages: 3 }, pageCount: 3 },
            ])(
                'should show a $pageCount-page webp preload when the info response metadata is $metadata',
                async ({ metadata, pageCount }) => {
                    infoResponses[WEBP_INFO_URL] = { outcome: STATUS_SUCCESS, metadata };

                    docBase.load();
                    await jest.advanceTimersByTimeAsync(3000);

                    expect(docBase.preloader.showPreload).toHaveBeenCalledWith(
                        null,
                        containerEl,
                        WEBP_PAGED_URL,
                        pageCount,
                        docBase,
                        expect.any(Object),
                    );
                },
            );
        });

        describe('swapToOcrPdf()', () => {
            const flush = () =>
                new Promise(resolve => {
                    setTimeout(resolve, 0);
                });
            let ocrPdfRep;
            let swapLoadingTask;
            let resolveDoc;
            let rejectDoc;

            beforeEach(() => {
                ocrPdfRep = { representation: 'ocr_pdf', content: { url_template: 'ocr-template' } };
                docBase.options.representation = { representation: 'pdf' };
                docBase.rotationAngle = 90;
                docBase.pdfEventBus = { off: jest.fn(), on: jest.fn() };
                docBase.pdfViewer = {
                    currentPageNumber: 3,
                    currentScaleValue: '1.5',
                    scrollPageIntoView: jest.fn(),
                    setDocument: jest.fn(),
                };
                docBase.pdfLinkService = { setDocument: jest.fn() };
                docBase.pdfUrl = 'previous-url';
                docBase.pdfLoadingTask = { destroy: jest.fn() };
                swapLoadingTask = {
                    destroy: jest.fn(),
                    promise: new Promise((resolve, reject) => {
                        resolveDoc = resolve;
                        rejectDoc = reject;
                    }),
                };
                docBase.pdfjsLib = { getDocument: jest.fn(() => swapLoadingTask) };
                jest.spyOn(docBase, 'createContentUrlV2').mockReturnValue('ocr-url');
                jest.spyOn(docBase, 'getPdfDocConfig').mockReturnValue({ url: 'ocr-url' });
                jest.spyOn(docBase, 'setPage').mockImplementation();
                jest.spyOn(docBase, 'setupPageIds').mockImplementation();
                stubs.consoleWarn = jest.spyOn(console, 'warn').mockImplementation();
            });

            test('should do nothing when there is no pdfViewer', () => {
                docBase.pdfViewer = null;

                docBase.swapToOcrPdf(ocrPdfRep);

                expect(docBase.pdfjsLib.getDocument).not.toBeCalled();
            });

            test('should do nothing when the current representation is already ocr_pdf', () => {
                docBase.options.representation = { representation: 'ocr_pdf' };

                docBase.swapToOcrPdf(ocrPdfRep);

                expect(docBase.pdfjsLib.getDocument).not.toBeCalled();
            });

            test('should attach the ocr_pdf document to the live viewer', async () => {
                const doc = { getPage: jest.fn().mockResolvedValue({}) };

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                expect(docBase.options.representation).toBe(ocrPdfRep);
                expect(docBase.pdfUrl).toBe('ocr-url');
                expect(docBase.pdfLinkService.setDocument).toBeCalledWith(doc, 'ocr-url');
                expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                expect(docBase.doc).toBe(doc);
                expect(docBase.pdfLoadingTask).toBe(swapLoadingTask);
                expect(docBase.pendingSwapViewState).toEqual({
                    page: 3,
                    scale: '1.5',
                    rotation: 90,
                    location: undefined,
                });
            });

            test('should destroy the previous loading task after the swap', async () => {
                const doc = { getPage: jest.fn().mockResolvedValue({}) };
                const previousTask = docBase.pdfLoadingTask;

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                expect(previousTask.destroy).toBeCalled();
            });

            test('should restore page, scale and rotation when pages re-init', async () => {
                const doc = { getPage: jest.fn().mockResolvedValue({}) };

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                // pdf.js resets scale on pagesinit; the restore handler puts it back
                docBase.pdfViewer.currentScaleValue = 'auto';
                docBase.rotationAngle = 0;
                docBase.pagesinitHandler();

                expect(docBase.pendingSwapViewState).toBeNull();
                expect(docBase.rotationAngle).toBe(90);
                expect(docBase.pdfViewer.pagesRotation).toBe(90);
                expect(docBase.pdfViewer.currentScaleValue).toBe('1.5');
                expect(docBase.setPage).toBeCalledWith(3);
                expect(docBase.setupPageIds).toBeCalled();
            });

            test('should not re-run the first-load page setup when the swapped pages re-init', async () => {
                const loadUIStub = jest.spyOn(docBase, 'loadUI').mockImplementation();
                const requestOcrPdfConversionStub = jest.spyOn(docBase, 'requestOcrPdfConversion').mockImplementation();
                const emitStub = jest.spyOn(docBase, 'emit').mockImplementation();
                docBase.loaded = true;
                docBase.startPageNum = 1;

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage: jest.fn().mockResolvedValue({}) });
                await flush();

                docBase.pagesinitHandler();

                expect(loadUIStub).not.toBeCalled();
                expect(requestOcrPdfConversionStub).not.toBeCalled();
                expect(emitStub).not.toBeCalled();
                expect(docBase.setPage).toBeCalledTimes(1);
                expect(docBase.setPage).toBeCalledWith(3);
            });

            test('should run the regular page setup on a pagesinit after the swap has been restored', async () => {
                const loadUIStub = jest.spyOn(docBase, 'loadUI').mockImplementation();
                docBase.loaded = true;

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage: jest.fn().mockResolvedValue({}) });
                await flush();

                docBase.pagesinitHandler();
                expect(loadUIStub).not.toBeCalled();

                docBase.pagesinitHandler();
                expect(loadUIStub).toBeCalledTimes(1);
            });

            test('should restore the exact scroll offset within the page when pages re-init', async () => {
                docBase.pdfViewer._location = { pageNumber: 2, left: 12.5, top: 640.25 };

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage: jest.fn().mockResolvedValue({}) });
                await flush();

                docBase.pdfViewer._location = { pageNumber: 1, left: 0, top: 792 };
                docBase.pagesinitHandler();

                expect(docBase.setPage).toBeCalledWith(3);
                expect(docBase.pdfViewer.scrollPageIntoView).toBeCalledWith({
                    pageNumber: 2,
                    destArray: [null, { name: 'XYZ' }, 12.5, 640.25, null],
                    allowNegativeOffset: true,
                });
                expect(docBase.setPage.mock.invocationCallOrder[0]).toBeLessThan(
                    docBase.pdfViewer.scrollPageIntoView.mock.invocationCallOrder[0],
                );
            });

            test('should only restore the page when pdf.js has no scroll location yet', async () => {
                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage: jest.fn().mockResolvedValue({}) });
                await flush();

                docBase.pagesinitHandler();

                expect(docBase.setPage).toBeCalledWith(3);
                expect(docBase.pdfViewer.scrollPageIntoView).not.toBeCalled();
            });

            test('should revert to the previous representation when the swap fails', async () => {
                const previousRep = docBase.options.representation;
                const previousTask = docBase.pdfLoadingTask;

                docBase.swapToOcrPdf(ocrPdfRep);
                rejectDoc(new Error('load failed'));
                await flush();

                expect(docBase.options.representation).toBe(previousRep);
                expect(docBase.pdfUrl).toBe('previous-url');
                expect(docBase.pdfLoadingTask).toBe(previousTask);
                expect(swapLoadingTask.destroy).toBeCalled();
                expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                expect(stubs.consoleWarn).toBeCalledWith(expect.stringContaining('ocr_pdf'), expect.any(Error));
            });

            test('should keep the fallback when the first ocr_pdf page fails to load', async () => {
                const previousRep = docBase.options.representation;
                const previousTask = docBase.pdfLoadingTask;
                const doc = { getPage: jest.fn().mockRejectedValue(new Error('page failed')) };

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                expect(doc.getPage).toBeCalledWith(1);
                expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                expect(docBase.pdfLinkService.setDocument).not.toBeCalled();
                expect(docBase.options.representation).toBe(previousRep);
                expect(docBase.pdfUrl).toBe('previous-url');
                expect(docBase.pdfLoadingTask).toBe(previousTask);
                expect(previousTask.destroy).not.toBeCalled();
                expect(swapLoadingTask.destroy).toBeCalled();
                expect(stubs.consoleWarn).toBeCalledWith(expect.stringContaining('ocr_pdf'), expect.any(Error));
            });

            test('should load the first ocr_pdf page before attaching the document', async () => {
                const getPage = jest.fn().mockResolvedValue({});

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage });
                await flush();

                expect(getPage).toBeCalledWith(1);
                expect(getPage.mock.invocationCallOrder[0]).toBeLessThan(
                    docBase.pdfViewer.setDocument.mock.invocationCallOrder[0],
                );
            });

            test('should not warn when the swap is cancelled because the viewer was destroyed', async () => {
                docBase.swapToOcrPdf(ocrPdfRep);
                jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                rejectDoc(new Error('Loading aborted'));
                await flush();

                expect(swapLoadingTask.destroy).toBeCalled();
                expect(stubs.consoleWarn).not.toBeCalled();
            });

            test('should put the fallback document back when attaching the ocr_pdf document throws', async () => {
                const fallbackDoc = { getPage: jest.fn().mockResolvedValue({}) };
                const doc = { getPage: jest.fn().mockResolvedValue({}) };
                const previousRep = docBase.options.representation;
                const previousTask = docBase.pdfLoadingTask;
                docBase.doc = fallbackDoc;
                docBase.pdfViewer.setDocument.mockImplementationOnce(() => {
                    throw new Error('attach failed');
                });

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                expect(docBase.options.representation).toBe(previousRep);
                expect(docBase.pdfUrl).toBe('previous-url');
                expect(docBase.pdfLoadingTask).toBe(previousTask);
                expect(docBase.doc).toBe(fallbackDoc);
                expect(docBase.pdfLinkService.setDocument).toHaveBeenLastCalledWith(fallbackDoc, 'previous-url');
                expect(docBase.pdfViewer.setDocument).toHaveBeenLastCalledWith(fallbackDoc);
                expect(docBase.pendingSwapViewState).toEqual(expect.objectContaining({ page: 3, scale: '1.5' }));
                expect(previousTask.destroy).not.toBeCalled();
                expect(swapLoadingTask.destroy).toBeCalled();
                expect(docBase.ocrSwapLoadingTask).toBeNull();
                expect(stubs.consoleWarn).toBeCalledWith(expect.stringContaining('ocr_pdf'), expect.any(Error));
            });

            test('should drop the captured view state when the fallback document cannot be re-attached', async () => {
                docBase.doc = { getPage: jest.fn().mockResolvedValue({}) };
                docBase.pdfViewer.setDocument.mockImplementation(() => {
                    throw new Error('attach failed');
                });

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage: jest.fn().mockResolvedValue({}) });
                await flush();

                expect(docBase.pendingSwapViewState).toBeNull();
                expect(docBase.options.representation).toEqual({ representation: 'pdf' });
                expect(swapLoadingTask.destroy).toBeCalled();
            });

            test('should discard the loaded document if destroyed mid-load', async () => {
                const doc = { getPage: jest.fn().mockResolvedValue({}) };

                docBase.swapToOcrPdf(ocrPdfRep);
                jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                resolveDoc(doc);
                await flush();

                expect(swapLoadingTask.destroy).toBeCalled();
                expect(docBase.pdfViewer.setDocument).not.toBeCalled();
            });

            test('should keep the fallback representation active while the ocr_pdf loads', () => {
                const previousRep = docBase.options.representation;

                docBase.swapToOcrPdf(ocrPdfRep);

                expect(docBase.options.representation).toBe(previousRep);
                expect(docBase.pdfUrl).toBe('previous-url');
                expect(docBase.ocrSwapLoadingTask).toBe(swapLoadingTask);
            });

            test('should capture the view state when the document attaches, not when the swap starts', async () => {
                const doc = { getPage: jest.fn().mockResolvedValue({}) };

                docBase.swapToOcrPdf(ocrPdfRep);

                docBase.pdfViewer.currentPageNumber = 7;
                docBase.pdfViewer.currentScaleValue = '2';
                docBase.rotationAngle = 180;

                resolveDoc(doc);
                await flush();

                docBase.pagesinitHandler();

                expect(docBase.rotationAngle).toBe(180);
                expect(docBase.pdfViewer.pagesRotation).toBe(180);
                expect(docBase.pdfViewer.currentScaleValue).toBe('2');
                expect(docBase.setPage).toBeCalledWith(7);
            });

            test('should clear the pending swap task on success', async () => {
                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc({ getPage: jest.fn().mockResolvedValue({}) });
                await flush();

                expect(docBase.ocrSwapLoadingTask).toBeNull();
            });

            test('should clear the pending swap task on failure', async () => {
                docBase.swapToOcrPdf(ocrPdfRep);
                rejectDoc(new Error('load failed'));
                await flush();

                expect(docBase.ocrSwapLoadingTask).toBeNull();
            });

            test('should keep the fallback and not swap when the ocr_pdf exceeds the operation limit', async () => {
                docBase.options.file = { id: '0', extension: 'xlsx' };
                const previousRep = docBase.options.representation;
                const doc = {
                    numPages: 1,
                    getPage: jest.fn().mockResolvedValue({
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(320001) }),
                    }),
                };

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                expect(docBase.options.representation).toBe(previousRep);
                expect(docBase.pdfUrl).toBe('previous-url');
                expect(swapLoadingTask.destroy).toBeCalled();
                expect(docBase.ocrSwapLoadingTask).toBeNull();
            });

            test('should swap in an ocr_pdf within the operation limit for a limited extension', async () => {
                docBase.options.file = { id: '0', extension: 'xlsx' };
                const doc = {
                    numPages: 1,
                    getPage: jest.fn().mockResolvedValue({
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(10) }),
                    }),
                };

                docBase.swapToOcrPdf(ocrPdfRep);
                resolveDoc(doc);
                await flush();

                expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                expect(docBase.options.representation).toBe(ocrPdfRep);
            });

            describe('with an open annotation popup', () => {
                let annotatorStore;
                let doc;

                const createAnnotatorStore = () => {
                    let state = { annotations: { activeId: null, byId: {} }, options: {} };
                    const listeners = new Set();
                    const notify = () => listeners.forEach(listener => listener());
                    return {
                        getState: () => state,
                        notify,
                        setAnnotations: annotations => {
                            state = { ...state, annotations: { ...state.annotations, ...annotations } };
                            notify();
                        },
                        setOptions: options => {
                            state = { ...state, options: { ...state.options, ...options } };
                            notify();
                        },
                        subscribe: listener => {
                            listeners.add(listener);
                            return () => listeners.delete(listener);
                        },
                    };
                };

                const openThread = (id, annotation = {}) =>
                    annotatorStore.setAnnotations({ activeId: id, byId: { [id]: { id, ...annotation } } });

                const loadHeldSwap = async () => {
                    docBase.swapToOcrPdf(ocrPdfRep);
                    resolveDoc(doc);
                    await flush();
                };

                beforeEach(() => {
                    doc = { getPage: jest.fn().mockResolvedValue({}) };
                    annotatorStore = createAnnotatorStore();
                    annotatorStore.subscribe(docBase.scheduleAttachPendingOcrSwap);
                    docBase.annotator = { emit: jest.fn(), store: annotatorStore };
                    jest.spyOn(docBase, 'processAnnotationModeChange').mockImplementation();
                });

                test('should hold the loaded ocr_pdf while an annotation draft is open', async () => {
                    const previousRep = docBase.options.representation;
                    const previousTask = docBase.pdfLoadingTask;
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });

                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                    expect(docBase.pdfLinkService.setDocument).not.toBeCalled();
                    expect(docBase.options.representation).toBe(previousRep);
                    expect(docBase.pdfLoadingTask).toBe(previousTask);
                    expect(previousTask.destroy).not.toBeCalled();
                    expect(swapLoadingTask.destroy).not.toBeCalled();
                });

                test('should hold the swap when a draft opens while the ocr_pdf loads', async () => {
                    docBase.swapToOcrPdf(ocrPdfRep);
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'started', type: 'region' });
                    resolveDoc(doc);
                    await flush();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                });

                test('should not hold the swap while drawing strokes, even after every stroke is deleted', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'started', type: 'drawing' });

                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should attach the held ocr_pdf once the draft is cancelled', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.handleAnnotationCreatorChangeEvent({ status: 'cancel', type: 'region' });
                    await flush();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                    expect(docBase.options.representation).toBe(ocrPdfRep);
                    expect(docBase.pendingOcrSwap).toBeNull();
                });

                test('should keep holding when a new region drag replaces a staged region', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    annotatorStore.notify();
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'cancel', type: 'region' });
                    annotatorStore.notify();
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'started', type: 'region' });
                    await flush();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                });

                test('should attach the held ocr_pdf once the drafted annotation is posted', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.handleAnnotationCreateEvent({ annotation: { id: '123' }, meta: { status: 'pending' } });
                    await flush();
                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();

                    docBase.handleAnnotationCreateEvent({ annotation: { id: '123' }, meta: { status: 'success' } });
                    await flush();
                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should attach the held ocr_pdf once the annotation mode changes', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.handleAnnotationModeChangeEvent({ mode: 'none' });
                    await flush();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should keep holding after a post while the new annotation thread is open', async () => {
                    docBase.annotator.emit.mockImplementation((event, id) => {
                        if (event === 'annotations_active_set') {
                            openThread(id);
                        }
                    });
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.handleAnnotationCreateEvent({ annotation: { id: '123' }, meta: { status: 'success' } });
                    await flush();
                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();

                    annotatorStore.setAnnotations({ activeId: null });
                    await flush();
                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should hold the swap while an annotation thread is open and attach once it closes', async () => {
                    openThread('123');
                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();

                    annotatorStore.setAnnotations({ activeId: null });
                    await flush();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should attach the held ocr_pdf once the open annotation is deleted', async () => {
                    openThread('123');
                    await loadHeldSwap();

                    annotatorStore.setAnnotations({ byId: {} });
                    await flush();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should not hold the swap for a selected annotation that is not loaded', async () => {
                    annotatorStore.setAnnotations({ activeId: '123', byId: { 456: { id: '456' } } });

                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should hold the swap once a selected annotation loads after initialization', async () => {
                    annotatorStore.setAnnotations({ activeId: '123', byId: {} });
                    docBase.swapToOcrPdf(ocrPdfRep);

                    annotatorStore.setAnnotations({ byId: { 123: { id: '123' } } });
                    resolveDoc(doc);
                    await flush();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();

                    annotatorStore.setAnnotations({ activeId: null });
                    await flush();
                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should not hold the swap for a resolved annotation hidden by the resolved filter', async () => {
                    annotatorStore.setOptions({ showResolved: false });
                    openThread('123', { status: 'resolved' });

                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should hold the swap for a resolved annotation while resolved annotations are shown', async () => {
                    openThread('123', { status: 'resolved' });

                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                });

                test('should not hold the swap for an annotation thread when the annotator has no store', async () => {
                    docBase.annotator = { emit: jest.fn() };

                    await loadHeldSwap();

                    expect(docBase.pdfViewer.setDocument).toBeCalledWith(doc);
                });

                test('should capture the view state when the held ocr_pdf attaches', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.pdfViewer.currentPageNumber = 9;
                    docBase.pdfViewer.currentScaleValue = '0.75';
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'cancel', type: 'region' });
                    await flush();

                    expect(docBase.pendingSwapViewState).toEqual(expect.objectContaining({ page: 9, scale: '0.75' }));
                });

                test('should put the fallback back when attaching the held ocr_pdf throws', async () => {
                    const previousRep = docBase.options.representation;
                    const previousTask = docBase.pdfLoadingTask;
                    docBase.pdfViewer.setDocument.mockImplementationOnce(() => {
                        throw new Error('attach failed');
                    });
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.handleAnnotationCreatorChangeEvent({ status: 'cancel', type: 'region' });
                    await flush();

                    expect(docBase.options.representation).toBe(previousRep);
                    expect(docBase.pdfLoadingTask).toBe(previousTask);
                    expect(previousTask.destroy).not.toBeCalled();
                    expect(swapLoadingTask.destroy).toBeCalled();
                    expect(stubs.consoleWarn).toBeCalledWith(expect.stringContaining('ocr_pdf'), expect.any(Error));
                });

                test('should not throw when destroying the failed ocr_pdf loading task throws', async () => {
                    const previousRep = docBase.options.representation;
                    docBase.pdfViewer.setDocument.mockImplementationOnce(() => {
                        throw new Error('attach failed');
                    });
                    swapLoadingTask.destroy.mockImplementation(() => {
                        throw new Error('destroy failed');
                    });
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    docBase.handleAnnotationCreatorChangeEvent({ status: 'cancel', type: 'region' });
                    expect(() => docBase.attachPendingOcrSwap()).not.toThrow();

                    expect(docBase.options.representation).toBe(previousRep);
                    expect(stubs.consoleWarn).toBeCalledWith(expect.stringContaining('ocr_pdf'), expect.any(Error));
                });

                test('should not attach the held ocr_pdf after the viewer is destroyed', async () => {
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: 'region' });
                    await loadHeldSwap();

                    jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'cancel', type: 'region' });
                    await flush();

                    expect(docBase.pdfViewer.setDocument).not.toBeCalled();
                });
            });
        });

        describe('initFind()', () => {
            beforeEach(() => {
                docBase.pdfEventBus = {
                    off: jest.fn(),
                    on: jest.fn(),
                };
                docBase.pdfFindController = {
                    execute: jest.fn(),
                };
                docBase.pdfViewer = {
                    setFindController: jest.fn(),
                };
            });

            test('should not set find bar if viewer option disableFindBar is true', () => {
                sandbox.stub(docBase, 'getViewerOption').withArgs('disableFindBar').returns(true);
                docBase.initFind();
                expect(docBase.findBar).toBeUndefined();
            });

            test('should not set find bar if the user does not have download permissions', () => {
                stubs.checkPermission.mockReturnValueOnce(false);
                docBase.initFind();
                expect(docBase.findBar).toBeUndefined();
            });

            test('should set findBar to a function if viewer option disableFindBar is not set', () => {
                stubs.checkPermission.mockReturnValueOnce(true);
                docBase.initFind();
                expect(docBase.findBar).toBeInstanceOf(DocFindBar);
            });

            test('should use the Blueprint find bar when the supporting UI flag is on', () => {
                stubs.checkPermission.mockReturnValueOnce(true);
                docBase.options.features = { blueprintMigrationSupportingUi: { enabled: true } };

                docBase.initFind();

                expect(docBase.findBar).toBeInstanceOf(DocFindBarV2Root);
                expect(docBase.findBar.findBarEl.parentNode).toBe(docBase.containerEl);
            });

            test('should keep the legacy find bar when only the controls bar flag is on', () => {
                stubs.checkPermission.mockReturnValueOnce(true);
                docBase.options.features = { blueprintMigrationControlsBar: { enabled: true } };

                docBase.initFind();

                expect(docBase.findBar).toBeInstanceOf(DocFindBar);
            });

            test.each`
                flag                                                     | FindBar
                ${{}}                                                    | ${DocFindBar}
                ${{ blueprintMigrationSupportingUi: { enabled: true } }} | ${DocFindBarV2Root}
            `('should forward metric and close events from $FindBar.name', ({ flag, FindBar }) => {
                stubs.checkPermission.mockReturnValueOnce(true);
                docBase.options.features = flag;
                jest.spyOn(docBase, 'emitMetric').mockImplementation();
                jest.spyOn(docBase, 'handleFindBarClose').mockImplementation();

                docBase.initFind();
                docBase.findBar.emit(VIEWER_EVENT.metric, { name: 'test' });
                docBase.findBar.emit('close');

                expect(docBase.findBar).toBeInstanceOf(FindBar);
                expect(docBase.emitMetric).toBeCalledWith({ name: 'test' });
                expect(docBase.handleFindBarClose).toBeCalled();
            });
        });

        describe('find()', () => {
            beforeEach(() => {
                docBase.findBar = {
                    setFindFieldElValue: jest.fn(),
                    findFieldHandler: jest.fn(),
                    open: jest.fn(),
                    destroy: jest.fn(),
                    removeListener: jest.fn(),
                };

                jest.spyOn(docBase, 'setPage').mockImplementation();
            });

            test('should do nothing if there is no findbar', () => {
                docBase.findBar = undefined;

                docBase.find('hi');

                expect(docBase.setPage).not.toBeCalled();
            });

            test('should set the search value and handle a find', () => {
                docBase.find('hi');

                expect(docBase.setPage).toBeCalledWith(1);
                expect(docBase.findBar.setFindFieldElValue).toBeCalledWith('hi');
                expect(docBase.findBar.findFieldHandler).toBeCalled();
            });

            test('should open the findbar if the openFindBar flag is true', () => {
                docBase.find('hi', true);

                expect(docBase.findBar.setFindFieldElValue).toBeCalledWith('hi');
                expect(docBase.findBar.findFieldHandler).toBeCalled();
                expect(docBase.findBar.open).toBeCalled();
            });
        });

        describe('browserPrint()', () => {
            beforeEach(() => {
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                stubs.createObject = jest.spyOn(URL, 'createObjectURL').mockReturnValue('test');
                stubs.open = jest.spyOn(window, 'open').mockReturnValue(false);
                stubs.browser = jest.spyOn(Browser, 'getName').mockReturnValue('Chrome');
                stubs.printResult = { print: jest.fn(), addEventListener: jest.fn() };
                docBase.printBlob = true;
                window.navigator.msSaveOrOpenBlob = jest.fn(() => true);
            });

            test('should use the open or save dialog if on IE or Edge', () => {
                docBase.browserPrint();
                expect(window.navigator.msSaveOrOpenBlob).toBeCalled();
                expect(stubs.emit).toBeCalled();
            });

            test('should use the open or save dialog if on IE or Edge and emit a message', () => {
                docBase.browserPrint();
                expect(window.navigator.msSaveOrOpenBlob).toBeCalled();
                expect(stubs.emit).toBeCalled();
            });

            test('should emit an error message if the print result fails on IE or Edge', () => {
                window.navigator.msSaveOrOpenBlob.mockReturnValue(false);

                docBase.browserPrint();
                expect(window.navigator.msSaveOrOpenBlob).toBeCalled();
                expect(stubs.emit).toBeCalledWith('printerror');
            });

            test('should open the pdf in a new tab if not on IE or Edge', () => {
                window.navigator.msSaveOrOpenBlob = undefined;

                docBase.browserPrint();
                expect(stubs.createObject).toBeCalledWith(docBase.printBlob);
                expect(stubs.open).toBeCalledWith(docBase.printURL);
                expect(stubs.emit).toBeCalled();
            });

            test('should print on load in the chrome browser', () => {
                window.navigator.msSaveOrOpenBlob = undefined;
                stubs.open.mockReturnValue(stubs.printResult);

                docBase.browserPrint();
                expect(stubs.createObject).toBeCalledWith(docBase.printBlob);
                expect(stubs.open).toBeCalledWith(docBase.printURL);
                expect(stubs.browser).toBeCalled();
                expect(stubs.emit).toBeCalled();
            });

            test('should use a timeout in safari', () => {
                jest.useFakeTimers();

                window.navigator.msSaveOrOpenBlob = undefined;
                stubs.open.mockReturnValue(stubs.printResult);
                stubs.browser.mockReturnValue('Safari');

                docBase.browserPrint();
                jest.advanceTimersByTime(PRINT_TIMEOUT_MS + 1);

                expect(stubs.createObject).toBeCalledWith(docBase.printBlob);
                expect(stubs.open).toBeCalled();
                expect(stubs.browser).toBeCalled();
                expect(stubs.printResult.print).toBeCalled();
                expect(stubs.emit).toBeCalled();

                jest.clearAllTimers();
            });
        });

        describe('Page Methods', () => {
            beforeEach(() => {
                docBase.pdfViewer = {
                    currentPageNumber: 1,
                };
                stubs.cachePage = jest.spyOn(docBase, 'cachePage').mockImplementation();
                stubs.setPage = jest.spyOn(docBase, 'setPage');
            });

            describe('previousPage()', () => {
                test('should call setPage', () => {
                    docBase.previousPage();
                    expect(stubs.setPage).toBeCalledWith(0);
                });
            });

            describe('nextPage()', () => {
                test('should call setPage', () => {
                    docBase.pdfViewer = {
                        currentPageNumber: 0,
                    };

                    docBase.nextPage();
                    expect(stubs.setPage).toBeCalledWith(1);
                });
            });

            describe('setPage()', () => {
                test("should set the pdfViewer's page and cache it", () => {
                    docBase.pdfViewer = {
                        currentPageNumber: 1,
                        pagesCount: 3,
                    };

                    docBase.setPage(2);

                    expect(docBase.pdfViewer.currentPageNumber).toBe(2);
                    expect(stubs.cachePage).toBeCalled();
                });

                test('should not do anything if setting an invalid page', () => {
                    docBase.pdfViewer = {
                        currentPageNumber: 1,
                        pagesCount: 3,
                    };

                    // Too low
                    docBase.setPage(0);

                    expect(docBase.pdfViewer.currentPageNumber).toBe(1);
                    expect(stubs.cachePage).not.toBeCalled();

                    // Too high
                    docBase.setPage(4);
                    expect(docBase.pdfViewer.currentPageNumber).toBe(1);
                    expect(stubs.cachePage).not.toBeCalled();
                });

                test('should scroll to doc first page when thumbnail is clicked in the preloader', () => {
                    const fileId = '1234';
                    const docBaseObj = new DocBaseViewer({
                        cache: {
                            set: () => {},
                            has: () => {},
                            get: () => {},
                            unset: () => {},
                        },

                        file: {
                            id: fileId,
                            extension: 'pdf',
                        },
                        enableThumbnailsSidebar: true,
                    });

                    const pageNumber = 2;
                    const mockElement = {
                        scrollIntoView: jest.fn(),
                    };

                    jest.spyOn(document, 'querySelector').mockImplementation(query => {
                        if (query === `[data-preload-index="${pageNumber}"]`) {
                            return mockElement;
                        }
                        return null;
                    });

                    const setCachePage = jest.spyOn(docBaseObj, 'cachePage').mockImplementation();
                    const setCurrentPage = jest.fn();

                    docBaseObj.pdfViewer = {
                        currentPageNumber: 0,
                        pagesCount: 0,
                    };

                    docBaseObj.thumbnailsSidebar = {
                        currentPage: 0,
                        setCurrentPage,
                    };

                    docBaseObj.preloader = { thumbnailsOpen: true };
                    docBaseObj.setPage(pageNumber);
                    expect(mockElement.scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant', block: 'start' });
                    expect(setCurrentPage).toHaveBeenCalledWith(pageNumber);
                    expect(setCachePage).toHaveBeenCalledWith(pageNumber);
                });

                test('should select and cache the page when the representation is still converting and there is no pdf.js viewer', () => {
                    const setCurrentPage = jest.fn();
                    jest.spyOn(document, 'querySelector').mockReturnValue(null);
                    docBase.pdfViewer = undefined;
                    docBase.thumbnailsSidebar = { destroy: jest.fn(), setCurrentPage };
                    docBase.preloader = { thumbnailsOpen: true };

                    expect(() => docBase.setPage(2)).not.toThrow();

                    expect(stubs.cachePage).toBeCalledWith(2);
                    expect(setCurrentPage).toBeCalledWith(2);
                });

                test('should not do anything if there is no pdf.js viewer and the preloader has not opened the thumbnails', () => {
                    const setCurrentPage = jest.fn();
                    docBase.pdfViewer = undefined;
                    docBase.thumbnailsSidebar = { destroy: jest.fn(), setCurrentPage };
                    docBase.preloader = { thumbnailsOpen: false };

                    expect(() => docBase.setPage(2)).not.toThrow();

                    expect(stubs.cachePage).not.toBeCalled();
                    expect(setCurrentPage).not.toBeCalled();
                });

                test('should not navigate pdf.js before it has loaded any pages', () => {
                    docBase.pdfViewer = { currentPageNumber: 0, pagesCount: 0 };
                    docBase.thumbnailsSidebar = { destroy: jest.fn(), setCurrentPage: jest.fn() };
                    docBase.preloader = { thumbnailsOpen: true };
                    jest.spyOn(document, 'querySelector').mockReturnValue(null);

                    docBase.setPage(2);

                    expect(docBase.pdfViewer.currentPageNumber).toBe(0);
                    expect(stubs.cachePage).toBeCalledTimes(1);
                });
            });
        });

        describe('getCachedPage()', () => {
            beforeEach(() => {
                stubs.has = jest.spyOn(docBase.cache, 'has').mockReturnValue(true);
                stubs.get = jest.spyOn(docBase.cache, 'get').mockReturnValue({ 0: 10 });
            });

            test('should return the cached current page if present', () => {
                docBase.options = {
                    file: {
                        id: 0,
                    },
                };

                const page = docBase.getCachedPage();
                expect(stubs.has).toBeCalled();
                expect(stubs.get).toBeCalled();
                expect(page).toBe(10);
            });

            test('should return the first page if the current page is not cached', () => {
                stubs.has.mockReturnValue(false);

                const page = docBase.getCachedPage();
                expect(stubs.has).toBeCalled();
                expect(page).toBe(1);
            });
        });

        describe('cachePage()', () => {
            beforeEach(() => {
                docBase.options = {
                    file: {
                        id: 0,
                    },
                };
                stubs.has = jest.spyOn(docBase.cache, 'has').mockReturnValue(true);
                stubs.get = jest.spyOn(docBase.cache, 'get').mockReturnValue({ 0: 10 });
                stubs.set = jest.spyOn(docBase.cache, 'set').mockReturnValue({ 0: 10 });
            });

            test('should get the current page map if it does not exist and cache the given page', () => {
                docBase.cachePage(10);
                expect(stubs.has).toBeCalled();
                expect(stubs.get).toBeCalled();
                expect(stubs.set).toBeCalled();
            });

            test('should use the current page map if it exists', () => {
                stubs.has.mockReturnValue(false);

                docBase.cachePage(10);
                expect(stubs.has).toBeCalled();
                expect(stubs.get).not.toBeCalled();
                expect(stubs.set).toBeCalled();
            });
        });

        describe('zoom methods', () => {
            beforeEach(() => {
                docBase.pdfViewer = {
                    currentScale: 8.9,
                };
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
            });

            afterEach(() => {
                docBase.pdfViewer = undefined;
            });

            describe('zoomIn()', () => {
                test('should zoom in until it hits the number of ticks or the max scale', () => {
                    docBase.zoomIn(12);
                    expect(docBase.pdfViewer.currentScaleValue).toBe(MAX_SCALE);

                    docBase.pdfViewer.currentScale = 1;
                    docBase.zoomIn(1);
                    expect(docBase.pdfViewer.currentScaleValue).toBe(DEFAULT_SCALE_DELTA);
                });

                test('should emit the zoom event', () => {
                    docBase.zoomIn(1);
                    expect(stubs.emit).toBeCalledWith('zoom', { canZoomIn: true, canZoomOut: true, zoom: 9 });
                });

                test("should not emit the zoom event if we can't zoom in", () => {
                    docBase.pdfViewer.currentScale = MAX_SCALE;

                    docBase.zoomIn(1);
                    expect(stubs.emit).not.toBeCalledWith('zoom');
                });
            });

            describe('zoomOut()', () => {
                test('should zoom out until it hits the number of ticks or the min scale', () => {
                    docBase.pdfViewer.currentScale = 0.2;

                    docBase.zoomOut(10);
                    expect(docBase.pdfViewer.currentScaleValue).toBe(MIN_SCALE);

                    docBase.pdfViewer.currentScale = DEFAULT_SCALE_DELTA;
                    docBase.zoomOut(1);
                    expect(docBase.pdfViewer.currentScaleValue).toBe(1);
                });

                test('should emit the zoom event', () => {
                    docBase.zoomOut(1);
                    expect(stubs.emit).toBeCalledWith('zoom', { canZoomIn: true, canZoomOut: true, zoom: 8.8 });
                });

                test("should not emit the zoom event if we can't zoom out", () => {
                    docBase.pdfViewer.currentScale = MIN_SCALE;

                    docBase.zoomOut(1);
                    expect(stubs.emit).not.toBeCalledWith('zoom');
                });
            });
        });

        describe('onKeydown()', () => {
            beforeEach(() => {
                stubs.previousPage = jest.spyOn(docBase, 'previousPage').mockImplementation();
                stubs.nextPage = jest.spyOn(docBase, 'nextPage').mockImplementation();
            });

            test('should call the correct method and return true if the binding exists', () => {
                const arrowLeft = docBase.onKeydown('ArrowLeft');
                expect(stubs.previousPage).toBeCalledTimes(1);
                expect(arrowLeft).toBe(true);

                const arrowRight = docBase.onKeydown('ArrowRight');
                expect(stubs.nextPage).toBeCalledTimes(1);
                expect(arrowRight).toBe(true);

                const leftBracket = docBase.onKeydown('[');
                expect(stubs.previousPage).toBeCalledTimes(2);
                expect(leftBracket).toBe(true);

                const rightBracket = docBase.onKeydown(']');
                expect(stubs.nextPage).toBeCalledTimes(2);
                expect(rightBracket).toBe(true);
            });

            test('should call the findBar onKeydown if present', () => {
                const keys = 'ctrl+f';
                const mockEvent = jest.fn();
                const onKeydownStub = jest.fn();
                docBase.findBar = {
                    onKeydown: onKeydownStub,
                    destroy: jest.fn(),
                    removeListener: jest.fn(),
                };
                docBase.onKeydown(keys, mockEvent);
                expect(onKeydownStub).toBeCalledTimes(1);
            });

            test('should return false if there is no match', () => {
                const arrowLeft = docBase.onKeydown('ArrowUp');
                expect(stubs.previousPage).not.toBeCalled();
                expect(stubs.nextPage).not.toBeCalled();
                expect(arrowLeft).toBe(false);
            });

            test('should rotate on R when the v2 controls bar and rotate are enabled', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(
                    feature => feature === 'rotate.enabled' || feature === BLUEPRINT_MIGRATION_CONTROLS_BAR,
                );
                stubs.rotateLeft = jest.spyOn(docBase, 'rotateLeft').mockImplementation();

                expect(docBase.onKeydown('r')).toBe(true);
                expect(docBase.onKeydown('R')).toBe(true);

                expect(stubs.rotateLeft).toBeCalledTimes(2);
            });

            test('should not rotate on R when rotate is disabled or a modifier is held', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);
                stubs.rotateLeft = jest.spyOn(docBase, 'rotateLeft').mockImplementation();

                expect(docBase.onKeydown('r')).toBe(false);
                expect(docBase.onKeydown('Shift+R')).toBe(false);
                expect(stubs.rotateLeft).not.toBeCalled();
            });

            test('should toggle fullscreen on F when the v2 controls bar is enabled', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(
                    feature => feature === BLUEPRINT_MIGRATION_CONTROLS_BAR,
                );
                stubs.toggleFullscreen = jest.spyOn(docBase, 'toggleFullscreen').mockImplementation();

                expect(docBase.onKeydown('f')).toBe(true);
                expect(docBase.onKeydown('F')).toBe(true);

                expect(stubs.toggleFullscreen).toBeCalledTimes(2);
            });

            test('should leave Alt+R and Alt+F to the browser', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(
                    feature => feature === 'rotate.enabled' || feature === BLUEPRINT_MIGRATION_CONTROLS_BAR,
                );
                stubs.rotateLeft = jest.spyOn(docBase, 'rotateLeft').mockImplementation();
                stubs.toggleFullscreen = jest.spyOn(docBase, 'toggleFullscreen').mockImplementation();

                expect(docBase.onKeydown('r', { altKey: true })).toBe(false);
                expect(docBase.onKeydown('f', { altKey: true })).toBe(false);
                expect(stubs.rotateLeft).not.toBeCalled();
                expect(stubs.toggleFullscreen).not.toBeCalled();
            });

            test('should ignore R and F when the v2 controls bar is off', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);
                stubs.rotateLeft = jest.spyOn(docBase, 'rotateLeft').mockImplementation();
                stubs.toggleFullscreen = jest.spyOn(docBase, 'toggleFullscreen').mockImplementation();

                expect(docBase.onKeydown('r')).toBe(false);
                expect(docBase.onKeydown('f')).toBe(false);
                expect(stubs.rotateLeft).not.toBeCalled();
                expect(stubs.toggleFullscreen).not.toBeCalled();
            });

            test('should leave Cmd or Ctrl F for the find bar', () => {
                stubs.toggleFullscreen = jest.spyOn(docBase, 'toggleFullscreen').mockImplementation();
                const onKeydownStub = jest.fn();
                docBase.findBar = {
                    onKeydown: onKeydownStub,
                    destroy: jest.fn(),
                    removeListener: jest.fn(),
                };

                docBase.onKeydown('Meta+F', {});

                expect(onKeydownStub).toBeCalledTimes(1);
                expect(stubs.toggleFullscreen).not.toBeCalled();
            });

            describe('while the gallery is open', () => {
                beforeEach(() => {
                    docBase.galleryController = {
                        isOpen: true,
                        isEnhancedGalleryEnabled: true,
                        handleArrowKey: jest.fn(),
                        handleEscape: jest.fn().mockReturnValue(true),
                        zoomIn: jest.fn(),
                        zoomOut: jest.fn(),
                        destroy: jest.fn(),
                    };
                });

                test('should route the zoom shortcuts to the gallery zoom, never the document zoom', () => {
                    const zoomIn = jest.spyOn(docBase, 'zoomIn').mockImplementation();
                    const zoomOut = jest.spyOn(docBase, 'zoomOut').mockImplementation();

                    expect(docBase.onKeydown('Shift++', { defaultPrevented: false })).toBe(true);
                    expect(docBase.galleryController.zoomIn).toBeCalledTimes(1);

                    expect(docBase.onKeydown('Shift+_', { defaultPrevented: false })).toBe(true);
                    expect(docBase.galleryController.zoomOut).toBeCalledTimes(1);

                    expect(zoomIn).not.toBeCalled();
                    expect(zoomOut).not.toBeCalled();
                });

                test('should not consume the zoom shortcuts when gallery zoom is disabled', () => {
                    docBase.galleryController.isEnhancedGalleryEnabled = false;

                    expect(docBase.onKeydown('Shift++', { defaultPrevented: false })).toBe(false);
                    expect(docBase.galleryController.zoomIn).not.toBeCalled();
                });

                test('should close the gallery and consume Escape', () => {
                    const consumed = docBase.onKeydown('Escape', { defaultPrevented: false });

                    expect(docBase.galleryController.handleEscape).toBeCalledTimes(1);
                    expect(consumed).toBe(true);
                });

                test.each(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', '[', ']'])(
                    'should swallow %s without paging',
                    key => {
                        const consumed = docBase.onKeydown(key, { defaultPrevented: false });

                        expect(stubs.previousPage).not.toBeCalled();
                        expect(stubs.nextPage).not.toBeCalled();
                        expect(docBase.galleryController.handleArrowKey).toBeCalledWith(key);
                        expect(consumed).toBe(true);
                    },
                );

                test('should not act on Escape already handled by a descendant (defaultPrevented)', () => {
                    const consumed = docBase.onKeydown('Escape', { defaultPrevented: true });

                    expect(docBase.galleryController.handleEscape).not.toBeCalled();
                    expect(consumed).toBe(false);
                });

                test('should not consume unrelated keys', () => {
                    const consumed = docBase.onKeydown('Enter', { defaultPrevented: false });

                    expect(docBase.galleryController.handleEscape).not.toBeCalled();
                    expect(consumed).toBe(false);
                });
            });
        });

        describe('initViewer()', () => {
            beforeEach(() => {
                stubs.bindDOMListeners = jest.spyOn(docBase, 'bindDOMListeners').mockImplementation();
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                stubs.getDocument = jest.fn(() => ({
                    destroy: jest.fn(),
                    promise: Promise.resolve({ getPage: jest.fn() }),
                }));
                stubs.getViewerOption = jest.spyOn(docBase, 'getViewerOption').mockImplementation();
                stubs.pdfEventBus = {
                    off: jest.fn(),
                    on: jest.fn(),
                };
                stubs.pdfViewer = {
                    cleanup: jest.fn(),
                    setDocument: jest.fn(),
                };
                stubs.pdfViewerClass = jest.fn(() => stubs.pdfViewer);
                stubs.shouldThumbnailsBeToggled = jest.spyOn(docBase, 'shouldThumbnailsBeToggled').mockImplementation();
                stubs.resize = jest.spyOn(docBase, 'resize').mockImplementation();

                docBase.isMobile = false;
                docBase.options.file = {
                    size: 1000000,
                    watermark_info: {},
                };
                docBase.options.location = {
                    locale: 'en-US',
                };
                docBase.pdfjsLib = {
                    disableRange: false,
                    getDocument: stubs.getDocument,
                    LinkTarget: { NONE: 0, SELF: 1, BLANK: 2, PARENT: 3, TOP: 4 }, // Legacy PDFJS
                };
                docBase.pdfjsViewer = {
                    EventBus: jest.fn(() => stubs.pdfEventBus),
                    LinkTarget: { NONE: 0, SELF: 1, BLANK: 2, PARENT: 3, TOP: 4 },
                    PDFFindController: jest.fn(() => ({
                        setLinkService: jest.fn(),
                    })),
                    PDFLinkService: jest.fn(() => ({
                        setDocument: jest.fn(),
                        setViewer: jest.fn(),
                    })),
                    PDFViewer: stubs.pdfViewerClass,
                };
            });

            test('should limit marked content nesting before attaching the PDF document', async () => {
                const getPage = jest.fn();
                const pdfDocument = { getPage };
                let isNestingLimitedWhenAttached = false;
                stubs.getDocument.mockReturnValue({ destroy: jest.fn(), promise: Promise.resolve(pdfDocument) });
                stubs.pdfViewer.setDocument.mockImplementation(doc => {
                    isNestingLimitedWhenAttached = doc.getPage !== getPage;
                });

                await docBase.initViewer('');

                expect(stubs.pdfViewer.setDocument).toBeCalledWith(pdfDocument);
                expect(isNestingLimitedWhenAttached).toBe(true);
            });

            test('should not attach a PDF document after the viewer is destroyed', async () => {
                let resolveDocument;
                const pdfDocument = {
                    numPages: 1,
                    getPage: jest.fn(),
                };
                docBase.options.file.extension = 'xlsx';
                stubs.getDocument.mockReturnValue({
                    destroy: jest.fn(),
                    promise: new Promise(resolve => {
                        resolveDocument = resolve;
                    }),
                });

                const initPromise = docBase.initViewer('');
                docBase.destroy();
                resolveDocument(pdfDocument);
                await initPromise;

                expect(stubs.pdfViewer.setDocument).toBeCalledWith(null);
                expect(stubs.pdfViewer.setDocument).not.toBeCalledWith(pdfDocument);
                expect(docBase.pdfLinkService.setDocument).toBeCalledWith(null);
                expect(docBase.pdfLinkService.setDocument).not.toBeCalledWith(pdfDocument, expect.anything());
                expect(pdfDocument.getPage).not.toBeCalled();
            });

            test('should not attach a PDF document if destroyed while counting operations', async () => {
                let resolveOperatorList;
                let signalOperatorList;
                const operatorListCalled = new Promise(resolve => {
                    signalOperatorList = resolve;
                });
                const getOperatorList = jest.fn(() => {
                    signalOperatorList();
                    return new Promise(resolve => {
                        resolveOperatorList = resolve;
                    });
                });
                const pdfDocument = {
                    numPages: 1,
                    getPage: jest.fn().mockResolvedValue({ getOperatorList }),
                };
                docBase.options.file.extension = 'xlsx';
                stubs.getDocument.mockReturnValue({
                    destroy: jest.fn(),
                    promise: Promise.resolve(pdfDocument),
                });

                const initPromise = docBase.initViewer('');
                await operatorListCalled;

                docBase.destroy();
                resolveOperatorList({ fnArray: [] });
                await initPromise;

                expect(stubs.pdfViewer.setDocument).not.toBeCalledWith(pdfDocument);
                expect(docBase.pdfLinkService.setDocument).not.toBeCalledWith(pdfDocument, expect.anything());
            });

            test('should ignore PDF load errors after the viewer is destroyed', async () => {
                let rejectDocument;
                stubs.getDocument.mockReturnValue({
                    destroy: jest.fn(),
                    promise: new Promise((resolve, reject) => {
                        rejectDocument = reject;
                    }),
                });
                stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
                stubs.handleDownloadError = jest.spyOn(docBase, 'handleDownloadError').mockImplementation();

                const initPromise = docBase.initViewer('');
                docBase.destroy();
                rejectDocument(new Error('PDF load aborted'));
                await initPromise;

                expect(stubs.consoleError).not.toBeCalled();
                expect(stubs.handleDownloadError).not.toBeCalled();
            });

            test('should create an event bus and subscribe to relevant events', () => {
                return docBase.initViewer('').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalled();
                    expect(stubs.pdfEventBus.on).toBeCalledWith('pagechanging', docBase.pagechangingHandler);
                    expect(stubs.pdfEventBus.on).toBeCalledWith('pagerendered', docBase.pagerenderedHandler);
                    expect(stubs.pdfEventBus.on).toBeCalledWith('pagesinit', docBase.pagesinitHandler);
                });
            });

            describe('enableReadOnlyFormFields', () => {
                beforeEach(() => {
                    docBase.pdfjsLib.AnnotationMode = { DISABLE: 0, ENABLE: 1, ENABLE_FORMS: 2 };
                });

                test('should render annotations without forms when read-only form fields are disabled', async () => {
                    jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);

                    await docBase.initViewer('');

                    expect(stubs.pdfViewerClass).toHaveBeenCalledWith(expect.objectContaining({ annotationMode: 1 }));
                    expect(stubs.pdfEventBus.on).not.toHaveBeenCalledWith(
                        'annotationlayerrendered',
                        docBase.annotationlayerrenderedHandler,
                    );
                });

                test('should render forms and listen for annotation layer renders when read-only form fields are enabled', async () => {
                    jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag =>
                        READ_ONLY_FORM_FIELDS_FLAGS.includes(flag),
                    );

                    await docBase.initViewer('');

                    expect(stubs.pdfViewerClass).toHaveBeenCalledWith(expect.objectContaining({ annotationMode: 2 }));
                    expect(stubs.pdfEventBus.on).toHaveBeenCalledWith(
                        'annotationlayerrendered',
                        docBase.annotationlayerrenderedHandler,
                    );
                });
            });

            test('should set maxCanvasPixels if on mobile', () => {
                docBase.isMobile = true;

                return docBase.initViewer('').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalledWith(
                        expect.objectContaining({ maxCanvasPixels: MOBILE_MAX_CANVAS_SIZE }),
                    );
                });
            });

            test('should keep the mobile maxCanvasPixels on mobile when useNpmPdfjs is on', () => {
                docBase.isMobile = true;
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                return docBase.initViewer('').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalledWith(
                        expect.objectContaining({ maxCanvasPixels: MOBILE_MAX_CANVAS_SIZE }),
                    );
                });
            });

            test('should set a positive maxCanvasPixels on desktop when useNpmPdfjs is on so zoomed pages stay sharp', () => {
                docBase.isMobile = false;
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                return docBase.initViewer('').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalledWith(
                        expect.objectContaining({ maxCanvasPixels: NPM_PDFJS_MAX_CANVAS_SIZE }),
                    );
                });
            });

            test('should not limit the canvas to the screen size so large pages pan smoothly', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                return docBase.initViewer('').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalledWith(expect.objectContaining({ capCanvasAreaFactor: -1 }));
                });
            });

            test('should leave maxCanvasPixels unlimited on desktop when useNpmPdfjs is off', () => {
                docBase.isMobile = false;
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);

                return docBase.initViewer('').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalledWith(expect.objectContaining({ maxCanvasPixels: -1 }));
                });
            });

            test('should enable the text layer if the user is on mobile', () => {
                docBase.isMobile = true;
                stubs.checkPermission.mockReturnValueOnce(true);

                return docBase.initViewer('').then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('disableTextLayer');
                    // Text Layer mode 1 = enabled
                    expect(stubs.pdfViewerClass).toBeCalledWith(expect.objectContaining({ textLayerMode: 1 }));
                });
            });

            test('should add view only class if user does not have download permissions', () => {
                docBase.containerEl = containerEl;
                stubs.checkPermission.mockReturnValueOnce(false);

                return docBase.initViewer('').then(() => {
                    expect(stubs.checkPermission).toBeCalledWith(docBase.options.file, PERMISSION_DOWNLOAD);
                    expect(docBase.viewerEl).toHaveClass('pdfViewer--viewOnly');
                });
            });

            test('should not add view only class if user has download permissions', () => {
                docBase.containerEl = containerEl;
                stubs.checkPermission.mockReturnValueOnce(true);

                return docBase.initViewer('').then(() => {
                    expect(stubs.checkPermission).toBeCalledWith(docBase.options.file, PERMISSION_DOWNLOAD);
                    expect(docBase.viewerEl).not.toHaveClass('pdfViewer--viewOnly');
                });
            });

            test('should use proper text layer mode if user has download permissions and disableTextLayer viewer option is not set', () => {
                stubs.getViewerOption.mockReturnValue(false);
                stubs.checkPermission.mockReturnValueOnce(true);

                return docBase.initViewer('').then(() => {
                    expect(stubs.checkPermission).toBeCalledWith(docBase.options.file, PERMISSION_DOWNLOAD);
                    expect(stubs.getViewerOption).toBeCalledWith('disableTextLayer');
                    // Text Layer mode 1 = enabled
                    expect(stubs.pdfViewerClass).toBeCalledWith(expect.objectContaining({ textLayerMode: 1 }));
                });
            });

            test('should use proper text layer mode if user does not have download permissions and disableTextLayer viewer option is not set', () => {
                stubs.getViewerOption.mockReturnValue(false);
                stubs.checkPermission.mockReturnValueOnce(false);

                return docBase.initViewer('').then(() => {
                    expect(stubs.checkPermission).toBeCalledWith(docBase.options.file, PERMISSION_DOWNLOAD);
                    expect(stubs.getViewerOption).toBeCalledWith('disableTextLayer');
                    // Text Layer mode 2 = enabled permissions
                    expect(stubs.pdfViewerClass).toBeCalledWith(expect.objectContaining({ textLayerMode: 2 }));
                });
            });

            test('should disable the text layer if disableTextLayer viewer option is set', () => {
                stubs.getViewerOption.mockReturnValue(true);

                return docBase.initViewer('').then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('disableTextLayer');
                    // Text Layer mode 0 = disabled
                    expect(stubs.pdfViewerClass).toBeCalledWith(expect.objectContaining({ textLayerMode: 0 }));
                });
            });

            test('should setup the link controller settings correctly', () => {
                return docBase.initViewer('').then(() => {
                    expect(docBase.pdfjsViewer.PDFLinkService).toBeCalledWith(
                        expect.objectContaining({
                            externalLinkRel: 'noopener noreferrer nofollow',
                            externalLinkTarget: 2, // window.pdfjsLib.LinkTarget.BLANK
                        }),
                    );
                });
            });

            test('should test if browser has font rendering issue', () => {
                jest.spyOn(Browser, 'hasFontIssue').mockReturnValue(true);

                return docBase.initViewer('').then(() => {
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableFontFace: true }));
                });
            });

            test('should disable font face if supplied the option', () => {
                stubs.getViewerOption.mockReturnValue(true);

                return docBase.initViewer('').then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('disableFontFace');
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableFontFace: true }));
                });
            });

            test('should disable streaming by default', () => {
                return docBase.initViewer('').then(() => {
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableStream: true }));
                });
            });

            test('should enable streaming if the proper option is provided', () => {
                stubs.getViewerOption.mockReturnValue(false);

                return docBase.initViewer('').then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('disableFontFace');
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableStream: false }));
                });
            });

            test('should enable range requests if the file is greater than 25MB', () => {
                docBase.options.file.size = 26500000;

                return docBase.initViewer('').then(() => {
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableRange: false }));
                });
            });

            test('should disable range requests if the file is smaller than 25MB', () => {
                docBase.options.file.size = 26000000;

                return docBase.initViewer('').then(() => {
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableRange: true }));
                });
            });

            test('should disable range requests if the file is greater than 25MB but watermarked', () => {
                docBase.options.file.size = 26500000;
                docBase.options.file.watermark_info.is_watermarked = true;
                docBase.options.location.locale = 'ja-JP';

                return docBase.initViewer('').then(() => {
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableRange: true }));
                });
            });

            test('should enable range requests if the file is smaller than the provided minimum size', () => {
                stubs.getViewerOption.mockReturnValue(2097152); // 2 MB minimum

                docBase.options.file.size = 5242880; // 5 MB file size

                return docBase.initViewer('').then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('rangeMinSize');
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ disableRange: false }));
                });
            });

            test('should set disableCreateObjectURL to false', () => {
                return docBase.initViewer('').then(() => {
                    expect(stubs.getDocument).toBeCalledWith(
                        expect.objectContaining({ disableCreateObjectURL: false }),
                    );
                });
            });

            test('should set a chunk size based on viewer options if available', () => {
                stubs.getViewerOption.mockReturnValue(100);

                return docBase.initViewer('').then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('rangeChunkSize');
                    expect(stubs.getDocument).toBeCalledWith(expect.objectContaining({ rangeChunkSize: 100 }));
                });
            });

            test('should set a default chunk size if no viewer option set and locale is not en-US', () => {
                const url = 'url';
                const defaultChunkSize = 524288; // 512KB

                docBase.options.location = {
                    locale: 'not-en-US',
                };
                stubs.getViewerOption.mockReturnValue(null);

                return docBase.initViewer(url).then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('rangeChunkSize');
                    expect(stubs.getDocument).toBeCalledWith(
                        expect.objectContaining({ rangeChunkSize: defaultChunkSize }),
                    );
                });
            });

            test('should set a large chunk size if no viewer option set and locale is en-US', () => {
                const url = 'url';
                const defaultChunkSize = 1048576; // 1024KB

                docBase.options.location = {
                    locale: 'en-US',
                };
                stubs.getViewerOption.mockReturnValue(null);

                return docBase.initViewer(url).then(() => {
                    expect(stubs.getViewerOption).toBeCalledWith('rangeChunkSize');
                    expect(stubs.getDocument).toBeCalledWith(
                        expect.objectContaining({
                            rangeChunkSize: defaultChunkSize,
                        }),
                    );
                });
            });

            test('should pass Authorization headers to pdf.js', () => {
                const mockHeaders = { Authorization: 'Bearer token' };
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);

                docBase.initViewer('');

                expect(docBase.pdfjsLib.getDocument).toHaveBeenCalledWith(
                    expect.objectContaining({ httpHeaders: mockHeaders }),
                );
            });

            test('should resolve the loading task and set the document/viewer', () => {
                const doc = {
                    getPage: jest.fn(),
                    url: 'url',
                };
                stubs.getDocument.mockReturnValue({ promise: Promise.resolve(doc) });
                stubs.getViewerOption.mockReturnValue(100);

                return docBase.initViewer('url').then(() => {
                    expect(stubs.bindDOMListeners).toBeCalled();
                    expect(stubs.classListAdd).not.toBeCalled();
                    expect(stubs.getDocument).toBeCalled();
                    expect(stubs.pdfViewerClass).toBeCalled();
                    expect(stubs.pdfViewer.setDocument).toBeCalled();
                    expect(docBase.pdfLinkService.setDocument).toBeCalled();
                });
            });

            test('should invoke startLoadTimer()', () => {
                const doc = {
                    getPage: jest.fn(),
                    url: 'url',
                };
                stubs.getDocument.mockReturnValue({ promise: Promise.resolve(doc) });
                stubs.getViewerOption.mockReturnValue(100);
                jest.spyOn(docBase, 'startLoadTimer').mockImplementation();
                docBase.initViewer('url');

                expect(docBase.startLoadTimer).toBeCalled();
            });

            test('should handle any download error', async () => {
                stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
                stubs.handleDownloadError = jest.spyOn(docBase, 'handleDownloadError').mockImplementation();
                stubs.getDocument.mockReturnValue({ promise: Promise.reject(new Error('network')) });
                docBase.options.location = {
                    locale: 'en-US',
                };

                await docBase.initViewer('url');

                expect(stubs.handleDownloadError).toBeCalledWith(
                    expect.objectContaining({ code: ERROR_CODE.CONTENT_DOWNLOAD }),
                    'url',
                );
            });

            test('should raise a deleted representations error when PDF.js reports a 202 status', async () => {
                jest.spyOn(console, 'error').mockImplementation();
                stubs.handleDownloadError = jest.spyOn(docBase, 'handleDownloadError').mockImplementation();
                stubs.getDocument.mockReturnValue({
                    promise: Promise.reject(Object.assign(new Error('pending'), { status: 202 })),
                });
                docBase.options.location = {
                    locale: 'en-US',
                };

                await docBase.initViewer('url');

                expect(stubs.handleDownloadError).toBeCalledWith(
                    expect.objectContaining({
                        code: ERROR_CODE.DELETED_REPS,
                        details: { isRepDeleted: true },
                    }),
                    'url',
                );
            });

            test('should adjust the layout if thumbnails should be toggled', () => {
                const doc = {
                    getPage: jest.fn(),
                    url: 'url',
                };
                stubs.getViewerOption.mockReturnValue(100);
                stubs.getDocument.mockReturnValue({ promise: Promise.resolve(doc) });
                stubs.shouldThumbnailsBeToggled.mockReturnValue(true);

                return docBase.initViewer('url').then(() => {
                    expect(stubs.pdfViewerClass).toBeCalled();
                    expect(stubs.getDocument).toBeCalled();
                    expect(stubs.bindDOMListeners).toBeCalled();
                    expect(stubs.pdfViewer.setDocument).toBeCalled();
                    expect(docBase.pdfLinkService.setDocument).toBeCalled();
                    expect(stubs.classListAdd).toBeCalledWith(CLASS_BOX_PREVIEW_THUMBNAILS_OPEN);
                    expect(stubs.resize).toBeCalled();
                });
            });

            test('should bind the listeners if the page tracker object exists', () => {
                docBase.addListener = jest.fn();
                docBase.pageTracker = new PageTracker();
                const previewTrackerAddListener = jest.spyOn(docBase.pageTracker, 'addListener').mockImplementation();
                docBase.initViewer('url');
                expect(docBase.addListener).toBeCalledWith('preview_event_report', docBase.handlePreviewEventReport);
                expect(previewTrackerAddListener).toBeCalledWith(
                    'page_tracker_report',
                    docBase.handleAdvancedInsightsReport,
                );
            });

            describe('operations check', () => {
                test('should check operations count for .numbers files', async () => {
                    docBase.options.file.extension = 'numbers';

                    const mockPage = {
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(100000) }),
                    };
                    const getPage = jest.fn().mockResolvedValue(mockPage);
                    const mockDoc = {
                        numPages: 2,
                        getPage,
                    };

                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    await docBase.initViewer('url');

                    expect(getPage).toHaveBeenCalledWith(1);
                    expect(getPage).toHaveBeenCalledWith(2);
                    expect(docBase.pdfLinkService.setDocument).toHaveBeenCalledWith(mockDoc, 'url');
                    expect(docBase.pdfViewer.setDocument).toHaveBeenCalledWith(mockDoc);
                });

                test('should show the too many operations error when a .numbers file exceeds the limit', async () => {
                    docBase.options.file.extension = 'numbers';

                    const mockDoc = {
                        numPages: 2,
                        getPage: jest.fn(),
                    };

                    const mockPage = {
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(200000) }),
                    };

                    mockDoc.getPage.mockReturnValue(Promise.resolve(mockPage));
                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
                    stubs.handleDownloadError = jest.spyOn(docBase, 'handleDownloadError').mockImplementation();
                    stubs.triggerError = jest.spyOn(docBase, 'triggerError').mockImplementation();

                    await docBase.initViewer('url');

                    expect(stubs.triggerError).toHaveBeenCalledWith(
                        expect.objectContaining({ code: 'error_viewer_too_many_operations' }),
                    );
                    expect(stubs.handleDownloadError).not.toHaveBeenCalled();
                });

                test('should report a content download error when a page fails during the operations check', async () => {
                    docBase.options.file.extension = 'numbers';

                    const mockDoc = {
                        numPages: 2,
                        getPage: jest.fn(),
                    };

                    const mockPage = {
                        getOperatorList: jest.fn().mockRejectedValue(new Error('Page error')),
                    };

                    mockDoc.getPage.mockReturnValue(Promise.resolve(mockPage));
                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
                    stubs.handleDownloadError = jest.spyOn(docBase, 'handleDownloadError').mockImplementation();

                    await docBase.initViewer('url');

                    expect(stubs.handleDownloadError).toHaveBeenCalledWith(
                        expect.objectContaining({ code: 'error_content_download' }),
                        'url',
                    );
                });

                test('should use correct error code for too many operations', async () => {
                    docBase.options.file.extension = 'numbers';

                    const mockDoc = {
                        numPages: 2,
                        getPage: jest.fn(),
                    };

                    const mockPage = {
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(400000) }),
                    };

                    mockDoc.getPage.mockReturnValue(Promise.resolve(mockPage));
                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
                    stubs.triggerError = jest.spyOn(docBase, 'triggerError').mockImplementation();

                    await docBase.initViewer('url');

                    expect(stubs.triggerError).toHaveBeenCalledWith(
                        expect.objectContaining({
                            code: 'error_viewer_too_many_operations',
                            displayMessage:
                                'The file is too complex to display in your browser. Please download it to view.',
                            message: 'Too many drawing operations',
                        }),
                    );
                });

                test('should fall back to another representation before showing the too many operations error', async () => {
                    docBase.options.file.extension = 'xlsx';

                    const mockDoc = {
                        numPages: 1,
                        getPage: jest.fn().mockResolvedValue({
                            getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(400000) }),
                        }),
                    };
                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });
                    jest.spyOn(console, 'error').mockImplementation();
                    stubs.attemptRepFallback = jest.spyOn(docBase, 'attemptRepFallback').mockReturnValue(true);
                    stubs.triggerError = jest.spyOn(docBase, 'triggerError').mockImplementation();

                    await docBase.initViewer('url');

                    expect(stubs.attemptRepFallback).toHaveBeenCalled();
                    expect(stubs.triggerError).not.toHaveBeenCalled();
                });

                test('should check operations count for .xlsx files', async () => {
                    docBase.options.file.extension = 'xlsx';

                    const mockPage = {
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(100000) }),
                    };
                    const getPage = jest.fn().mockResolvedValue(mockPage);
                    const mockDoc = {
                        numPages: 2,
                        getPage,
                    };

                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    await docBase.initViewer('url');

                    expect(getPage).toHaveBeenCalledWith(1);
                    expect(getPage).toHaveBeenCalledWith(2);
                    expect(docBase.pdfLinkService.setDocument).toHaveBeenCalledWith(mockDoc, 'url');
                    expect(docBase.pdfViewer.setDocument).toHaveBeenCalledWith(mockDoc);
                });

                test('should show the too many operations error when a .xlsx file exceeds the limit', async () => {
                    docBase.options.file.extension = 'xlsx';

                    const mockDoc = {
                        numPages: 2,
                        getPage: jest.fn(),
                    };

                    const mockPage = {
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(200000) }),
                    };

                    mockDoc.getPage.mockReturnValue(Promise.resolve(mockPage));
                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
                    stubs.handleDownloadError = jest.spyOn(docBase, 'handleDownloadError').mockImplementation();
                    stubs.triggerError = jest.spyOn(docBase, 'triggerError').mockImplementation();

                    await docBase.initViewer('url');

                    expect(stubs.triggerError).toHaveBeenCalledWith(
                        expect.objectContaining({ code: 'error_viewer_too_many_operations' }),
                    );
                    expect(stubs.handleDownloadError).not.toHaveBeenCalled();
                });

                test.each(['dwg', 'dxf'])('should render .%s files at the operations limit', async extension => {
                    docBase.options.file.extension = extension;

                    const getPage = jest.fn().mockResolvedValue({
                        getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(320000) }),
                    });
                    const mockDoc = {
                        numPages: 1,
                        getPage,
                    };
                    stubs.getDocument.mockReturnValue({
                        destroy: jest.fn(),
                        promise: Promise.resolve(mockDoc),
                    });

                    await docBase.initViewer('url');

                    expect(getPage).toHaveBeenCalledWith(1);
                    expect(docBase.pdfViewer.setDocument).toHaveBeenCalledWith(mockDoc);
                });

                test.each(['dwg', 'dxf'])(
                    'should show the too many operations error for .%s files over the operations limit',
                    async extension => {
                        docBase.options.file.extension = extension;

                        const mockDoc = {
                            numPages: 1,
                            getPage: jest.fn().mockResolvedValue({
                                getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(320001) }),
                            }),
                        };
                        stubs.getDocument.mockReturnValue({
                            destroy: jest.fn(),
                            promise: Promise.resolve(mockDoc),
                        });
                        jest.spyOn(console, 'error').mockImplementation();
                        stubs.load = jest.spyOn(docBase, 'load').mockImplementation();
                        stubs.triggerError = jest.spyOn(docBase, 'triggerError').mockImplementation();

                        await docBase.initViewer('url');

                        expect(stubs.triggerError).toHaveBeenCalledWith(
                            expect.objectContaining({ code: 'error_viewer_too_many_operations' }),
                        );
                        expect(stubs.load).not.toHaveBeenCalled();
                        expect(docBase.pdfViewer.setDocument).not.toHaveBeenCalledWith(mockDoc);
                    },
                );

                test.each([['doc'], ['docx'], ['ppt'], ['pptx'], ['xls'], ['pdf']])(
                    'should skip operations check for %s files',
                    async extension => {
                        docBase.options.file.extension = extension;

                        const getPage = jest.fn();
                        const mockDoc = {
                            numPages: 1,
                            getPage,
                        };

                        stubs.getDocument.mockReturnValue({
                            destroy: jest.fn(),
                            promise: Promise.resolve(mockDoc),
                        });

                        await docBase.initViewer('url');

                        expect(getPage).not.toHaveBeenCalled();
                        expect(docBase.pdfLinkService.setDocument).toHaveBeenCalledWith(mockDoc, 'url');
                        expect(docBase.pdfViewer.setDocument).toHaveBeenCalledWith(mockDoc);
                    },
                );
            });

            test('should point the npm pdf.js path at v6 assets and images and omit isEvalSupported', () => {
                stubs.urlCreator.mockRestore();
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');
                docBase.options.location = {
                    locale: 'en-US',
                    staticBaseURI: 'https://cdn.example/preview/',
                };

                docBase.initViewer('url');

                const config = stubs.getDocument.mock.calls[0][0];
                expect(config.cMapUrl).toBe('https://cdn.example/preview/cmaps/');
                expect(config.iccUrl).toBe('https://cdn.example/preview/iccs/');
                expect(config.wasmUrl).toBe('https://cdn.example/preview/wasm/');
                expect(config.standardFontDataUrl).toBe('https://cdn.example/preview/standard_fonts/');
                expect(config).not.toHaveProperty('isEvalSupported');
                expect(stubs.pdfViewerClass).toHaveBeenCalledWith(
                    expect.objectContaining({
                        imageResourcesPath: 'https://cdn.example/preview/pdfjs-images/',
                    }),
                );
            });

            test('should keep isEvalSupported false and skip v6 asset urls when useNpmPdfjs is off', () => {
                stubs.urlCreator.mockRestore();
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);
                docBase.options.location = {
                    locale: 'en-US',
                    staticBaseURI: 'https://cdn.example/preview/',
                };

                docBase.initViewer('url');

                const config = stubs.getDocument.mock.calls[0][0];
                expect(config.isEvalSupported).toBe(false);
                expect(config.cMapUrl).toBe(`https://cdn.example/preview/${CMAP}`);
                expect(config).not.toHaveProperty('iccUrl');
                expect(config).not.toHaveProperty('wasmUrl');
                expect(config).not.toHaveProperty('standardFontDataUrl');
                expect(stubs.pdfViewerClass).toHaveBeenCalledWith(
                    expect.objectContaining({
                        imageResourcesPath: `https://cdn.example/preview/${IMAGES}`,
                    }),
                );
            });

            test('npm build resolves every pdf.js asset url under staticBaseURI', () => {
                global.__BCP_NPM_BUILD__ = true;
                stubs.urlCreator.mockRestore();
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');
                const staticBaseURI = 'https://static.example/preview/';
                docBase.options.location = {
                    locale: 'en-US',
                    baseURI: 'https://cdn.example/preview/3.119.0/en-US/',
                    staticBaseURI,
                };
                const prefetched = jest.spyOn(util, 'prefetchAssets').mockImplementation();

                try {
                    docBase.initViewer('url');
                    docBase.prefetch({ assets: true, preload: false, content: false });

                    const config = stubs.getDocument.mock.calls[0][0];
                    const viewerOptions = stubs.pdfViewerClass.mock.calls[0][0];
                    const exifUrls = prefetched.mock.calls.map(call => call[0]).find(urls => urls.length);

                    expect(config.cMapUrl).toBe(`${staticBaseURI}cmaps/`);
                    expect(config.iccUrl).toBe(`${staticBaseURI}iccs/`);
                    expect(config.wasmUrl).toBe(`${staticBaseURI}wasm/`);
                    expect(config.standardFontDataUrl).toBe(`${staticBaseURI}standard_fonts/`);
                    expect(viewerOptions.imageResourcesPath).toBe(`${staticBaseURI}pdfjs-images/`);
                    expect(exifUrls).toEqual([`${staticBaseURI}exif/exif-reader.min.js`]);
                    [
                        config.cMapUrl,
                        config.iccUrl,
                        config.wasmUrl,
                        config.standardFontDataUrl,
                        viewerOptions.imageResourcesPath,
                        ...exifUrls,
                    ].forEach(url => {
                        expect(url.startsWith(staticBaseURI)).toBe(true);
                        expect(url.includes('third-party/doc/')).toBe(false);
                    });
                } finally {
                    delete global.__BCP_NPM_BUILD__;
                }
            });

            test('should pass httpHeaders to pdf.js', () => {
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);
                const doc = {
                    getPage: jest.fn(),
                    numPages: 1,
                };
                stubs.getDocument.mockReturnValue({ promise: Promise.resolve(doc) });

                return docBase.initViewer('url').then(() => {
                    expect(stubs.getDocument).toHaveBeenCalledWith(
                        expect.objectContaining({ httpHeaders: mockHeaders }),
                    );
                });
            });
        });

        describe('getPdfDocConfig()', () => {
            beforeEach(() => {
                docBase.options.file = { size: 1000000, watermark_info: {} };
                docBase.options.location = { locale: 'en-US' };
                jest.spyOn(docBase, 'getViewerOption').mockImplementation();
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token' });
            });

            test('should build a config carrying the url and auth headers', () => {
                const config = docBase.getPdfDocConfig('pdf-url');

                expect(config.url).toBe('pdf-url');
                expect(config.httpHeaders).toEqual({ Authorization: 'Bearer token' });
            });

            test('should disable range requests for watermarked files', () => {
                docBase.options.file.watermark_info = { is_watermarked: true };

                expect(docBase.getPdfDocConfig('pdf-url').disableRange).toBe(true);
            });

            test('should add npm-specific asset urls when useNpmPdfjs is enabled', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                const config = docBase.getPdfDocConfig('pdf-url');

                expect(config.wasmUrl).toBeDefined();
                expect(config.standardFontDataUrl).toBeDefined();
                expect(config.isEvalSupported).toBeUndefined();
            });

            test('should disable eval for the legacy build', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);

                expect(docBase.getPdfDocConfig('pdf-url').isEvalSupported).toBe(false);
            });
        });

        describe('resize()', () => {
            const resizeFunc = BaseViewer.prototype.resize;

            beforeEach(() => {
                docBase.pdfViewer = {
                    update: jest.fn(),
                    currentScaleValue: 0,
                    currentPageNumber: 0,
                };

                docBase.somePageRendered = true;

                stubs.setPage = jest.spyOn(docBase, 'setPage').mockImplementation();
                Object.defineProperty(Object.getPrototypeOf(DocBaseViewer.prototype), 'resize', {
                    value: jest.fn(),
                });
                stubs.thumbnailsResize = jest.fn();
                docBase.thumbnailsSidebar = { resize: stubs.thumbnailsResize, destroy: () => {} };
            });

            afterEach(() => {
                Object.defineProperty(Object.getPrototypeOf(DocBaseViewer.prototype), 'resize', {
                    value: resizeFunc,
                });
            });

            test('should do nothing if pdfViewer does not exist', () => {
                docBase.pdfViewer = null;
                docBase.resize();
                expect(BaseViewer.prototype.resize).not.toBeCalled();
                expect(stubs.thumbnailsResize).not.toBeCalled();
            });

            test('should attempt to resize the preload if no PDF pages are ready ', () => {
                docBase.somePageRendered = false;
                docBase.resize();
                expect(BaseViewer.prototype.resize).not.toBeCalled();
                expect(stubs.thumbnailsResize).not.toBeCalled();
            });

            test('should resize the preload', () => {
                docBase.pdfViewer = null;
                docBase.preloader = {
                    resize: jest.fn(),
                };
                docBase.resize();
                expect(docBase.preloader.resize).toBeCalled();
                expect(BaseViewer.prototype.resize).not.toBeCalled();
                expect(stubs.thumbnailsResize).not.toBeCalled();
            });

            test('should update the pdfViewer and reset the page', () => {
                docBase.resize();
                expect(docBase.pdfViewer.update).toBeCalled();
                expect(stubs.setPage).toBeCalled();
                expect(BaseViewer.prototype.resize).toBeCalled();
                expect(stubs.thumbnailsResize).toBeCalled();
            });
        });

        describe('startPreloadTimer()', () => {
            afterEach(() => {
                Timer.reset();
            });

            test('should create a tag and start a timer related to preload for the file being loaded', () => {
                const id = '12345';
                const tag = Timer.createTag(id, LOAD_METRIC.preloadTime);
                docBase.options.file = {
                    id,
                };

                const startStub = jest.spyOn(Timer, 'start').mockImplementation();
                docBase.startPreloadTimer();

                expect(startStub).toBeCalledWith(tag);
            });
        });

        describe('stopPreloadTimer()', () => {
            const id = '123456';
            const tag = Timer.createTag(id, LOAD_METRIC.preloadTime);
            beforeEach(() => {
                docBase.options.file = {
                    id,
                };
            });

            afterEach(() => {
                Timer.reset();
            });

            test('should do nothing if preload timer was not started for that file', () => {
                const stopStub = jest.spyOn(Timer, 'stop').mockImplementation();
                docBase.stopPreloadTimer();

                expect(stopStub).not.toBeCalled();
            });

            test('should stop and reset the timer for the file preload event', () => {
                const stopStub = jest.spyOn(Timer, 'stop').mockImplementation();
                const resetStub = jest.spyOn(Timer, 'reset').mockImplementation();
                Timer.start(tag);

                docBase.stopPreloadTimer();

                expect(stopStub).toBeCalledWith(tag);
                expect(resetStub).toBeCalledWith(tag);
            });

            test('should emit a preload event for metrics logging', () => {
                const elapsed = 100;
                const preloadTime = {
                    start: 1,
                    end: 101,
                    elapsed,
                };
                jest.spyOn(Timer, 'get').mockReturnValue(preloadTime);
                jest.spyOn(docBase, 'emitMetric').mockImplementation();

                docBase.stopPreloadTimer();

                expect(docBase.emitMetric).toBeCalledWith({
                    name: LOAD_METRIC.previewPreloadEvent,
                    data: elapsed,
                });
            });
        });

        describe('onPreload()', () => {
            let logger;
            beforeEach(() => {
                logger = {
                    setPreloaded: jest.fn(),
                };
                docBase.options.logger = logger;
            });

            test('should invoke "setPreloaded" on logger for legacy metrics preload calculation', () => {
                docBase.onPreload();

                expect(logger.setPreloaded).toBeCalled();
            });

            test('should stop preload timer for that file', () => {
                jest.spyOn(docBase, 'stopPreloadTimer').mockImplementation();

                docBase.onPreload();

                expect(docBase.stopPreloadTimer).toBeCalled();
            });

            test('should reset load timeout to prevent preview timeout', () => {
                jest.spyOn(docBase, 'resetLoadTimeout').mockImplementation();

                docBase.onPreload();

                expect(docBase.resetLoadTimeout).toBeCalled();
            });
        });

        describe('setupPdfjs()', () => {
            test('should set the worker source asset url', () => {
                docBase.options = {
                    file: {},
                    location: {
                        staticBaseURI: 'test/',
                        locale: 'en-US',
                    },
                };

                docBase.setupPdfjs();

                expect(docBase.pdfjsLib.GlobalWorkerOptions.workerSrc).toBe('asset');
            });

            test.each([true, false])(
                'should call setBoxChangesEnabled with %s from the enablePdfjsFork flag when the vendored pdf.js is the fork',
                isForkEnabled => {
                    window.pdfjsLib = { GlobalWorkerOptions: {}, setBoxChangesEnabled: jest.fn() };
                    docBase.options = { file: {}, location: { staticBaseURI: 'test/', locale: 'en-US' } };
                    jest.spyOn(docBase, 'featureEnabled').mockImplementation(
                        flag => flag === 'enablePdfjsFork' && isForkEnabled,
                    );

                    docBase.setupPdfjs();

                    expect(window.pdfjsLib.setBoxChangesEnabled).toBeCalledWith(isForkEnabled);
                },
            );

            test('should set workerSrc from consumer-supplied options.pdfjs.workerSrc when useNpmPdfjs flag is on', () => {
                docBase.pdfjsLib = { GlobalWorkerOptions: {}, setBoxChangesEnabled: jest.fn() };
                docBase.options = { pdfjs: { workerSrc: 'consumer-worker-src' } };
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                docBase.setupPdfjs();

                expect(docBase.pdfjsLib.GlobalWorkerOptions.workerSrc).toBe('consumer-worker-src');
            });

            test('should fall back to the derived npm worker url when useNpmPdfjs flag is on but consumer omits workerSrc', () => {
                jest.doMock('../pdfjsNpmWorker', () => ({ default: () => 'derived-worker-src' }));
                docBase.pdfjsLib = { GlobalWorkerOptions: {}, setBoxChangesEnabled: jest.fn() };
                docBase.options = { pdfjs: {} };
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => flag === 'useNpmPdfjs');

                docBase.setupPdfjs();

                expect(docBase.pdfjsLib.GlobalWorkerOptions.workerSrc).toBe('derived-worker-src');
                jest.dontMock('../pdfjsNpmWorker');
            });

            test.each([true, false])(
                'should call setBoxChangesEnabled with %s from the enablePdfjsFork flag when useNpmPdfjs flag is on',
                isForkEnabled => {
                    docBase.pdfjsLib = { GlobalWorkerOptions: {}, setBoxChangesEnabled: jest.fn() };
                    docBase.options = { pdfjs: { workerSrc: 'consumer-worker-src' } };
                    jest.spyOn(docBase, 'featureEnabled').mockImplementation(
                        flag => flag === 'useNpmPdfjs' || (flag === 'enablePdfjsFork' && isForkEnabled),
                    );

                    docBase.setupPdfjs();

                    expect(docBase.pdfjsLib.setBoxChangesEnabled).toBeCalledWith(isForkEnabled);
                },
            );
        });

        describe('isReadOnlyFormFieldsEnabled()', () => {
            test.each`
                enabledFlags                                                      | expected
                ${['enableReadOnlyFormFields', 'useNpmPdfjs', 'enablePdfjsFork']} | ${true}
                ${['enableReadOnlyFormFields', 'useNpmPdfjs']}                    | ${false}
                ${['enableReadOnlyFormFields', 'enablePdfjsFork']}                | ${false}
                ${['enableReadOnlyFormFields']}                                   | ${false}
                ${['useNpmPdfjs', 'enablePdfjsFork']}                             | ${false}
            `('should return $expected when only $enabledFlags are on', ({ enabledFlags, expected }) => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag => enabledFlags.includes(flag));

                expect(docBase.isReadOnlyFormFieldsEnabled()).toBe(expected);
            });
        });

        describe('initPrint()', () => {
            test('should add print checkmark', () => {
                docBase.initPrint();

                const mockCheckmark = document.createElement('div');
                mockCheckmark.innerHTML = `${ICON_PRINT_CHECKMARK}`.trim();
                expect(docBase.printPopup.printCheckmark.innerHTML).toBe(mockCheckmark.innerHTML);
            });

            test('should hide the print checkmark', () => {
                docBase.initPrint();

                expect(docBase.printPopup.printCheckmark.classList.contains(CLASS_HIDDEN));
            });

            test('should add the loading indicator', () => {
                docBase.initPrint();

                const mockIndicator = document.createElement('div');
                mockIndicator.innerHTML = `
                <div></div>
                <div></div>
                <div></div>
                `.trim();
                expect(docBase.printPopup.loadingIndicator.innerHTML.replace(/\s/g, '')).toBe(
                    mockIndicator.innerHTML.replace(/\s/g, ''),
                );
                expect(docBase.printPopup.loadingIndicator.classList.contains('bp-crawler')).toBe(true);
            });
        });

        describe('print()', () => {
            beforeEach(() => {
                jest.useFakeTimers();

                docBase.printBlob = undefined;
                stubs.fetchPrintBlob = jest.spyOn(docBase, 'fetchPrintBlob').mockReturnValue({
                    then: jest.fn(),
                });
                docBase.initPrint();
                stubs.show = jest.spyOn(docBase.printPopup, 'show');
            });

            afterEach(() => {
                jest.clearAllTimers();
            });

            test('should request the print blob if it is not ready', () => {
                docBase.print();
                expect(stubs.fetchPrintBlob).toBeCalled();
            });

            test('should show the print popup and disable the print button if the blob is not ready', () => {
                jest.spyOn(docBase.printPopup, 'disableButton').mockImplementation();

                docBase.print();

                jest.advanceTimersByTime(PRINT_DIALOG_TIMEOUT_MS + 1);

                expect(stubs.show).toBeCalledWith(__('print_loading'), __('print'), expect.any(Function));
                expect(docBase.printPopup.disableButton).toBeCalled();
            });

            test("should directly print if print blob is ready and the print dialog hasn't been shown yet", () => {
                docBase.printBlob = {};
                docBase.printDialogTimeout = setTimeout(() => {});
                jest.spyOn(docBase, 'browserPrint').mockImplementation();

                docBase.print();
                expect(docBase.browserPrint).toBeCalled();
            });

            test("should directly print if print blob is ready and the print dialog isn't visible", () => {
                docBase.printBlob = {};
                docBase.printDialogTimeout = null;
                jest.spyOn(docBase.printPopup, 'isVisible').mockReturnValue(false);
                jest.spyOn(docBase, 'browserPrint').mockImplementation();

                docBase.print();
                expect(docBase.browserPrint).toBeCalled();
            });

            test('should update the print popup UI if popup is visible and there is no current print timeout', () => {
                docBase.printBlob = {};

                jest.spyOn(docBase.printPopup, 'isVisible').mockReturnValue(true);

                docBase.print();

                expect(docBase.printPopup.buttonEl.classList.contains('is-disabled')).toBe(false);
                expect(docBase.printPopup.messageEl.textContent).toBe(__('print_ready'));
                expect(docBase.printPopup.loadingIndicator.classList.contains(CLASS_HIDDEN)).toBe(true);
                expect(docBase.printPopup.printCheckmark.classList.contains(CLASS_HIDDEN)).toBe(false);
            });
        });

        describe('setupPageIds()', () => {
            test('should add page IDs', () => {
                const pageEl = document.createElement('div');
                pageEl.classList.add('page');
                pageEl.dataset.pageNumber = 2;
                docBase.containerEl.appendChild(pageEl);

                docBase.setupPageIds();

                expect(pageEl.id).toBe('bp-page-2');
            });
        });

        describe('fetchPrintBlob()', () => {
            beforeEach(() => {
                stubs.get = jest.spyOn(stubs.api, 'get').mockResolvedValue('blob');
            });

            test('should get and set the blob', () => {
                return docBase.fetchPrintBlob('url').then(() => {
                    expect(docBase.printBlob).toBe('blob');
                });
            });

            test('should pass auth headers when fetching the print blob', () => {
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);

                return docBase.fetchPrintBlob('url').then(() => {
                    expect(stubs.get).toHaveBeenCalledWith('url', { type: 'blob', headers: mockHeaders });
                    expect(docBase.printBlob).toBe('blob');
                });
            });
        });

        describe('handlePageSubmit()', () => {
            test('should handle setting page and focusing wrapper', () => {
                const pageNumber = 3;
                jest.spyOn(docBase, 'setPage').mockImplementation();
                jest.spyOn(docBase.docEl, 'focus').mockImplementation();

                docBase.handlePageSubmit(pageNumber);

                expect(docBase.setPage).toHaveBeenCalledWith(pageNumber);
                expect(docBase.docEl.focus).toHaveBeenCalled();
            });
        });

        describe('loadUI()', () => {
            test('should create controls root and render the controls', () => {
                jest.spyOn(docBase, 'renderUI').mockImplementation();

                docBase.loadUI();

                expect(docBase.controls).toBeInstanceOf(ControlsRoot);
                expect(docBase.renderUI).toBeCalled();
            });

            test('should re-render without recreating the controls when already loaded', () => {
                jest.spyOn(docBase, 'renderUI').mockImplementation();
                const subscribeSpy = jest.spyOn(docBase.annotationControlsFSM, 'subscribe');

                docBase.loadUI();
                const { controls } = docBase;
                subscribeSpy.mockClear();

                docBase.loadUI();

                expect(docBase.controls).toBe(controls);
                expect(subscribeSpy).not.toBeCalled();
                expect(docBase.renderUI).toBeCalledTimes(2);
            });

            test.each`
                features                                                | isBlueprintEnabled
                ${{ blueprintMigrationControlsBar: { enabled: true } }} | ${true}
                ${{ blueprintMigrationArchive: { enabled: true } }}     | ${true}
                ${{}}                                                   | ${false}
            `(
                'should set isBlueprintEnabled to $isBlueprintEnabled for features $features',
                ({ features, isBlueprintEnabled }) => {
                    jest.spyOn(docBase, 'renderUI').mockImplementation();
                    docBase.options.features = features;

                    docBase.loadUI();

                    expect(docBase.controls.isBlueprintEnabled).toBe(isBlueprintEnabled);
                },
            );
        });

        describe('renderUI()', () => {
            const getProps = instance => instance.controls.render.mock.calls[0][0].props;

            beforeEach(() => {
                jest.spyOn(docBase, 'areNewAnnotationsEnabled').mockReturnValue(true);
                jest.spyOn(docBase, 'hasAnnotationCreatePermission').mockReturnValue(true);
                jest.spyOn(docBase, 'isFindDisabled').mockReturnValue(false);

                docBase.controls = {
                    render: jest.fn(),
                };
                docBase.pdfViewer = {
                    currentPageNumber: 1,
                    currentScale: 0.9,
                    pagesCount: 4,
                };
                stubs.checkPermission.mockReturnValue(true);
            });

            test('should create all controls with their default values', () => {
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    annotationColor: '#0061d5',
                    annotationMode: 'none',
                    hasAnnotationsOnlyControls: false,
                    hasHighlight: true,
                    hasRegion: true,
                    maxScale: 10,
                    minScale: 0.1,
                    onAnnotationColorChange: docBase.handleAnnotationColorChange,
                    onAnnotationModeClick: docBase.handleAnnotationControlsClick,
                    onAnnotationModeEscape: docBase.handleAnnotationControlsEscape,
                    onFindBarToggle: docBase.toggleFindBar,
                    onFullscreenToggle: docBase.toggleFullscreen,
                    onPageChange: docBase.setPage,
                    onPageSubmit: docBase.handlePageSubmit,
                    onThumbnailsToggle: docBase.toggleThumbnails,
                    onZoomIn: docBase.zoomIn,
                    onZoomOut: docBase.zoomOut,
                    pageCount: docBase.pdfViewer.pagesCount,
                    pageNumber: docBase.pdfViewer.currentPageNumber,
                    scale: 0.9,
                });
            });

            test('should pass the annotations-only controls state to the controls', () => {
                jest.spyOn(docBase, 'hasAnnotationsOnlyControls').mockReturnValue(true);

                docBase.renderUI();

                expect(getProps(docBase).hasAnnotationsOnlyControls).toBe(true);
            });

            test.each`
                features                                                 | Controls
                ${{ blueprintMigrationControlsBar: { enabled: true } }}  | ${DocControlsV2}
                ${{ blueprintMigrationControlsBar: { enabled: false } }} | ${DocControls}
                ${{}}                                                    | ${DocControls}
            `('should render $Controls.name for features $features', ({ features, Controls }) => {
                docBase.options.features = features;
                docBase.renderUI();

                expect(docBase.controls.render.mock.calls[0][0].type).toBe(Controls);
            });

            test('should not add annotation controls if missing create permission', () => {
                docBase.hasAnnotationCreatePermission.mockReturnValue(false);
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    hasDrawing: false,
                    hasHighlight: false,
                    hasRegion: false,
                });
            });

            test('should not add annotation controls if new annotations are not enabled', () => {
                docBase.areNewAnnotationsEnabled.mockReturnValue(false);
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    hasDrawing: false,
                    hasHighlight: false,
                    hasRegion: false,
                });
            });

            test('should not add highlight control if download permissions are missing', () => {
                stubs.checkPermission.mockReturnValue(false);
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    hasHighlight: false,
                });
            });

            test.each([true, false])('should enable or disable the findbar toggle based on its option', option => {
                jest.spyOn(docBase, 'isFindDisabled').mockReturnValue(!option);

                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    onFindBarToggle: option ? docBase.toggleFindBar : undefined,
                });
            });

            test.each([true, false])('should enable or disable the thumbnail toggle based on its option', option => {
                docBase.options.enableThumbnailsSidebar = option;
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    onThumbnailsToggle: option ? docBase.toggleThumbnails : undefined,
                });
            });

            test.each([true, false])(
                'should route the zoom controls to the gallery scale, or the document scale, based on the zoom flag',
                isEnhancedGalleryEnabled => {
                    docBase.galleryController = {
                        isOpen: true,
                        isEnhancedGalleryEnabled,
                        canRender: jest.fn().mockReturnValue(true),
                        destroy: jest.fn(),
                        scale: 1.5,
                        toggle: jest.fn(),
                        zoomIn: jest.fn(),
                        zoomOut: jest.fn(),
                    };

                    docBase.renderUI();

                    expect(getProps(docBase)).toMatchObject({
                        hasGalleryZoom: isEnhancedGalleryEnabled,
                        isGalleryOpen: true,
                        maxScale: isEnhancedGalleryEnabled ? GALLERY_MAX_SCALE : 10,
                        minScale: isEnhancedGalleryEnabled ? GALLERY_MIN_SCALE : 0.1,
                        onZoomIn: isEnhancedGalleryEnabled ? docBase.galleryController.zoomIn : docBase.zoomIn,
                        onZoomOut: isEnhancedGalleryEnabled ? docBase.galleryController.zoomOut : docBase.zoomOut,
                        scale: isEnhancedGalleryEnabled ? 1.5 : 0.9,
                    });
                },
            );

            test.each([true, false])('should enable or disable the gallery toggle based on mobile', isMobile => {
                docBase.isMobile = isMobile;
                jest.spyOn(docBase.galleryController, 'canRender').mockReturnValue(true);
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    onGalleryToggle: isMobile ? undefined : docBase.galleryController.toggle,
                });
            });

            test.each`
                description                     | features                               | pagesCount
                ${'the flag is omitted'}        | ${undefined}                           | ${4}
                ${'the flag is disabled'}       | ${{ galleryView: { enabled: false } }} | ${4}
                ${'the document has 1 page'}    | ${{ galleryView: { enabled: true } }}  | ${1}
                ${'the page limit is exceeded'} | ${{ galleryView: { enabled: true } }}  | ${GALLERY_MAX_PAGES + 1}
            `('should hide the gallery toggle when $description', ({ features, pagesCount }) => {
                docBase.galleryController = new GalleryController({ containerEl: docBase.containerEl, features });
                docBase.pdfViewer.pagesCount = pagesCount;

                docBase.renderUI();

                expect(getProps(docBase).onGalleryToggle).toBeUndefined();
            });

            test('should show the gallery toggle when the flag is enabled and the page count is in range', () => {
                docBase.galleryController = new GalleryController({
                    containerEl: docBase.containerEl,
                    features: { galleryView: { enabled: true } },
                });
                docBase.pdfViewer.pagesCount = GALLERY_MAX_PAGES;

                docBase.renderUI();

                expect(getProps(docBase).onGalleryToggle).toBe(docBase.galleryController.toggle);
            });

            test('should hide annotation create controls when in bounding box mode', () => {
                docBase.currentAnnotatorViewMode = 'boundingBoxes';
                docBase.options.showAnnotationsDrawingCreate = true;
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    hasDrawing: false,
                    hasHighlight: false,
                    hasRegion: false,
                });
            });

            test('should show annotation create controls when in annotations mode', () => {
                docBase.currentAnnotatorViewMode = 'annotations';
                docBase.options.showAnnotationsDrawingCreate = true;
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    hasDrawing: true,
                    hasHighlight: true,
                    hasRegion: true,
                });
            });

            test('should show all annotation create controls when rotated', () => {
                docBase.currentAnnotatorViewMode = 'annotations';
                docBase.options.showAnnotationsDrawingCreate = true;
                docBase.rotationAngle = 90;
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    hasDrawing: true,
                    hasHighlight: true,
                    hasRegion: true,
                });
            });

            test('should pass onRotateLeft when rotate.enabled feature flag is true and file is PDF', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(feature => feature === 'rotate.enabled');
                docBase.options.file.extension = 'pdf';
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    onRotateLeft: docBase.rotateLeft,
                });
            });

            test('should not pass onRotateLeft when rotate.enabled feature flag is false', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);
                docBase.options.file.extension = 'pdf';
                docBase.renderUI();

                expect(getProps(docBase)).toMatchObject({
                    onRotateLeft: undefined,
                });
            });
        });

        describe('rotateLeft()', () => {
            beforeEach(() => {
                jest.spyOn(docBase, 'emit').mockImplementation();
                jest.spyOn(docBase, 'enableAnnotationControls').mockImplementation();
                jest.spyOn(docBase, 'disableAnnotationControls').mockImplementation();
                jest.spyOn(docBase, 'renderUI').mockImplementation();

                docBase.pdfViewer = {
                    currentPageNumber: 3,
                    pagesRotation: 0,
                };
                docBase.rotationAngle = 0;
            });

            test('should rotate 90 degrees counterclockwise', () => {
                docBase.rotateLeft();

                expect(docBase.rotationAngle).toBe(270);
                expect(docBase.pdfViewer.pagesRotation).toBe(270);
            });

            test('should cycle through all rotation states', () => {
                docBase.rotateLeft();
                expect(docBase.rotationAngle).toBe(270);

                docBase.rotateLeft();
                expect(docBase.rotationAngle).toBe(180);

                docBase.rotateLeft();
                expect(docBase.rotationAngle).toBe(90);

                docBase.rotateLeft();
                expect(docBase.rotationAngle).toBe(0);
            });

            test('should preserve the current page number', () => {
                docBase.rotateLeft();

                expect(docBase.pdfViewer.currentPageNumber).toBe(3);
            });

            test('should emit a rotate event', () => {
                docBase.rotateLeft();

                expect(docBase.emit).toBeCalledWith('rotate');
            });

            test('should refresh thumbnails sidebar if present', () => {
                docBase.thumbnailsSidebar = { refresh: jest.fn(), destroy: jest.fn() };
                docBase.rotateLeft();

                expect(docBase.thumbnailsSidebar.refresh).toBeCalled();
            });

            test('should not fail if thumbnails sidebar is not present', () => {
                docBase.thumbnailsSidebar = null;

                expect(() => docBase.rotateLeft()).not.toThrow();
            });

            test('should call renderUI', () => {
                docBase.rotateLeft();

                expect(docBase.renderUI).toBeCalled();
            });

            test('should emit scale event with rotationAngle', () => {
                docBase.pdfViewer.currentScale = 1.5;
                docBase.rotateLeft();

                expect(docBase.emit).toBeCalledWith('scale', {
                    scale: 1.5,
                    rotationAngle: 270,
                });
            });

            describe('animation', () => {
                const { matchMedia } = window;
                let pageEl;

                beforeEach(() => {
                    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
                    pageEl = document.createElement('div');
                    pageEl.style.rotate = 'none';
                    pageEl.animate = jest.fn(() => ({ cancel: jest.fn() }));
                    Object.defineProperty(pageEl, 'offsetWidth', { value: 400 });
                    docBase.pdfViewer._getVisiblePages = () => ({ views: [{ view: { div: pageEl } }] });
                });

                afterEach(() => {
                    window.matchMedia = matchMedia;
                });

                test('should turn visible pages after the new rotation and scale are applied', () => {
                    let stateWhenAnimated;
                    pageEl.animate.mockImplementation(() => {
                        stateWhenAnimated = {
                            pagesRotation: docBase.pdfViewer.pagesRotation,
                            scaleEmitted: docBase.emit.mock.calls.some(([name]) => name === 'scale'),
                        };
                        return { cancel: jest.fn() };
                    });

                    docBase.rotateLeft({ detail: 1 });

                    expect(stateWhenAnimated).toEqual({ pagesRotation: 270, scaleEmitted: true });
                });

                test('should rotate immediately when not triggered by a pointer click', () => {
                    docBase.rotateLeft();

                    expect(docBase.pdfViewer.pagesRotation).toBe(270);
                    expect(pageEl.animate).not.toBeCalled();
                });
            });
        });

        describe('bindDOMListeners()', () => {
            const originalLocation = window.location;

            beforeEach(() => {
                stubs.addEventListener = jest.spyOn(docBase.docEl, 'addEventListener').mockImplementation();
                stubs.addListener = jest.spyOn(fullscreen, 'addListener').mockImplementation();
            });

            test('should add the correct listeners', () => {
                docBase.hasTouch = false;
                docBase.bindDOMListeners();

                expect(stubs.addEventListener).toBeCalledWith('keydown', docBase.handleDocElKeydown);
                expect(stubs.addEventListener).toBeCalledWith('scroll', docBase.throttledScrollHandler);
                expect(stubs.addEventListener).not.toBeCalledWith('touchstart', docBase.pinchToZoomStartHandler);
                expect(stubs.addEventListener).not.toBeCalledWith('touchmove', docBase.pinchToZoomChangeHandler);
                expect(stubs.addEventListener).not.toBeCalledWith('touchend', docBase.pinchToZoomEndHandler);
            });

            test('should add the pinch to zoom handler if touch is detected', () => {
                docBase.hasTouch = true;
                docBase.bindDOMListeners();

                expect(stubs.addEventListener).toBeCalledWith('touchstart', docBase.pinchToZoomStartHandler, undefined);
                expect(stubs.addEventListener).toBeCalledWith('touchmove', docBase.pinchToZoomChangeHandler, undefined);
                expect(stubs.addEventListener).toBeCalledWith('touchend', docBase.pinchToZoomEndHandler);
            });

            test('should add wheel listener when pinchToZoom.enabled feature flag is true', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(feature => feature === 'pinchToZoom.enabled');
                docBase.bindDOMListeners();

                expect(stubs.addEventListener).toBeCalledWith('wheel', docBase.trackpadPinchToZoomHandler, {
                    passive: false,
                });
            });

            test('should add the form field listeners when read-only form fields are enabled', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(feature =>
                    READ_ONLY_FORM_FIELDS_FLAGS.includes(feature),
                );
                docBase.bindDOMListeners();

                expect(stubs.addEventListener).toHaveBeenCalledWith('beforeinput', expect.any(Function));
                expect(stubs.addEventListener).toHaveBeenCalledWith('wheel', docBase.handleFormFieldWheel, {
                    passive: false,
                });
                expect(stubs.addEventListener).toHaveBeenCalledWith('click', expect.any(Function), true);
            });

            test('should not add the form field listeners when read-only form fields are disabled', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);
                docBase.bindDOMListeners();

                expect(stubs.addEventListener).not.toHaveBeenCalledWith('beforeinput', expect.any(Function));
                expect(stubs.addEventListener).not.toHaveBeenCalledWith('click', expect.any(Function), true);
                expect(stubs.addEventListener).not.toHaveBeenCalledWith(
                    'wheel',
                    docBase.handleFormFieldWheel,
                    expect.anything(),
                );
            });

            test('should not add wheel listener when pinchToZoom.enabled feature flag is false', () => {
                jest.spyOn(docBase, 'featureEnabled').mockReturnValue(false);
                docBase.bindDOMListeners();

                expect(stubs.addEventListener).not.toBeCalledWith(
                    'wheel',
                    docBase.trackpadPinchToZoomHandler,
                    expect.anything(),
                );
            });

            test('should set touch-action to pan-x pan-y when disableNativePinchToZoom query param is present', () => {
                docBase.hasTouch = true;
                delete window.location;
                window.location = { search: '?disableNativePinchToZoom' };

                docBase.bindDOMListeners();

                expect(docBase.docEl.style.touchAction).toBe('pan-x pan-y');

                window.location = originalLocation;
            });

            test('should set touch-action to none when disableAllTouchActions query param is present', () => {
                docBase.hasTouch = true;
                delete window.location;
                window.location = { search: '?disableAllTouchActions' };

                docBase.bindDOMListeners();

                expect(docBase.docEl.style.touchAction).toBe('none');

                window.location = originalLocation;
            });

            test('should not set touch-action when disableNativePinchToZoom query param is absent', () => {
                docBase.hasTouch = true;
                delete window.location;
                window.location = { search: '' };

                docBase.bindDOMListeners();

                expect(docBase.docEl.style.touchAction).not.toBe('pan-x pan-y');

                window.location = originalLocation;
            });

            test('should add touch listeners with passive false when forceNonPassiveTouchListeners query param is present', () => {
                docBase.hasTouch = true;
                delete window.location;
                window.location = { search: '?forceNonPassiveTouchListeners' };

                docBase.bindDOMListeners();

                expect(stubs.addEventListener).toBeCalledWith('touchstart', docBase.pinchToZoomStartHandler, {
                    passive: false,
                });
                expect(stubs.addEventListener).toBeCalledWith('touchmove', docBase.pinchToZoomChangeHandler, {
                    passive: false,
                });

                window.location = originalLocation;
            });

            test('should add touch listeners without passive false when forceNonPassiveTouchListeners query param is absent', () => {
                docBase.hasTouch = true;
                delete window.location;
                window.location = { search: '' };

                docBase.bindDOMListeners();

                expect(stubs.addEventListener).toBeCalledWith('touchstart', docBase.pinchToZoomStartHandler, undefined);
                expect(stubs.addEventListener).toBeCalledWith('touchmove', docBase.pinchToZoomChangeHandler, undefined);

                window.location = originalLocation;
            });
        });

        describe('unbindDOMListeners()', () => {
            beforeEach(() => {
                stubs.removeEventListener = jest.spyOn(docBase.docEl, 'removeEventListener').mockImplementation();
                stubs.removeFullscreenListener = jest.spyOn(fullscreen, 'removeListener').mockImplementation();
            });

            test('should remove the docBase element listeners if the docBase element exists', () => {
                docBase.unbindDOMListeners();

                expect(stubs.removeEventListener).toBeCalledWith('keydown', docBase.handleDocElKeydown);
                expect(stubs.removeEventListener).toBeCalledWith('scroll', docBase.throttledScrollHandler);
                expect(stubs.removeEventListener).toHaveBeenCalledWith('wheel', docBase.handleFormFieldWheel);
                expect(stubs.removeEventListener).toHaveBeenCalledWith('click', expect.any(Function), true);
                ['beforeinput', 'copy', 'cut', 'dragstart'].forEach(eventName => {
                    expect(stubs.removeEventListener).toHaveBeenCalledWith(eventName, expect.any(Function));
                });
            });

            test('should not remove the doc element listeners if the doc element does not exist', () => {
                const docElTemp = docBase.docEl;
                docBase.docEl = null;

                docBase.unbindDOMListeners();
                expect(stubs.removeEventListener).not.toBeCalled();

                docBase.docEl = docElTemp;
            });

            test('should remove pinch to zoom listeners if the browser has touch', () => {
                docBase.hasTouch = true;

                docBase.unbindDOMListeners();
                expect(stubs.removeEventListener).toBeCalledWith('touchstart', docBase.pinchToZoomStartHandler);
                expect(stubs.removeEventListener).toBeCalledWith('touchmove', docBase.pinchToZoomChangeHandler);
                expect(stubs.removeEventListener).toBeCalledWith('touchend', docBase.pinchToZoomEndHandler);
            });

            test('should not remove the pinch to zoom listeners if the browser does not have touch', () => {
                docBase.hasTouch = false;

                docBase.unbindDOMListeners();
                expect(stubs.removeEventListener).not.toBeCalledWith('touchstart', docBase.pinchToZoomStartHandler);
                expect(stubs.removeEventListener).not.toBeCalledWith('touchmove', docBase.pinchToZoomChangeHandler);
                expect(stubs.removeEventListener).not.toBeCalledWith('touchend', docBase.pinchToZoomEndHandler);
            });

            test('should remove wheel listener when pinchToZoom.enabled feature flag is true', () => {
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(feature => feature === 'pinchToZoom.enabled');
                docBase.unbindDOMListeners();

                expect(stubs.removeEventListener).toBeCalledWith('wheel', docBase.trackpadPinchToZoomHandler);
            });
        });

        describe('unbindEventBusListeners', () => {
            test('should remove all the event listeners on the internal PDFJS event bus', () => {
                docBase.pdfEventBus = {
                    _listeners: {
                        event1: [() => {}],
                        event2: [() => {}, () => {}],
                    },
                    off: jest.fn(),
                };

                docBase.unbindEventBusListeners();

                expect(docBase.pdfEventBus.off).toBeCalledTimes(3);
            });
        });

        describe('pagesinitHandler()', () => {
            beforeEach(() => {
                stubs.loadUI = jest.spyOn(docBase, 'loadUI').mockImplementation();
                stubs.setPage = jest.spyOn(docBase, 'setPage').mockImplementation();
                stubs.getCachedPage = jest.spyOn(docBase, 'getCachedPage').mockImplementation();
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                stubs.setupPages = jest.spyOn(docBase, 'setupPageIds').mockImplementation();
                stubs.requestOcrPdfConversion = jest.spyOn(docBase, 'requestOcrPdfConversion').mockImplementation();
            });

            test('should request the ocr_pdf conversion on first load only', () => {
                docBase.pdfViewer = {
                    currentScale: 'unknown',
                    pagesCount: 3,
                };
                docBase.loaded = false;

                docBase.pagesinitHandler();
                expect(stubs.requestOcrPdfConversion).toBeCalledTimes(1);

                docBase.pagesinitHandler();
                expect(stubs.requestOcrPdfConversion).toBeCalledTimes(1);
            });

            test('should load UI, check the pagination buttons, set the page, and make document scrollable', () => {
                docBase.pdfViewer = {
                    currentScale: 'unknown',
                };

                docBase.pagesinitHandler();
                expect(docBase.docEl).toHaveClass('bp-is-scrollable');
                expect(stubs.loadUI).toBeCalled();
                expect(stubs.setPage).toBeCalled();
                expect(stubs.setupPages).toBeCalled();
            });

            test("should broadcast that the preview is loaded if it hasn't already", () => {
                docBase.pdfViewer = {
                    currentScale: 'unknown',
                };
                docBase.loaded = false;
                docBase.pdfViewer.pagesCount = 5;
                docBase.startPageNum = 1;

                docBase.pagesinitHandler();
                expect(stubs.emit).toBeCalledWith(VIEWER_EVENT.load, {
                    numPages: 5,
                    scale: 'unknown',
                    currentPage: 1,
                });
                expect(docBase.loaded).toBe(true);
            });

            test('should set the start page based', () => {
                const START_PAGE_NUM = 2;
                const PAGES_COUNT = 3;
                docBase.startPageNum = START_PAGE_NUM;
                docBase.pdfViewer = {
                    pagesCount: PAGES_COUNT,
                };
                docBase.pagesinitHandler();

                expect(stubs.setPage).toBeCalledWith(START_PAGE_NUM);
            });

            test('should open the page selected from a thumbnail before the pdf loaded instead of the start page', () => {
                jest.spyOn(docBase, 'cachePage').mockImplementation();
                jest.spyOn(document, 'querySelector').mockReturnValue(null);
                docBase.startPageNum = 1;
                docBase.pdfViewer = undefined;
                docBase.preloader = { thumbnailsOpen: true };
                docBase.thumbnailsSidebar = { destroy: jest.fn(), setCurrentPage: jest.fn() };

                DocBaseViewer.prototype.setPage.call(docBase, 3);
                docBase.pdfViewer = { currentScale: 1, pagesCount: 5 };
                docBase.pagesinitHandler();

                expect(stubs.setPage).toBeCalledWith(3);
                expect(docBase.pageSelectedBeforeLoad).toBeUndefined();
            });

            test('should set the current page and file length', () => {
                docBase.pdfViewer = {
                    currentScale: 'unknown',
                };
                docBase.pageTracker = new PageTracker({ isActive: true });
                stubs.setCurrentPage = jest.spyOn(docBase.pageTracker, 'setCurrentPage').mockImplementation();
                stubs.setFileLength = jest.spyOn(docBase.pageTracker, 'setFileLength').mockImplementation();
                docBase.pagesinitHandler();
                expect(stubs.setCurrentPage).toBeCalled();
                expect(stubs.setFileLength).toBeCalled();
            });

            test('should not call the PageTracker init function', () => {
                docBase.pdfViewer = {
                    currentScale: 'unknown',
                };
                docBase.pageTracker = new PageTracker({});
                stubs.pageTrackerInit = jest.spyOn(docBase.pageTracker, 'init');
                docBase.pagesinitHandler();
                expect(stubs.pageTrackerInit).not.toBeCalled();
            });

            test('should call the PageTracker init function', () => {
                docBase.pdfViewer = {
                    currentScale: 'unknown',
                };
                docBase.pageTracker = new PageTracker({ isActive: true });
                stubs.pageTrackerInit = jest.spyOn(docBase.pageTracker, 'init');
                docBase.pagesinitHandler();
                expect(stubs.pageTrackerInit).toBeCalled();
            });
        });

        describe('annotationlayerrenderedHandler()', () => {
            let pageEl;
            let annotationLayerEl;

            const getField = selector => annotationLayerEl.querySelector(selector);
            const renderLayer = () => docBase.annotationlayerrenderedHandler({ source: { div: pageEl } });

            beforeEach(() => {
                pageEl = document.createElement('div');
                pageEl.innerHTML = `
                    <div class="annotationLayer">
                        <section class="textWidgetAnnotation"><textarea class="multiline"></textarea></section>
                        <section class="textWidgetAnnotation"><input class="pdfReadOnly" type="text" disabled /></section>
                        <section class="buttonWidgetAnnotation checkBox"><input type="checkbox" /></section>
                        <section class="buttonWidgetAnnotation radioButton"><input type="radio" /></section>
                        <section class="choiceWidgetAnnotation"><select></select></section>
                    </div>
                `;
                annotationLayerEl = pageEl.querySelector('.annotationLayer');
            });

            test('should make text fields read-only but enabled so their content can scroll', () => {
                renderLayer();

                [getField('textarea'), getField('input.pdfReadOnly')].forEach(field => {
                    expect(field.readOnly).toBe(true);
                    expect(field.disabled).toBe(false);
                });
            });

            test('should disable checkboxes, radio buttons, and selects', () => {
                renderLayer();

                ['input[type="checkbox"]', 'input[type="radio"]', 'select'].forEach(selector => {
                    expect(getField(selector).disabled).toBe(true);
                });
            });

            test('should border fields using the document field objects', async () => {
                annotationLayerEl.querySelector('section').dataset.annotationId = '12R';
                docBase.pdfViewer = {
                    pdfDocument: {
                        getFieldObjects: jest
                            .fn()
                            .mockResolvedValue(
                                new Map([['notes', [{ id: '12R', strokeColor: new Uint8ClampedArray([0, 0, 0]) }]]]),
                            ),
                    },
                };

                await renderLayer();

                expect(annotationLayerEl.querySelector('section').style.borderColor).toBe('rgb(0, 0, 0)');
            });

            test('should resolve without borders when pdf.js cannot read field objects', async () => {
                annotationLayerEl.querySelector('section').dataset.annotationId = '12R';
                docBase.pdfViewer = {
                    pdfDocument: { getFieldObjects: jest.fn().mockRejectedValue(new Error('worker destroyed')) },
                };

                await expect(renderLayer()).resolves.toBeUndefined();
                expect(annotationLayerEl.querySelector('section').style.borderStyle).toBe('');
            });

            describe('with a link on the page', () => {
                const RESET_FORM_ANNOTATIONS = [{ id: '7R', resetForm: { fields: [], refs: [], include: false } }];
                const fieldObjects = new Map([
                    ['notes', [{ id: '12R', strokeColor: new Uint8ClampedArray([0, 0, 0]) }]],
                ]);

                const getLinkContainer = () => annotationLayerEl.querySelector('.linkAnnotation');
                const getNotesContainer = () => annotationLayerEl.querySelector('[data-annotation-id="12R"]');
                const isLayerChecked = () => annotationLayerEl.hasAttribute('data-bp-reset-form-checked');

                beforeEach(() => {
                    annotationLayerEl.querySelector('section').dataset.annotationId = '12R';
                    annotationLayerEl.insertAdjacentHTML(
                        'beforeend',
                        '<section class="linkAnnotation" data-annotation-id="7R"><a></a></section>',
                    );
                    docBase.pdfViewer = { pdfDocument: { getFieldObjects: jest.fn().mockResolvedValue(fieldObjects) } };
                });

                test('should mark reset-form buttons but skip borders when pdf.js reports a render error', async () => {
                    const getAnnotations = jest.fn().mockResolvedValue(RESET_FORM_ANNOTATIONS);

                    await docBase.annotationlayerrenderedHandler({
                        error: new Error('render failed'),
                        source: { div: pageEl, pdfPage: { getAnnotations } },
                    });

                    expect(getField('textarea').readOnly).toBe(true);
                    expect(getLinkContainer().hasAttribute('data-bp-reset-form')).toBe(true);
                    expect(getNotesContainer().style.borderStyle).toBe('');
                });

                test('should skip reading page annotations for documents without form fields', async () => {
                    const getAnnotations = jest.fn();
                    docBase.pdfViewer.pdfDocument.getFieldObjects.mockResolvedValue(null);

                    await docBase.annotationlayerrenderedHandler({
                        source: { div: pageEl, pdfPage: { getAnnotations } },
                    });

                    expect(getAnnotations).not.toHaveBeenCalled();
                    expect(isLayerChecked()).toBe(true);
                });

                test('should hold the page links until its annotations load', async () => {
                    let resolveAnnotations;
                    const annotationsPromise = new Promise(resolve => {
                        resolveAnnotations = resolve;
                    });
                    const getAnnotations = jest.fn(() => annotationsPromise);

                    const rendered = docBase.annotationlayerrenderedHandler({
                        source: { div: pageEl, pdfPage: { getAnnotations } },
                    });
                    await new Promise(resolve => {
                        setTimeout(resolve);
                    });
                    expect(getAnnotations).toHaveBeenCalled();
                    expect(isLayerChecked()).toBe(false);

                    resolveAnnotations(RESET_FORM_ANNOTATIONS);
                    await rendered;
                    expect(isLayerChecked()).toBe(true);
                });

                test('should release the page links when reading page annotations throws', async () => {
                    jest.spyOn(console, 'warn').mockImplementation();
                    const getAnnotations = jest.fn(() => {
                        throw new Error('page replaced');
                    });

                    await docBase.annotationlayerrenderedHandler({
                        source: { div: pageEl, pdfPage: { getAnnotations } },
                    });

                    expect(getLinkContainer().hasAttribute('data-bp-reset-form')).toBe(false);
                    expect(isLayerChecked()).toBe(true);
                });

                test('should warn and still draw borders when page annotations cannot be read', async () => {
                    const warn = jest.spyOn(console, 'warn').mockImplementation();
                    const getAnnotations = jest.fn().mockRejectedValue(new Error('worker destroyed'));

                    await docBase.annotationlayerrenderedHandler({
                        source: { div: pageEl, pdfPage: { getAnnotations } },
                    });

                    expect(warn).toHaveBeenCalledWith(expect.stringContaining('page annotations'), expect.any(Error));
                    expect(getLinkContainer().hasAttribute('data-bp-reset-form')).toBe(false);
                    expect(isLayerChecked()).toBe(true);
                    expect(getNotesContainer().style.borderStyle).toBe('solid');
                });

                test('should not warn when page annotations fail after the viewer is destroyed', async () => {
                    const warn = jest.spyOn(console, 'warn').mockImplementation();
                    jest.spyOn(docBase, 'isDestroyed').mockReturnValue(true);
                    const getAnnotations = jest.fn().mockRejectedValue(new Error('worker destroyed'));

                    await docBase.annotationlayerrenderedHandler({
                        source: { div: pageEl, pdfPage: { getAnnotations } },
                    });

                    expect(warn).not.toHaveBeenCalled();
                });

                test('should lock fields and resolve when pdf.js could not read field objects', async () => {
                    const getAnnotations = jest.fn();
                    docBase.pdfViewer.pdfDocument.getFieldObjects.mockRejectedValue(new Error('no field objects'));

                    await expect(
                        docBase.annotationlayerrenderedHandler({
                            error: new Error('no field objects'),
                            source: { div: pageEl, pdfPage: { getAnnotations } },
                        }),
                    ).resolves.toBeUndefined();
                    expect(getField('textarea').readOnly).toBe(true);
                    expect(getAnnotations).not.toHaveBeenCalled();
                    expect(isLayerChecked()).toBe(true);
                });
            });

            test('should skip reading page annotations but mark the layer checked when the page has no links', async () => {
                const getAnnotations = jest.fn();
                docBase.pdfViewer = { pdfDocument: { getFieldObjects: jest.fn().mockResolvedValue(new Map()) } };

                await docBase.annotationlayerrenderedHandler({ source: { div: pageEl, pdfPage: { getAnnotations } } });

                expect(getAnnotations).not.toHaveBeenCalled();
                expect(annotationLayerEl.hasAttribute('data-bp-reset-form-checked')).toBe(true);
            });

            test('should resolve without reading field objects when the event has no page element', async () => {
                const getFieldObjects = jest.fn();
                docBase.pdfViewer = { pdfDocument: { getFieldObjects } };

                await expect(docBase.annotationlayerrenderedHandler({})).resolves.toBeUndefined();
                expect(getFieldObjects).not.toHaveBeenCalled();
            });
        });

        describe('read-only form field event blocking', () => {
            let field;

            const dispatchCancelableEvent = (target, eventName) => {
                const event = new Event(eventName, { bubbles: true, cancelable: true });
                target.dispatchEvent(event);
                return event;
            };

            beforeEach(() => {
                docBase.docEl.innerHTML =
                    '<div class="page"><div class="annotationLayer"><textarea></textarea></div></div>';
                field = docBase.docEl.querySelector('textarea');
                docBase.options.file = {};
                stubs.checkPermission = jest.spyOn(file, 'checkPermission').mockReturnValue(true);
                jest.spyOn(docBase, 'featureEnabled').mockImplementation(flag =>
                    READ_ONLY_FORM_FIELDS_FLAGS.includes(flag),
                );
            });

            afterEach(() => {
                docBase.unbindDOMListeners();
            });

            test('should block typing into fields before they are locked', () => {
                docBase.bindDOMListeners();

                expect(dispatchCancelableEvent(field, 'beforeinput').defaultPrevented).toBe(true);
            });

            test('should allow copying field text if the user can download', () => {
                docBase.bindDOMListeners();

                expect(dispatchCancelableEvent(field, 'copy').defaultPrevented).toBe(false);
            });

            test.each(['copy', 'cut', 'dragstart'])(
                'should block %s from fields if the user cannot download',
                eventName => {
                    stubs.checkPermission.mockReturnValue(false);
                    docBase.bindDOMListeners();

                    expect(stubs.checkPermission).toHaveBeenCalledWith(docBase.options.file, PERMISSION_DOWNLOAD);
                    expect(dispatchCancelableEvent(field, eventName).defaultPrevented).toBe(true);
                },
            );

            test('should leave events outside the annotation layer alone', () => {
                stubs.checkPermission.mockReturnValue(false);
                docBase.bindDOMListeners();

                const pageEl = docBase.docEl.querySelector('.page');
                expect(dispatchCancelableEvent(pageEl, 'beforeinput').defaultPrevented).toBe(false);
                expect(dispatchCancelableEvent(pageEl, 'copy').defaultPrevented).toBe(false);
            });

            test('should stop blocking once listeners are unbound', () => {
                stubs.checkPermission.mockReturnValue(false);
                docBase.bindDOMListeners();
                docBase.unbindDOMListeners();

                expect(dispatchCancelableEvent(field, 'beforeinput').defaultPrevented).toBe(false);
                expect(dispatchCancelableEvent(field, 'copy').defaultPrevented).toBe(false);
            });

            describe('reset-form buttons', () => {
                let resetLink;
                let pageLink;

                const addLinkAnnotation = id => {
                    const container = document.createElement('section');
                    container.className = 'linkAnnotation';
                    container.dataset.annotationId = id;
                    const link = document.createElement('a');
                    link.onclick = jest.fn();
                    container.append(link);
                    docBase.docEl.querySelector('.annotationLayer').append(container);
                    return link;
                };

                beforeEach(async () => {
                    resetLink = addLinkAnnotation('7R');
                    pageLink = addLinkAnnotation('8R');
                    docBase.pdfViewer = { pdfDocument: { getFieldObjects: jest.fn().mockResolvedValue(new Map()) } };
                    await docBase.annotationlayerrenderedHandler({
                        source: {
                            div: docBase.docEl.querySelector('.page'),
                            pdfPage: {
                                getAnnotations: jest.fn().mockResolvedValue([
                                    { id: '7R', resetForm: { fields: [], refs: [], include: false } },
                                    { id: '8R', dest: 'page2' },
                                ]),
                            },
                        },
                    });
                });

                test('should stop clicks on reset-form buttons before pdf.js handles them', () => {
                    docBase.bindDOMListeners();

                    expect(dispatchCancelableEvent(resetLink, 'click').defaultPrevented).toBe(true);
                    expect(resetLink.onclick).not.toHaveBeenCalled();
                });

                test('should let clicks on other links through', () => {
                    docBase.bindDOMListeners();
                    dispatchCancelableEvent(pageLink, 'click');

                    expect(pageLink.onclick).toHaveBeenCalled();
                });

                test('should let reset-form clicks through once listeners are unbound', () => {
                    docBase.bindDOMListeners();
                    docBase.unbindDOMListeners();
                    dispatchCancelableEvent(resetLink, 'click');

                    expect(resetLink.onclick).toHaveBeenCalled();
                });
            });
        });

        describe('handleFormFieldWheel()', () => {
            let field;
            let regionLayerEl;

            const setScrollState = ({ scrollTop = 0, clientHeight = 50, scrollHeight = 200 } = {}) => {
                field.scrollTop = scrollTop;
                Object.defineProperty(field, 'clientHeight', { configurable: true, value: clientHeight });
                Object.defineProperty(field, 'scrollHeight', { configurable: true, value: scrollHeight });
            };
            const createWheelEvent = overrides => ({
                clientX: 50,
                clientY: 50,
                ctrlKey: false,
                deltaMode: WheelEvent.DOM_DELTA_PIXEL,
                deltaX: 0,
                deltaY: 30,
                preventDefault: jest.fn(),
                target: regionLayerEl,
                ...overrides,
            });

            beforeEach(() => {
                const pageEl = document.createElement('div');
                pageEl.className = 'page';
                pageEl.innerHTML = `
                    <div class="annotationLayer"><section class="textWidgetAnnotation"><textarea></textarea></section></div>
                    <div class="ba-Layer--region"></div>
                `;
                field = pageEl.querySelector('textarea');
                field.scrollBy = jest.fn();
                jest.spyOn(field, 'getBoundingClientRect').mockReturnValue({
                    bottom: 100,
                    left: 0,
                    right: 100,
                    top: 0,
                });
                regionLayerEl = pageEl.querySelector('.ba-Layer--region');
                setScrollState();
            });

            test('should scroll the field under the pointer when another layer receives the wheel', () => {
                const event = createWheelEvent();
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).toHaveBeenCalledWith(0, 30);
                expect(event.preventDefault).toHaveBeenCalled();
            });

            test('should leave the wheel to a scrollable popup above the field', () => {
                const replyEl = document.createElement('div');
                replyEl.style.overflowY = 'auto';
                Object.defineProperty(replyEl, 'clientHeight', { configurable: true, value: 50 });
                Object.defineProperty(replyEl, 'scrollHeight', { configurable: true, value: 300 });
                field.closest('.page').append(replyEl);
                const event = createWheelEvent({ target: replyEl });
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });

            test('should not scroll the field under an annotation popup, even when the popup cannot scroll', () => {
                const popupEl = document.createElement('div');
                popupEl.className = 'ba-Layer--popup';
                popupEl.innerHTML = '<button>Post</button>';
                field.closest('.page').append(popupEl);
                const event = createWheelEvent({ target: popupEl.querySelector('button') });
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });

            test('should scroll the field horizontally when the wheel moves mostly sideways', () => {
                Object.defineProperty(field, 'clientWidth', { configurable: true, value: 50 });
                Object.defineProperty(field, 'scrollWidth', { configurable: true, value: 200 });
                docBase.handleFormFieldWheel(createWheelEvent({ deltaX: 30, deltaY: 5 }));

                expect(field.scrollBy).toHaveBeenCalledWith(30, 0);
            });

            test('should let the page scroll when only the minor wheel axis can scroll the field', () => {
                Object.defineProperty(field, 'clientWidth', { configurable: true, value: 50 });
                Object.defineProperty(field, 'scrollWidth', { configurable: true, value: 200 });
                setScrollState({ scrollTop: 150 });
                const event = createWheelEvent({ deltaX: 5, deltaY: 30 });
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });

            test('should let the page scroll once the field reaches its end', () => {
                setScrollState({ scrollTop: 150 });
                const event = createWheelEvent();
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });

            test('should let the page scroll when the field does not scroll on that axis', () => {
                field.style.overflowY = 'hidden';
                const event = createWheelEvent();
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });

            test('should let the page scroll over a field that pdf.js renders hidden', () => {
                field.closest('section').style.visibility = 'hidden';
                const event = createWheelEvent();
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });

            test.each`
                scenario                                   | getOverrides
                ${'the field receives the wheel itself'}   | ${() => ({ target: field })}
                ${'the pointer is outside the field'}      | ${() => ({ clientX: 150 })}
                ${'the wheel is a pinch-to-zoom gesture'}  | ${() => ({ ctrlKey: true })}
                ${'the wheel happens outside of any page'} | ${() => ({ target: document.createElement('div') })}
            `('should leave the wheel alone when $scenario', ({ getOverrides }) => {
                const event = createWheelEvent(getOverrides());
                docBase.handleFormFieldWheel(event);

                expect(field.scrollBy).not.toHaveBeenCalled();
                expect(event.preventDefault).not.toHaveBeenCalled();
            });
        });

        describe('pagerenderedHandler()', () => {
            beforeEach(() => {
                docBase.event = {
                    pageNumber: 1,
                };
                docBase.pdfViewer = {
                    currentScale: 0.5,
                    currentScaleValue: 0.5,
                };
                docBase.somePageRendered = false;
                docBase.startPageRendered = false;

                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                stubs.emitMetric = jest.spyOn(docBase, 'emitMetric').mockImplementation();
                stubs.initThumbnails = jest.spyOn(docBase, 'initThumbnails').mockImplementation();
                stubs.hidePreload = jest.spyOn(docBase, 'hidePreload').mockImplementation();
                stubs.resize = jest.spyOn(docBase, 'resize').mockImplementation();
                stubs.resize = jest.spyOn(docBase, 'renderUI').mockImplementation();
                stubs.stop = jest.spyOn(Timer, 'stop').mockReturnValue({ elapsed: 1000 });
            });

            afterEach(() => {
                jest.restoreAllMocks();
            });

            test('should emit render metric event for start page if not already emitted', () => {
                docBase.pagerenderedHandler(docBase.event);
                expect(stubs.emitMetric).toBeCalledWith({
                    name: RENDER_EVENT,
                    data: 1000,
                });
            });

            test('should not emit render metric event if it was already emitted', () => {
                docBase.startPageRendered = true;
                docBase.pagerenderedHandler(docBase.event);
                expect(stubs.emitMetric).not.toBeCalled();
            });

            test('should not emit render metric event if rendered page is not start page', () => {
                docBase.pagerenderedHandler({ pageNumber: 5 });
                expect(stubs.emitMetric).not.toBeCalled();
            });

            test('should hide the preload and init thumbnails if no pages were previously rendered', () => {
                docBase.options.enableThumbnailsSidebar = true;
                docBase.pagerenderedHandler(docBase.event);
                expect(stubs.initThumbnails).toBeCalled();
                expect(stubs.hidePreload).toBeCalled();
                expect(docBase.somePageRendered).toBe(true);
                expect(docBase.resize).toBeCalled();
                expect(docBase.renderUI).toBeCalled();
            });

            test('should not init thumbnails if not enabled', () => {
                docBase.options.enableThumbnailsSidebar = false;
                docBase.pagerenderedHandler(docBase.event);
                expect(stubs.initThumbnails).not.toBeCalled();
                expect(docBase.renderUI).toBeCalled();
            });

            test('should stop polling the webp preload rep once the first page renders', () => {
                docBase.webpPreloadRepStatus = { destroy: jest.fn() };

                docBase.pagerenderedHandler(docBase.event);

                expect(docBase.webpPreloadRepStatus.destroy).toHaveBeenCalled();
            });

            test('should emit doc first pages metric if webp representation is available', () => {
                jest.spyOn(Date, 'now').mockReturnValue(100);
                docBase.startPageRendered = false;
                docBase.docFirstPagesEnabled = true;
                docBase.preloader = new DocFirstPreloader();
                docBase.preloader.loadTime = 20;
                docBase.preloader.retrievedPagesCount = 4;
                docBase.preloader.isWebp = true;
                docBase.pagerenderedHandler({ pageNumber: 1 });

                expect(stubs.emitMetric).toHaveBeenCalledWith({
                    data: 80,
                    name: 'preload_content_load_time_diff',
                });
            });

            test('should not emit doc first pages metric if no webp representation is available', () => {
                jest.spyOn(Date, 'now').mockReturnValue(100);
                docBase.startPageRendered = false;
                docBase.docFirstPagesEnabled = true;
                docBase.preloader = new DocFirstPreloader();
                docBase.preloader.loadTime = 20;
                docBase.preloader.retrievedPagesCount = 1;
                docBase.preloader.isWebp = false;
                docBase.pagerenderedHandler({ pageNumber: 1 });

                expect(stubs.emitMetric).not.toHaveBeenCalledWith({
                    data: 80,
                    name: 'preload_content_load_time_diff',
                });
            });

            test('should include rotationAngle in scale event', () => {
                docBase.rotationAngle = 90;
                docBase.pagerenderedHandler(docBase.event);

                expect(stubs.emit).toBeCalledWith('scale', {
                    scale: 0.5,
                    pageNum: 1,
                    rotationAngle: 90,
                });
            });

            test('should include rotationAngle of 0 in scale event when not rotated', () => {
                docBase.rotationAngle = 0;
                docBase.pagerenderedHandler(docBase.event);

                expect(stubs.emit).toBeCalledWith('scale', {
                    scale: 0.5,
                    pageNum: 1,
                    rotationAngle: 0,
                });
            });
        });

        describe('pagechangingHandler()', () => {
            beforeEach(() => {
                stubs.cachePage = jest.spyOn(docBase, 'cachePage').mockImplementation();
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                stubs.renderUI = jest.spyOn(docBase, 'renderUI').mockImplementation();
                docBase.event = {
                    pageNumber: 1,
                };
                docBase.pdfViewer = {
                    pageCount: 1,
                };
            });

            test('should emit the pagefocus event', () => {
                docBase.pagechangingHandler(docBase.event);

                expect(stubs.emit).toBeCalledWith('pagefocus', 1);
            });

            test('should update the current page', () => {
                docBase.pagechangingHandler(docBase.event);

                expect(stubs.renderUI);
            });

            test('should cache the page if it is loaded', () => {
                docBase.loaded = true;
                docBase.pagechangingHandler(docBase.event);

                expect(stubs.cachePage).toBeCalledWith(docBase.event.pageNumber);
            });

            test('should not cache the page if it is not loaded', () => {
                docBase.loaded = false;
                docBase.pagechangingHandler(docBase.event);

                expect(stubs.cachePage).not.toBeCalled();
            });

            test('should call the PageTracker handler page change', () => {
                docBase.pageTracker = new PageTracker({ isActive: true });
                stubs.handleViewerPageChange = jest.spyOn(docBase.pageTracker, 'handleViewerPageChange');
                docBase.pagechangingHandler(docBase.event);
                expect(stubs.handleViewerPageChange).toBeCalled();
            });

            test('should select the new page in the thumbnails sidebar', () => {
                docBase.thumbnailsSidebar = { setCurrentPage: jest.fn(), destroy: jest.fn() };

                docBase.pagechangingHandler({ pageNumber: 2 });

                expect(docBase.thumbnailsSidebar.setCurrentPage).toBeCalledWith(2);
            });
        });

        describe('onThumbnailSelectHandler()', () => {
            test('should navigate to the selected page and emit the navigate metric', () => {
                jest.spyOn(docBase, 'setPage').mockImplementation();
                jest.spyOn(docBase, 'emitMetric').mockImplementation();

                docBase.onThumbnailSelectHandler(3);

                expect(docBase.setPage).toBeCalledWith(3);
                expect(docBase.emitMetric).toBeCalledWith({ name: USER_DOCUMENT_THUMBNAIL_EVENTS.NAVIGATE, data: 3 });
            });
        });

        describe('handleDocElKeydown()', () => {
            test.each(['Enter', 'Escape', 'Space'])('should ignore %s key events', key => {
                const event = { key, stopPropagation: jest.fn() };

                docBase.handleDocElKeydown(event);

                expect(event.stopPropagation).not.toBeCalled();
            });

            test.each(['Left', 'Right', 'Up', 'Down'])('should ignore %s key events without alt', key => {
                const event = { altKey: false, key, stopPropagation: jest.fn() };

                docBase.handleDocElKeydown(event);

                expect(event.stopPropagation).not.toBeCalled();
            });

            test.each(['Left', 'Right', 'Up', 'Down'])('should stop propagation for %s key events with alt', key => {
                const event = { altKey: true, key, stopPropagation: jest.fn() };

                docBase.handleDocElKeydown(event);

                expect(event.stopPropagation).toBeCalled();
            });
        });

        describe('handleFullscreenEnter()', () => {
            test('should update the scale value, and resize the page', () => {
                docBase.pdfViewer = {
                    presentationModeState: 'normal',
                    currentScaleValue: 'normal',
                };
                const resizeStub = jest.spyOn(docBase, 'resize').mockImplementation();

                docBase.handleFullscreenEnter();
                expect(resizeStub).toBeCalled();
                expect(docBase.pdfViewer.currentScaleValue).toBe('page-fit');
            });
        });

        describe('handleFullscreenExit()', () => {
            beforeEach(() => {
                jest.spyOn(docBase, 'areNewAnnotationsEnabled').mockReturnValue(true);
                jest.spyOn(docBase, 'enableAnnotationControls').mockImplementation();

                docBase.pdfViewer = {
                    presentationModeState: 'fullscreen',
                    currentScaleValue: 'pagefit',
                };
                docBase.annotator = {
                    emit: jest.fn(),
                    toggleAnnotationMode: jest.fn(),
                };
                docBase.annotationControls = {
                    destroy: jest.fn(),
                };
                docBase.processAnnotationModeChange = jest.fn();
            });

            test('should update the scale value, and resize the page', () => {
                const resizeStub = jest.spyOn(docBase, 'resize').mockImplementation();

                docBase.handleFullscreenExit();
                expect(resizeStub).toBeCalled();
                expect(docBase.pdfViewer.currentScaleValue).toBe('auto');
            });

            test('should not change mode if enableAnnotationsDiscoverability is false', () => {
                docBase.handleFullscreenExit();

                expect(docBase.annotator.toggleAnnotationMode).not.toBeCalled();
            });

            test(`should show annotations and toggle annotations mode to REGION if enableAnnotationsDiscoverability is true`, () => {
                docBase.options.enableAnnotationsDiscoverability = true;

                docBase.handleFullscreenExit();

                expect(docBase.annotator.emit).toBeCalledWith(ANNOTATOR_EVENT.setVisibility, true);
                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.REGION);
                expect(docBase.enableAnnotationControls).toBeCalled();
            });
        });

        describe('getScrollHandler()', () => {
            let scrollHandler;

            beforeEach(() => {
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                docBase.scrollStarted = false;
                scrollHandler = docBase.getScrollHandler();
            });

            test('should emit the scrollstart event on a new scroll', () => {
                scrollHandler();
                expect(stubs.emit).toBeCalledWith('scrollstart', { scrollLeft: 0, scrollTop: 0 });
            });

            test('should not emit the scrollstart event on a continued scroll', () => {
                docBase.scrollStarted = true;
                scrollHandler();
                expect(stubs.emit).not.toBeCalledWith('scrollstart');
            });

            test('should emit a scrollend event after scroll timeout', () => {
                jest.useFakeTimers();

                scrollHandler();
                expect(stubs.emit).toBeCalledWith('scrollstart', { scrollLeft: 0, scrollTop: 0 });

                jest.advanceTimersByTime(SCROLL_END_TIMEOUT + 1);
                expect(stubs.emit).toBeCalledWith('scrollend', { scrollLeft: 0, scrollTop: 0 });
            });
        });

        describe('pinchToZoomStartHandler()', () => {
            let event;

            beforeEach(() => {
                event = {
                    stopPropagation: jest.fn(),
                    preventDefault: jest.fn(),
                    pageX: 0,
                    pageY: 0,
                    touches: [
                        {
                            pageX: 0,
                            pageY: 100,
                        },
                        {
                            pageX: 200,
                            pageY: 200,
                        },
                    ],
                };
                docBase.isPinching = false;
                docBase.pdfViewer = {
                    _getVisiblePages: jest.fn(),
                };
                jest.spyOn(util, 'getClosestPageToPinch').mockReturnValue(document.createElement('div'));
                jest.spyOn(util, 'getDistance').mockImplementation();
            });

            test('should do nothing if we are already pinching or if the event does not use two finger', () => {
                event.touches.length = 1;

                docBase.pinchToZoomStartHandler(event);
                expect(event.stopPropagation).not.toBeCalled();

                event.touches = [
                    {
                        pageX: 0,
                        pageY: 100,
                    },
                    {
                        pageX: 200,
                        pageY: 200,
                    },
                ];

                docBase.pinchToZoomStartHandler(event);
                expect(event.stopPropagation).toBeCalled();
            });

            test('should prevent default behavior and indicate that we are pinching', () => {
                docBase.pinchToZoomStartHandler(event);

                expect(docBase.isPinching).toBe(true);
                expect(event.stopPropagation).toBeCalled();
                expect(event.preventDefault).toBeCalled();
            });

            test('should get the closest page and setup the pinching clases', () => {
                docBase.docEl = document.createElement('div');
                const pdfViewer = document.createElement('div');
                docBase.docEl.appendChild(pdfViewer);
                docBase.pinchToZoomStartHandler(event);

                expect(docBase.pdfViewer._getVisiblePages).toBeCalled();
                expect(util.getClosestPageToPinch).toBeCalled();
            });

            test('should save the original distance for later scale calculation', () => {
                docBase.pinchToZoomStartHandler(event);
                expect(util.getDistance).toBeCalledWith(
                    event.touches[0].pageX,
                    event.touches[0].pageY,
                    event.touches[1].pageX,
                    event.touches[1].pageY,
                );
            });
        });

        describe('pinchToZoomChangeHandler()', () => {
            let eventWithScale;
            let eventWithoutScale;

            beforeEach(() => {
                docBase.originalDistance = 1;
                docBase.pinchPage = document.createElement('div');
                docBase.isPinching = true;
                eventWithScale = {
                    scale: 1.5,
                };

                eventWithoutScale = {
                    touches: [
                        {
                            pageX: 100,
                            pageY: 100,
                        },
                        {
                            pageX: 300,
                            pageY: 300,
                        },
                    ],
                };

                docBase.pdfViewer = {
                    currentScale: 1,
                };

                jest.spyOn(util, 'getDistance').mockImplementation();
            });

            test('should do nothing if we are not pinching', () => {
                docBase.isPinching = false;

                docBase.pinchToZoomChangeHandler(eventWithoutScale);
                expect(util.getDistance).not.toBeCalled();

                docBase.isPinching = true;

                docBase.pinchToZoomChangeHandler(eventWithoutScale);
                expect(util.getDistance).toBeCalled();
            });

            describe('ignored chages', () => {
                test('should do nothing if the scale is 1', () => {
                    eventWithScale.scale = 1;
                    docBase.pinchToZoomChangeHandler(eventWithScale);

                    expect(docBase.pinchPage.style.transform).toBeFalsy();
                });

                test('should do nothing if the scale change is less than 0.01', () => {
                    docBase.pinchScale = 1.5;
                    eventWithScale.scale = 1.501;
                    docBase.pinchToZoomChangeHandler(eventWithScale);

                    expect(docBase.pinchPage.style.transform).toBeFalsy();
                });

                test('should do nothing if the scale change bigger than 3', () => {
                    docBase.pinchScale = 1;
                    eventWithScale.scale = 3.5;
                    docBase.pinchToZoomChangeHandler(eventWithScale);

                    expect(docBase.pinchPage.style.transform).toBeFalsy();
                });

                test('should do nothing if the scale change bigger than .25', () => {
                    docBase.pinchScale = 1;
                    eventWithScale.scale = 0.1;
                    docBase.pinchToZoomChangeHandler(eventWithScale);

                    expect(docBase.pinchPage.style.transform).toBeFalsy();
                });

                test('should do nothing if the proposed scale is greater than the MAX_SCALE', () => {
                    docBase.pdfViewer = {
                        currentScale: 7,
                    };

                    eventWithScale.scale = 2;
                    docBase.pinchToZoomChangeHandler(eventWithScale);

                    expect(docBase.pinchPage.style.transform).toBeFalsy();
                });

                test('should do nothing if the proposed scale is less than the MIN_SCALE', () => {
                    docBase.pdfViewer = {
                        currentScale: 0.12,
                    };

                    eventWithScale.scale = 0.25;
                    docBase.pinchToZoomChangeHandler(eventWithScale);

                    expect(docBase.pinchPage.style.transform).toBeFalsy();
                });
            });

            test('should transform the pinched page based on the new scale value', () => {
                docBase.pinchToZoomChangeHandler(eventWithScale);
                expect(docBase.pinchPage.style.transform).toBe('scale(1.5)');
                expect(docBase.pinchPage.classList.contains('pinch-page')).toBe(true);
            });
        });

        describe('pinchToZoomEndHandler()', () => {
            beforeEach(() => {
                docBase.pdfViewer = {
                    currentScaleValue: 1,
                    currentScale: 1,
                    update: jest.fn(),
                };

                docBase.pinchScale = 1.5;

                docBase.docEl.scroll = jest.fn();

                docBase.isPinching = true;
                docBase.pinchPage = document.createElement('div');
            });

            test('should do nothing if we are not pinching', () => {
                docBase.isPinching = false;
                docBase.pinchToZoomEndHandler();
                expect(docBase.pdfViewer.currentScaleValue).toBe(1);
            });

            test('should do nothing if no pinched page exists', () => {
                docBase.pinchPage = null;
                docBase.pinchToZoomEndHandler();
                expect(docBase.pdfViewer.currentScaleValue).toBe(1);
            });

            test('should perform a pdf.js zoom', () => {
                docBase.pinchToZoomEndHandler();
                expect(docBase.pdfViewer.currentScaleValue).toBe(1.5);
            });

            test('should scroll to offset the zoom', () => {
                docBase.pinchToZoomEndHandler();
                expect(docBase.docEl.scroll).toBeCalled();
            });

            test('should reset pinching state variables', () => {
                docBase.pinchToZoomEndHandler();

                expect(docBase.isPinching).toBe(false);
                expect(docBase.originalDistance).toBe(0);
                expect(docBase.pinchScale).toBe(1);
                expect(docBase.pinchPage).toBeNull();
            });
        });

        describe('trackpadPinchToZoomHandler()', () => {
            let event;
            let pageEl;

            beforeEach(() => {
                docBase.pdfViewer = {
                    currentScaleValue: 1,
                    currentScale: 1,
                    update: jest.fn(),
                };

                docBase.updateScale = jest.fn();

                docBase.docEl.getBoundingClientRect = jest.fn().mockReturnValue({
                    left: 0,
                    top: 0,
                });
                Object.defineProperty(docBase.docEl, 'scrollLeft', { value: 0, writable: true });
                Object.defineProperty(docBase.docEl, 'scrollTop', { value: 0, writable: true });

                // Create a mock page element
                pageEl = document.createElement('div');
                pageEl.classList.add('page');
                pageEl.getBoundingClientRect = jest.fn().mockReturnValue({
                    left: 100,
                    top: 50,
                    width: 600,
                    height: 800,
                });

                document.elementFromPoint = jest.fn().mockReturnValue(pageEl);

                event = {
                    ctrlKey: true,
                    deltaY: -10,
                    clientX: 400,
                    clientY: 300,
                    preventDefault: jest.fn(),
                };
            });

            afterEach(() => {
                delete document.elementFromPoint;
            });

            test('should do nothing if ctrlKey is false', () => {
                event.ctrlKey = false;
                docBase.trackpadPinchToZoomHandler(event);

                expect(event.preventDefault).not.toBeCalled();
                expect(docBase.updateScale).not.toBeCalled();
            });

            test('should call preventDefault when ctrlKey is true', () => {
                docBase.trackpadPinchToZoomHandler(event);

                expect(event.preventDefault).toBeCalled();
            });

            test('should zoom in with cursor anchoring when above initial scale', () => {
                docBase.pdfViewer.currentScale = 1;

                event.deltaY = -10; // trackpad pinch in

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).toBeCalledWith(1.1);
            });

            test('should zoom out with cursor anchoring', () => {
                docBase.pdfViewer.currentScale = 0.5;

                event.deltaY = 10; // trackpad pinch out

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).toBeCalledWith(0.4);
                expect(document.elementFromPoint).toBeCalledWith(event.clientX, event.clientY);
            });

            test('should step a mouse-wheel notch by 10%', () => {
                docBase.pdfViewer.currentScale = 1;
                event.deltaY = -100;

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).toBeCalledWith(1.1);
            });

            test('should step a line-mode mouse wheel by 10%', () => {
                docBase.pdfViewer.currentScale = 1;
                event.deltaY = 3;
                event.deltaMode = 1;

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).toBeCalledWith(0.9);
            });

            test('should not exceed MAX_SCALE', () => {
                docBase.pdfViewer.currentScale = 5.0;
                event.deltaY = -10; // zoom in

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).not.toBeCalled();
            });

            test('should not go below MIN_SCALE', () => {
                docBase.pdfViewer.currentScale = 0.1;
                event.deltaY = 10; // zoom out

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).not.toBeCalled();
            });

            test('should use page-relative anchoring when a page element is found', () => {
                docBase.pdfViewer.currentScale = 1.5;

                event.deltaY = -10; // zoom in

                docBase.trackpadPinchToZoomHandler(event);

                expect(document.elementFromPoint).toBeCalledWith(event.clientX, event.clientY);
                expect(docBase.updateScale).toBeCalled();
            });

            test('should fall back to content-based anchoring when no page element is found', () => {
                document.elementFromPoint.mockReturnValue(null);
                docBase.pdfViewer.currentScale = 1.5;

                event.deltaY = -10; // zoom in

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.updateScale).toBeCalled();
            });

            test('should call resin.recordAction on pinch start with zoomIn target', () => {
                docBase.options.resin = { recordAction: jest.fn() };
                docBase.options.file = { id: '0', extension: 'pdf' };
                docBase.isTrackpadPinching = false;

                event.deltaY = -10; // zoom in
                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.options.resin.recordAction).toBeCalledWith({
                    action: 'programmatic',
                    component: 'toolbar',
                    target: 'zoomIn',
                    fileId: '0',
                    fileExtension: 'pdf',
                });
            });

            test('should call resin.recordAction on pinch start with zoomOut target', () => {
                docBase.options.resin = { recordAction: jest.fn() };
                docBase.options.file = { id: '0', extension: 'pdf' };
                docBase.isTrackpadPinching = false;
                docBase.pdfViewer.currentScale = 2;

                event.deltaY = 10; // zoom out
                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.options.resin.recordAction).toBeCalledWith({
                    action: 'programmatic',
                    component: 'toolbar',
                    target: 'zoomOut',
                    fileId: '0',
                    fileExtension: 'pdf',
                });
            });

            test('should not call resin.recordAction if already pinching', () => {
                docBase.options.resin = { recordAction: jest.fn() };
                docBase.isTrackpadPinching = true;

                docBase.trackpadPinchToZoomHandler(event);

                expect(docBase.options.resin.recordAction).not.toBeCalled();
            });
        });

        describe('getStartPage()', () => {
            test('should return the start page as a number', () => {
                const startAt = {
                    value: 3,
                    unit: PAGES_UNIT_NAME,
                };

                expect(docBase.getStartPage(startAt)).toBe(3);
            });

            test('should return the floored number if a floating point number is passed', () => {
                const startAt = {
                    value: 4.1,
                    unit: PAGES_UNIT_NAME,
                };

                expect(docBase.getStartPage(startAt)).toBe(4);
            });

            test('should return undefined if a value < 1 is passed', () => {
                let startAt = {
                    value: 0,
                    unit: PAGES_UNIT_NAME,
                };

                expect(docBase.getStartPage(startAt)).toBeUndefined();

                startAt = {
                    value: -100,
                    unit: PAGES_UNIT_NAME,
                };

                expect(docBase.getStartPage(startAt)).toBeUndefined();
            });

            test('should return undefined if an invalid unit is passed', () => {
                jest.spyOn(console, 'error').mockImplementation();

                const startAt = {
                    value: 3,
                    unit: 'foo',
                };

                expect(docBase.getStartPage(startAt)).toBeUndefined();
            });

            test('should return undefined if an invalid value is passed', () => {
                const startAt = {
                    value: 'foo',
                    unit: PAGES_UNIT_NAME,
                };

                expect(docBase.getStartPage(startAt)).toBeUndefined();
            });

            test('should return undefined if no unit and value is passed', () => {
                const startAt = {};
                expect(docBase.getStartPage(startAt)).toBeUndefined();
            });
        });

        describe('toggleThumbnails()', () => {
            let thumbnailsSidebar;

            beforeEach(() => {
                jest.useFakeTimers();
                jest.spyOn(docBase, 'resize').mockImplementation();
                jest.spyOn(docBase, 'emitMetric').mockImplementation();
                jest.spyOn(docBase, 'emit').mockImplementation();
                jest.spyOn(docBase, 'renderUI').mockImplementation();

                stubs.toggleSidebar = jest.fn();
                stubs.isSidebarOpen = jest.fn();

                thumbnailsSidebar = {
                    toggle: stubs.toggleSidebar,
                    isOpen: false,
                    destroy: () => {},
                };
            });

            afterEach(() => {
                jest.clearAllTimers();
            });

            test('should do nothing if thumbnails sidebar does not exist', () => {
                docBase.thumbnailsSidebar = undefined;

                docBase.toggleThumbnails();
                jest.advanceTimersByTime(300);

                expect(docBase.resize).not.toBeCalled();
                expect(docBase.renderUI).not.toBeCalled();
            });

            test('should not re-render the controls if the controls bar flag is off', () => {
                docBase.thumbnailsSidebar = thumbnailsSidebar;
                docBase.pdfViewer = { pagesCount: 10 };

                docBase.toggleThumbnails();

                expect(stubs.toggleSidebar).toBeCalled();
                expect(docBase.renderUI).not.toBeCalled();
            });

            test('should re-render the controls with the new open state right away if the controls bar flag is on', () => {
                docBase.options.features = { blueprintMigrationControlsBar: { enabled: true } };
                docBase.thumbnailsSidebar = thumbnailsSidebar;
                docBase.pdfViewer = { pagesCount: 10 };
                stubs.toggleSidebar.mockImplementation(() => {
                    thumbnailsSidebar.isOpen = true;
                });
                let isOpenWhenRendered;
                docBase.renderUI.mockImplementation(() => {
                    isOpenWhenRendered = thumbnailsSidebar.isOpen;
                });

                docBase.toggleThumbnails();

                expect(docBase.renderUI).toBeCalledTimes(1);
                expect(isOpenWhenRendered).toBe(true);
                expect(docBase.resize).not.toBeCalled();
            });

            test('should toggle open and resize the viewer', () => {
                docBase.thumbnailsSidebar = thumbnailsSidebar;
                docBase.pdfViewer = { pagesCount: 10 };
                thumbnailsSidebar.isOpen = true;

                docBase.toggleThumbnails();
                jest.advanceTimersByTime(301);

                expect(stubs.classListAdd).toBeCalledWith(CLASS_BOX_PREVIEW_THUMBNAILS_OPEN);
                expect(stubs.toggleSidebar).toBeCalled();
                expect(docBase.resize).toBeCalled();
                expect(docBase.emitMetric).toBeCalledWith({ name: USER_DOCUMENT_THUMBNAIL_EVENTS.OPEN, data: 10 });
                expect(docBase.emit).toBeCalledWith('thumbnailsOpen');
            });

            test('should toggle close and resize the viewer', () => {
                docBase.thumbnailsSidebar = thumbnailsSidebar;
                docBase.pdfViewer = { pagesCount: 10 };

                docBase.toggleThumbnails();
                jest.advanceTimersByTime(301);

                expect(stubs.classListRemove).toBeCalledWith(CLASS_BOX_PREVIEW_THUMBNAILS_OPEN);
                expect(stubs.toggleSidebar).toBeCalled();
                expect(docBase.resize).toBeCalled();
                expect(docBase.emitMetric).toBeCalledWith({ name: USER_DOCUMENT_THUMBNAIL_EVENTS.CLOSE, data: 10 });
                expect(docBase.emit).toBeCalledWith('thumbnailsClose');
            });

            test.each([true, false])('should cache the sidebar open state (%s) after toggling', isOpen => {
                jest.spyOn(docBase, 'cacheThumbnailsToggledState').mockImplementation();
                docBase.thumbnailsSidebar = thumbnailsSidebar;
                docBase.pdfViewer = { pagesCount: 10 };
                stubs.toggleSidebar.mockImplementation(() => {
                    thumbnailsSidebar.isOpen = isOpen;
                });

                docBase.toggleThumbnails();

                expect(docBase.cacheThumbnailsToggledState).toBeCalledWith(isOpen);
            });
        });

        describe('emitMetric()', () => {
            beforeEach(() => {
                jest.spyOn(BaseViewer.prototype, 'emitMetric').mockImplementation();
            });

            test('should forward object { name, data } to super.emitMetric(name, data)', () => {
                docBase.emitMetric({ name: 'test_event', data: 42 });
                expect(BaseViewer.prototype.emitMetric).toHaveBeenCalledWith('test_event', 42);
            });

            test('should forward string args (event, data) to super.emitMetric(event, data)', () => {
                docBase.emitMetric('test_event', 42);
                expect(BaseViewer.prototype.emitMetric).toHaveBeenCalledWith('test_event', 42);
            });
        });

        describe('getMetricsWhitelist()', () => {
            test('should return the thumbnail sidebar events', () => {
                const expWhitelist = [
                    USER_DOCUMENT_THUMBNAIL_EVENTS.CLOSE,
                    USER_DOCUMENT_THUMBNAIL_EVENTS.NAVIGATE,
                    USER_DOCUMENT_THUMBNAIL_EVENTS.OPEN,
                ];

                expect(docBase.getMetricsWhitelist()).toEqual(expWhitelist);
            });
        });

        describe('handleAnnotatorEvents()', () => {
            beforeEach(() => {
                jest.spyOn(docBase.rootEl, 'removeChild').mockImplementation();

                stubs.classListAdd = jest.fn();
                stubs.classListRemove = jest.fn();
                stubs.handleAnnotatorEvents = jest
                    .spyOn(BaseViewer.prototype, 'handleAnnotatorEvents')
                    .mockImplementation();

                docBase.thumbnailsSidebarEl = {
                    classList: {
                        add: stubs.classListAdd,
                        remove: stubs.classListRemove,
                    },
                };
            });

            test('should do nothing if thumbnails sidebar element does not exist', () => {
                docBase.thumbnailsSidebarEl = null;
                docBase.handleAnnotatorEvents();

                expect(stubs.classListAdd).not.toBeCalled();
                expect(stubs.classListRemove).not.toBeCalled();
            });

            test('should add a class if annotator mode enter', () => {
                docBase.handleAnnotatorEvents({ event: 'annotationmodeenter' });

                expect(stubs.classListAdd).toBeCalled();
                expect(stubs.classListRemove).not.toBeCalled();
            });

            test('should remove a class if annotator mode exit', () => {
                docBase.handleAnnotatorEvents({ event: 'annotationmodeexit' });

                expect(stubs.classListAdd).not.toBeCalled();
                expect(stubs.classListRemove).toBeCalled();
            });

            test('should do nothing if another annotator mode event', () => {
                docBase.handleAnnotatorEvents({ event: 'annotationeventfoo' });

                expect(stubs.classListAdd).not.toBeCalled();
                expect(stubs.classListRemove).not.toBeCalled();
            });
        });

        describe('getCachedThumbnailsToggleState()', () => {
            beforeEach(() => {
                stubs.get = jest.spyOn(docBase.cache, 'get').mockImplementation();
            });

            test('should return undefined if there is no existing cache entry', () => {
                stubs.get.mockReturnValue(undefined);

                expect(docBase.getCachedThumbnailsToggledState()).toBeUndefined();
            });

            test('should return undefined if there is no existing cache entry for the file', () => {
                stubs.get.mockReturnValue({ 123: true });

                expect(docBase.getCachedThumbnailsToggledState()).toBeUndefined();
            });

            test('should return the cached value if there is an existing cache entry for the file', () => {
                stubs.get.mockReturnValue({ 0: true });

                expect(docBase.getCachedThumbnailsToggledState()).toBe(true);
            });
        });

        describe('cacheThumbnailsToggleState()', () => {
            const THUMBNAILS_SIDEBAR_TOGGLED_MAP_KEY = 'doc-thumbnails-toggled-map';

            beforeEach(() => {
                stubs.set = jest.spyOn(docBase.cache, 'set').mockImplementation();
                stubs.get = jest.spyOn(docBase.cache, 'get').mockImplementation();
            });

            test('should set toggled state to new object', () => {
                stubs.get.mockReturnValue(undefined);

                docBase.cacheThumbnailsToggledState(true);

                expect(stubs.set).toBeCalledWith(THUMBNAILS_SIDEBAR_TOGGLED_MAP_KEY, { 0: true }, true);
            });

            test('should set toggled state to existing object', () => {
                stubs.get.mockReturnValue({ 123: false });

                docBase.cacheThumbnailsToggledState(true);

                expect(stubs.set).toBeCalledWith(THUMBNAILS_SIDEBAR_TOGGLED_MAP_KEY, { 0: true, 123: false }, true);
            });

            test('should update toggled state to existing object', () => {
                stubs.get.mockReturnValue({ 0: false });

                docBase.cacheThumbnailsToggledState(true);

                expect(stubs.set).toBeCalledWith(THUMBNAILS_SIDEBAR_TOGGLED_MAP_KEY, { 0: true }, true);
            });
        });

        describe('shouldThumbnailsBeToggled()', () => {
            let mockPdfViewer;

            beforeEach(() => {
                stubs.getCachedThumbnailsToggledState = jest
                    .spyOn(docBase, 'getCachedThumbnailsToggledState')
                    .mockImplementation();
                mockPdfViewer = {
                    pdfDocument: { numPages: 5 },
                };
                docBase.pdfViewer = mockPdfViewer;
            });

            test('should return true if cached value is true', () => {
                stubs.getCachedThumbnailsToggledState.mockReturnValue(true);
                expect(docBase.shouldThumbnailsBeToggled()).toBe(true);
            });

            test('should return false if cached value is false', () => {
                stubs.getCachedThumbnailsToggledState.mockReturnValue(false);
                expect(docBase.shouldThumbnailsBeToggled()).toBe(false);
            });

            test('should return true if cached value is anything other than false', () => {
                stubs.getCachedThumbnailsToggledState.mockReturnValue(undefined);
                expect(docBase.shouldThumbnailsBeToggled()).toBe(true);

                stubs.getCachedThumbnailsToggledState.mockReturnValue(null);
                expect(docBase.shouldThumbnailsBeToggled()).toBe(true);

                stubs.getCachedThumbnailsToggledState.mockReturnValue('123');
                expect(docBase.shouldThumbnailsBeToggled()).toBe(true);
            });

            test('should return false if document only has 1 page, even if cached state is true', () => {
                stubs.getCachedThumbnailsToggledState.mockReturnValue(true);
                mockPdfViewer = {
                    pdfDocument: { numPages: 1 },
                };
                docBase.pdfViewer = mockPdfViewer;

                expect(docBase.shouldThumbnailsBeToggled()).toBe(false);
            });

            test('should return false if pdfDocument is not found', () => {
                stubs.getCachedThumbnailsToggledState.mockReturnValue(true);
                mockPdfViewer = {
                    pdfDocument: {},
                };
                docBase.pdfViewer = mockPdfViewer;

                expect(docBase.shouldThumbnailsBeToggled()).toBe(false);
            });

            test('should return true if preloader num pages is greater than 1 and the document is not available yet', () => {
                docBase.preloader = {
                    numPages: 2,
                };
                docBase.pdfViewer = {};
                const result = docBase.shouldThumbnailsBeToggled();
                expect(result).toBe(true);
            });

            test('should return false if preloader num pages is 1 and the document is not available yet', () => {
                docBase.preloader = {
                    numPages: 1,
                };
                docBase.pdfViewer = {};
                const result = docBase.shouldThumbnailsBeToggled();
                expect(result).toBe(false);
            });
        });

        describe('initAnnotations()', () => {
            beforeEach(() => {
                docBase.options = {
                    container: document,
                    file: {
                        file_version: {
                            id: 123,
                        },
                    },
                    location: {
                        locale: 'en-US',
                    },
                };
                docBase.scale = 1.5;
                docBase.annotator = {
                    init: jest.fn(),
                    addListener: jest.fn(),
                };
                docBase.annotatorConf = {
                    CONSTRUCTOR: jest.fn(() => docBase.annotator),
                };
                docBase.annotationControls = {
                    destroy: jest.fn(),
                    resetControls: jest.fn(),
                };

                jest.spyOn(docBase, 'areNewAnnotationsEnabled').mockReturnValue(true);
            });

            test('should initialize the annotator', () => {
                jest.spyOn(docBase, 'emit');
                docBase.addListener = jest.fn();
                docBase.initAnnotations();

                expect(docBase.annotator.init).toBeCalledWith(1.5);
                expect(docBase.addListener).toBeCalledWith('toggleannotationmode', expect.any(Function));
                expect(docBase.addListener).toBeCalledWith('scale', expect.any(Function));
                expect(docBase.addListener).toBeCalledWith('scrolltoannotation', docBase.handleScrollToAnnotation);
                expect(docBase.annotator.addListener).toBeCalledWith('annotatorevent', expect.any(Function));
                expect(docBase.annotator.addListener).toBeCalledWith(
                    'annotations_create',
                    docBase.handleAnnotationCreateEvent,
                );
                expect(docBase.annotator.addListener).toBeCalledWith(
                    'annotations_initialized',
                    docBase.handleAnnotationsInitialized,
                );
                expect(docBase.annotator.addListener).toBeCalledWith(
                    'creator_staged_change',
                    docBase.handleAnnotationCreatorChangeEvent,
                );
                expect(docBase.annotator.addListener).toBeCalledWith(
                    'creator_status_change',
                    docBase.handleAnnotationCreatorChangeEvent,
                );
                expect(docBase.annotator.addListener).toBeCalledWith(
                    'annotations_mode_change',
                    docBase.handleAnnotationModeChangeEvent,
                );
                expect(docBase.emit).toBeCalledWith('annotator', docBase.annotator);
            });

            test('should re-check a held ocr_pdf whenever the annotator store changes', () => {
                const unsubscribe = jest.fn();
                docBase.annotator.store = { subscribe: jest.fn().mockReturnValue(unsubscribe) };

                docBase.initAnnotations();

                expect(docBase.annotator.store.subscribe).toBeCalledWith(docBase.scheduleAttachPendingOcrSwap);
                expect(docBase.unsubscribeAnnotatorStore).toBe(unsubscribe);
            });

            test('should subscribe to the annotator store even without the annotation controls', () => {
                docBase.areNewAnnotationsEnabled.mockReturnValue(false);
                docBase.annotator.store = { subscribe: jest.fn().mockReturnValue(jest.fn()) };

                docBase.initAnnotations();

                expect(docBase.annotator.store.subscribe).toBeCalledWith(docBase.scheduleAttachPendingOcrSwap);
                expect(docBase.annotator.addListener).not.toBeCalledWith(
                    'creator_status_change',
                    docBase.handleAnnotationCreatorChangeEvent,
                );
            });

            test('should not subscribe when the annotator has no store', () => {
                docBase.initAnnotations();

                expect(docBase.unsubscribeAnnotatorStore).toBeUndefined();
            });
        });

        describe('handleAnnotationCreateEvent()', () => {
            beforeEach(() => {
                docBase.annotator = {
                    emit: jest.fn(),
                };
                docBase.annotationControls = {
                    destroy: jest.fn(),
                    setMode: jest.fn(),
                };
                docBase.processAnnotationModeChange = jest.fn();
            });

            const createEvent = status => ({
                annotation: { id: '123' },
                meta: {
                    status,
                },
            });

            ['error', 'pending'].forEach(status => {
                test(`should not do anything if status is ${status}`, () => {
                    const event = createEvent(status);
                    docBase.handleAnnotationCreateEvent(event);

                    expect(docBase.annotator.emit).not.toBeCalled();
                });
            });

            test('should reset controls if status is success', () => {
                const event = createEvent('success');
                docBase.handleAnnotationCreateEvent(event);

                expect(docBase.annotator.emit).toBeCalledWith('annotations_active_set', '123');
                expect(docBase.processAnnotationModeChange).toBeCalledWith(AnnotationMode.NONE);
            });
        });

        describe('handleAnnotationCreatorChangeEvent()', () => {
            test('should set mode', () => {
                docBase.annotationControls = {
                    destroy: jest.fn(),
                    setMode: jest.fn(),
                };

                docBase.processAnnotationModeChange = jest.fn();
                docBase.handleAnnotationCreatorChangeEvent({
                    status: AnnotationInput.CREATE,
                    type: AnnotationMode.HIGHLIGHT,
                });

                expect(docBase.processAnnotationModeChange).toBeCalledWith(AnnotationMode.HIGHLIGHT);
            });

            ['create', 'update', 'started', 'staged'].forEach(status => {
                test(`should mark an annotation draft as open on ${status}`, () => {
                    docBase.processAnnotationModeChange = jest.fn();

                    docBase.handleAnnotationCreatorChangeEvent({ status, type: AnnotationMode.REGION });

                    expect(docBase.isAnnotationPopupOpen()).toBe(true);
                });
            });

            ['cancel', 'init'].forEach(status => {
                test(`should mark the annotation draft as closed on ${status}`, () => {
                    docBase.processAnnotationModeChange = jest.fn();
                    docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: AnnotationMode.REGION });

                    docBase.handleAnnotationCreatorChangeEvent({ status, type: AnnotationMode.REGION });

                    expect(docBase.isAnnotationPopupOpen()).toBe(false);
                });
            });

            test('should not mark a draft as open while drawing strokes before the comment box opens', () => {
                docBase.processAnnotationModeChange = jest.fn();

                docBase.handleAnnotationCreatorChangeEvent({ status: 'started', type: AnnotationMode.DRAWING });

                expect(docBase.isAnnotationPopupOpen()).toBe(false);
            });

            test('should mark the draft as closed when a staged drawing goes back to drawing strokes', () => {
                docBase.processAnnotationModeChange = jest.fn();
                docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: AnnotationMode.DRAWING });

                docBase.handleAnnotationCreatorChangeEvent({ status: 'started', type: AnnotationMode.DRAWING });

                expect(docBase.isAnnotationPopupOpen()).toBe(false);
            });

            test('should keep the annotation draft open on an unrelated status', () => {
                docBase.processAnnotationModeChange = jest.fn();
                docBase.handleAnnotationCreatorChangeEvent({ status: 'staged', type: AnnotationMode.REGION });

                docBase.handleAnnotationCreatorChangeEvent({ status: 'rejected', type: AnnotationMode.REGION });

                expect(docBase.isAnnotationPopupOpen()).toBe(true);
            });
        });

        describe('handleAnnotationControlsEscape()', () => {
            test('should return early if viewer is destroyed', () => {
                docBase.annotator = {
                    toggleAnnotationMode: jest.fn(),
                };
                jest.spyOn(docBase, 'canHandleAnnotationControls').mockReturnValue(false);

                docBase.handleAnnotationControlsEscape();

                expect(docBase.annotator.toggleAnnotationMode).not.toBeCalled();
            });

            test('should return early if annotator is not set', () => {
                docBase.annotator = null;
                jest.spyOn(docBase, 'isDestroyed').mockReturnValue(false);
                jest.spyOn(docBase, 'processAnnotationModeChange');

                docBase.handleAnnotationControlsEscape();

                expect(docBase.processAnnotationModeChange).not.toBeCalled();
            });

            test('should reset annotationControlsFSM state and call toggleAnnotationMode with AnnotationMode.REGION if enableAnnotationsDiscoverability is true', () => {
                docBase.annotator = {
                    toggleAnnotationMode: jest.fn(),
                };
                docBase.options.enableAnnotationsDiscoverability = true;
                docBase.processAnnotationModeChange = jest.fn();

                docBase.handleAnnotationControlsEscape();

                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.REGION);
                expect(docBase.processAnnotationModeChange).toBeCalledWith(AnnotationMode.NONE);
                expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('true');
            });

            test('should set annotations mode to none', () => {
                docBase.annotator = {
                    toggleAnnotationMode: jest.fn(),
                };
                docBase.options.enableAnnotationsDiscoverability = false;
                docBase.processAnnotationModeChange = jest.fn();
                docBase.containerEl.setAttribute('data-resin-discoverability', false);

                docBase.handleAnnotationControlsEscape();

                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.NONE);
                expect(docBase.processAnnotationModeChange).not.toBeCalled();
                expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('false');
            });
        });

        describe('handleAnnotationColorChange', () => {
            beforeEach(() => {
                docBase.annotationModule = {
                    setColor: jest.fn(),
                };
                docBase.annotator = {
                    emit: jest.fn(),
                };
                docBase.renderUI = jest.fn();
            });

            test('should call setColor and renderUI, and emit color', () => {
                const color = '#fff';
                docBase.handleAnnotationColorChange(color);

                expect(docBase.annotationModule.setColor).toBeCalledWith(color);
                expect(docBase.annotator.emit).toBeCalledWith(ANNOTATOR_EVENT.setColor, color);
                expect(docBase.renderUI).toHaveBeenCalled();
            });
        });

        describe('handleAnnotationControlsClick', () => {
            beforeEach(() => {
                docBase.annotator = {
                    toggleAnnotationMode: jest.fn(),
                };
                docBase.processAnnotationModeChange = jest.fn();
                docBase.applyCursorFtux = jest.fn();
                docBase.cache = {
                    get: jest.fn(),
                    set: jest.fn(),
                };
            });

            test('should call toggleAnnotationMode and processAnnotationModeChange', () => {
                docBase.handleAnnotationControlsClick({ mode: AnnotationMode.REGION });

                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.REGION);
                expect(docBase.processAnnotationModeChange).toBeCalledWith(AnnotationMode.REGION);
            });

            test('should call toggleAnnotationMode with appropriate mode if discoverability is enabled', () => {
                docBase.options.enableAnnotationsDiscoverability = false;
                docBase.handleAnnotationControlsClick({ mode: AnnotationMode.NONE });
                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.NONE);
                expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('false');

                docBase.options.enableAnnotationsDiscoverability = true;
                docBase.handleAnnotationControlsClick({ mode: AnnotationMode.NONE });
                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.REGION);
                expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('true');
            });
        });

        describe('handleGalleryZoomGesture()', () => {
            test('should record a resin action distinct from document zoom', () => {
                docBase.options.resin = { recordAction: jest.fn() };
                docBase.options.file = { id: '0', extension: 'pdf' };

                docBase.handleGalleryZoomGesture('zoomIn');

                expect(docBase.options.resin.recordAction).toBeCalledWith({
                    action: 'programmatic',
                    component: 'galleryView',
                    target: 'zoomIn',
                    fileId: '0',
                    fileExtension: 'pdf',
                });
            });
        });

        describe('handleGalleryEnter()', () => {
            beforeEach(() => {
                docBase.findBar = { close: jest.fn(), destroy: jest.fn() };
                docBase.annotator = { toggleAnnotationMode: jest.fn() };
                docBase.processAnnotationModeChange = jest.fn();
                docBase.annotationControlsFSM = {
                    transition: jest.fn().mockReturnValue(AnnotationMode.NONE),
                };
            });

            test('should close find bar and reset annotation mode', () => {
                docBase.handleGalleryEnter();

                expect(docBase.findBar.close).toBeCalled();
                expect(docBase.annotationControlsFSM.transition).toBeCalledWith(AnnotationInput.RESET);
                expect(docBase.processAnnotationModeChange).toBeCalledWith(AnnotationMode.NONE);
                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.NONE);
            });

            test('should emit galleryOpen', () => {
                const emitSpy = jest.spyOn(docBase, 'emit');

                docBase.handleGalleryEnter();

                expect(emitSpy).toBeCalledWith(VIEWER_EVENT.galleryOpen);
            });

            test('should not throw if findBar is not initialized', () => {
                docBase.findBar = undefined;
                expect(() => docBase.handleGalleryEnter()).not.toThrow();
            });

            test('should not throw if annotator is not initialized', () => {
                docBase.annotator = undefined;
                expect(() => docBase.handleGalleryEnter()).not.toThrow();
            });

            test('should emit the open metric with the page count', () => {
                jest.spyOn(docBase, 'emitMetric').mockImplementation();
                docBase.pdfViewer = { pagesCount: 42 };

                docBase.handleGalleryEnter();

                expect(docBase.emitMetric).toBeCalledWith({
                    name: USER_DOCUMENT_GALLERY_EVENTS.OPEN,
                    data: 42,
                });
            });

            test('should emit the open metric even when pdfViewer is not initialized', () => {
                jest.spyOn(docBase, 'emitMetric').mockImplementation();
                docBase.pdfViewer = undefined;

                docBase.handleGalleryEnter();

                expect(docBase.emitMetric).toBeCalledWith({
                    name: USER_DOCUMENT_GALLERY_EVENTS.OPEN,
                    data: 0,
                });
            });
        });

        describe('handleGalleryClose()', () => {
            beforeEach(() => {
                jest.spyOn(docBase, 'emitMetric').mockImplementation();
            });

            test('should emit the navigate metric with the page landed on', () => {
                docBase.handleGalleryClose(9);

                expect(docBase.emitMetric).toBeCalledWith({
                    name: USER_DOCUMENT_GALLERY_EVENTS.NAVIGATE,
                    data: 9,
                });
            });

            test('should emit the dismiss metric with the page count when no page was landed on', () => {
                docBase.pdfViewer = { pagesCount: 42 };

                docBase.handleGalleryClose(null);

                expect(docBase.emitMetric).toBeCalledWith({
                    name: USER_DOCUMENT_GALLERY_EVENTS.DISMISS,
                    data: 42,
                });
            });

            test('should emit the dismiss metric even when pdfViewer is not initialized', () => {
                docBase.pdfViewer = undefined;

                docBase.handleGalleryClose(null);

                expect(docBase.emitMetric).toBeCalledWith({
                    name: USER_DOCUMENT_GALLERY_EVENTS.DISMISS,
                    data: 0,
                });
            });

            test('should treat landing on the first page as a navigation rather than a dismissal', () => {
                docBase.handleGalleryClose(1);

                expect(docBase.emitMetric).toBeCalledWith({
                    name: USER_DOCUMENT_GALLERY_EVENTS.NAVIGATE,
                    data: 1,
                });
            });
        });

        describe('handleGalleryExit()', () => {
            beforeEach(() => {
                docBase.annotator = { toggleAnnotationMode: jest.fn() };
            });

            test('should restore REGION mode when new annotations are enabled', () => {
                jest.spyOn(docBase, 'areNewAnnotationsEnabled').mockReturnValue(true);

                docBase.handleGalleryExit();

                expect(docBase.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.REGION);
            });

            test('should not restore REGION mode when new annotations are disabled', () => {
                jest.spyOn(docBase, 'areNewAnnotationsEnabled').mockReturnValue(false);

                docBase.handleGalleryExit();

                expect(docBase.annotator.toggleAnnotationMode).not.toBeCalled();
            });

            test('should emit galleryClose', () => {
                jest.spyOn(docBase, 'areNewAnnotationsEnabled').mockReturnValue(false);
                const emitSpy = jest.spyOn(docBase, 'emit');

                docBase.handleGalleryExit();

                expect(emitSpy).toBeCalledWith(VIEWER_EVENT.galleryClose);
            });

            test('should not throw if annotator is not initialized', () => {
                docBase.annotator = undefined;
                expect(() => docBase.handleGalleryExit()).not.toThrow();
            });
        });

        describe('closeGallery()', () => {
            test('should delegate to galleryController.handleEscape and return its result', () => {
                docBase.galleryController = {
                    handleEscape: jest.fn().mockReturnValue(true),
                    destroy: jest.fn(),
                };

                expect(docBase.closeGallery()).toBe(true);
                expect(docBase.galleryController.handleEscape).toBeCalledTimes(1);
            });
        });

        describe('handleFullscreenExit()', () => {
            beforeEach(() => {
                docBase.pdfViewer = { currentScaleValue: 'page-fit' };
                jest.spyOn(docBase, 'resize').mockImplementation();
            });

            test('should restore focus to the fullscreen toggle, mirroring fullscreen enter', () => {
                docBase.fullscreenToggleEl = { focus: jest.fn() };

                docBase.handleFullscreenExit();

                expect(docBase.fullscreenToggleEl.focus).toBeCalled();
            });

            test('should not throw when no fullscreen toggle element is set', () => {
                docBase.fullscreenToggleEl = null;

                expect(() => docBase.handleFullscreenExit()).not.toThrow();
            });
        });

        describe('getInitialAnnotationMode()', () => {
            test.each`
                enableAnnotationsDiscoverability | expectedMode
                ${false}                         | ${AnnotationMode.NONE}
                ${true}                          | ${AnnotationMode.REGION}
            `(
                'should return initial annotations mode based as $expectedMode if enableAnnotationsDiscoverability is $enableAnnotationsDiscoverability',
                ({ enableAnnotationsDiscoverability, expectedMode }) => {
                    docBase.options.enableAnnotationsDiscoverability = enableAnnotationsDiscoverability;
                    expect(docBase.getInitialAnnotationMode()).toBe(expectedMode);
                },
            );
        });

        describe('updateDiscoverabilityResinTag()', () => {
            const REMAINING_STATES = Object.values(AnnotationState).filter(
                state => !DISCOVERABILITY_STATES.includes(state),
            );

            beforeEach(() => {
                docBase.containerEl = document.createElement('div');
            });

            test.each(Object.values(AnnotationState))(
                'should set resin tag to false if enableAnnotationsDiscoverability is false even if state=%s',
                state => {
                    docBase.options.enableAnnotationsDiscoverability = false;
                    docBase.annotationControlsFSM = new AnnotationControlsFSM(state);

                    docBase.updateDiscoverabilityResinTag();

                    expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('false');
                },
            );

            test.each(REMAINING_STATES)(
                'should set resin tag to false if enableAnnotationsDiscoverability is true but state is %s',
                state => {
                    docBase.options.enableAnnotationsDiscoverability = true;
                    docBase.annotationControlsFSM = new AnnotationControlsFSM(state);

                    docBase.updateDiscoverabilityResinTag();

                    expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('false');
                },
            );

            test.each(DISCOVERABILITY_STATES)(
                'should set resin tag to true if enableDiscoverability is true and state is %s',
                state => {
                    docBase.options.enableAnnotationsDiscoverability = true;
                    docBase.annotationControlsFSM = new AnnotationControlsFSM(state);

                    docBase.updateDiscoverabilityResinTag();

                    expect(docBase.containerEl.getAttribute('data-resin-discoverability')).toBe('true');
                },
            );
        });

        describe('applyCursorFtux()', () => {
            beforeEach(() => {
                docBase.containerEl = {
                    classList: {
                        add: jest.fn(),
                        remove: jest.fn(),
                    },
                    removeEventListener: jest.fn(),
                };
                docBase.annotationControlsFSM = new AnnotationControlsFSM(AnnotationState.REGION);
                docBase.cache = {
                    get: jest.fn(),
                    set: jest.fn(),
                };
            });

            test('should add CLASS_ANNOTATIONS_DOCUMENT_FTUX_CURSOR_SEEN to the container classList if the cache contains DOCUMENT_FTUX_CURSOR_SEEN_KEY', () => {
                docBase.cache.get = jest.fn().mockImplementation(() => true);

                docBase.applyCursorFtux();

                expect(docBase.containerEl.classList.add).toBeCalledWith(CLASS_ANNOTATIONS_DOCUMENT_FTUX_CURSOR_SEEN);
            });

            test('should set DOCUMENT_FTUX_CURSOR_SEEN_KEY in cache if cache does not contain DOCUMENT_FTUX_CURSOR_SEEN_KEY', () => {
                docBase.cache.get = jest.fn().mockImplementation(() => false);

                docBase.applyCursorFtux();

                expect(docBase.cache.set).toBeCalledWith(DOCUMENT_FTUX_CURSOR_SEEN_KEY, true, true);
            });
        });

        describe('getSessionId()', () => {
            test('should return null if the page tracker object does not exists', () => {
                const sessionId = docBase.getSessionId();
                expect(sessionId).toBe(null);
            });

            test('should return a string the page tracker object exists', () => {
                docBase.pageTracker = new PageTracker();
                docBase.pageTracker.init();
                const sessionId = docBase.getSessionId();
                expect(sessionId).toEqual(expect.any(String));
            });
        });

        describe('getThumbnail()', () => {
            beforeEach(() => {
                docBase.pdfViewer = {
                    cleanup: jest.fn(),
                    pdfDocument: {
                        getPage: jest.fn(),
                    },
                    setDocument: jest.fn(),
                };
                stubs.promiseResolve = Promise.resolve({
                    getViewport: jest.fn().mockReturnValue({ width: 0, height: 0 }),
                    render: jest.fn().mockReturnValue(Promise.resolve()),
                });
                jest.spyOn(docBase.pdfViewer.pdfDocument, 'getPage').mockReturnValue(stubs.promiseResolve);
            });

            test('should call createThumbnailImage on the Thumbnail', async () => {
                docBase.advancedInsightsThumbs = new Thumbnail(docBase.pdfViewer);
                stubs.createThumb = jest
                    .spyOn(docBase.advancedInsightsThumbs, 'createThumbnailImage')
                    .mockReturnValue(stubs.promiseResolve);
                await docBase.getThumbnail(1);
                expect(stubs.createThumb).toBeCalled();
            });

            test('should create a new Thumbnail instance', async () => {
                expect(docBase.advancedInsightsThumbs).toBe(undefined);
                jest.spyOn(Thumbnail.prototype, 'createThumbnailImage').mockResolvedValue(null);
                await docBase.getThumbnail(1);
                expect(docBase.advancedInsightsThumbs).toBeInstanceOf(Thumbnail);
            });

            test('should not create a new Thumbnail after being destroyed', async () => {
                docBase.advancedInsightsThumbs = {
                    destroy: jest.fn(),
                };
                docBase.destroy();

                await expect(docBase.getThumbnail(1)).resolves.toBeNull();
                expect(docBase.advancedInsightsThumbs).toBeNull();
            });
        });

        describe('handleAdvancedInsightsReport()', () => {
            test('should call the emit event', () => {
                const data = {
                    page: 1,
                };
                stubs.emit = jest.spyOn(docBase, 'emit').mockImplementation();
                docBase.handleAdvancedInsightsReport(data);
                expect(stubs.emit).toBeCalledWith(REPORT_ACI, data);
            });
        });

        describe('handlePreviewEventReport()', () => {
            test('should set the preview event report flag on the page tracker if the preview event was succesfully reported', () => {
                docBase.pageTracker = new PageTracker();
                stubs.previewEventReported = jest.spyOn(docBase.pageTracker, 'setPreviewEventReported');

                docBase.handlePreviewEventReport(true);
                expect(stubs.previewEventReported).toBeCalled();
                expect(docBase.pageTracker.previewEventReported).toBe(true);
            });

            test('should destroy the page tracker if the preview event fails', () => {
                docBase.pageTracker = new PageTracker();
                stubs.previewEventReported = jest.spyOn(docBase.pageTracker, 'setPreviewEventReported');

                docBase.handlePreviewEventReport(false);
                expect(stubs.previewEventReported).not.toBeCalled();
                expect(docBase.pageTracker).toBe(null);
            });
        });

        describe('intThumbnails()', () => {
            let docBaseObj;
            beforeEach(() => {
                docBaseObj = new DocBaseViewer({
                    cache: {
                        set: () => {},
                        has: () => {},
                        get: () => {},
                        unset: () => {},
                    },
                    container: containerEl,
                    representation: {
                        content: {
                            url_template: 'foo',
                        },
                    },
                    file: {
                        id: '0',
                        extension: 'ppt',
                    },
                    enableThumbnailsSidebar: true,
                });

                docBaseObj.pdfViewer = {
                    currentPageNumber: 1,
                };

                docBaseObj.preloader = {};

                docBaseObj.thumbnailsSidebarEl = document.createElement('div');
                jest.spyOn(docBaseObj, 'shouldThumbnailsBeToggled').mockReturnValue(true);
            });

            test('should call render next thumbnail image if the preloader has already loaded its thumbnails', () => {
                docBaseObj.preloader = {};
                const renderNextThumbnailImage = jest.fn();
                docBaseObj.thumbnailsSidebar = {
                    renderNextThumbnailImage,
                    setPdfViewer: jest.fn(),
                };
                docBaseObj.initThumbnails();
                expect(renderNextThumbnailImage).toHaveBeenCalled();
            });

            test('should give the pdf.js viewer to a sidebar the preloader created before the viewer existed', () => {
                jest.spyOn(ThumbnailsSidebar.prototype, 'init').mockImplementation();
                const { pdfViewer } = docBaseObj;
                docBaseObj.pdfViewer = undefined;
                docBaseObj.initThumbnails();

                const renderNextThumbnailImage = jest
                    .spyOn(docBaseObj.thumbnailsSidebar, 'renderNextThumbnailImage')
                    .mockImplementation(() => {
                        expect(docBaseObj.thumbnailsSidebar.pdfViewer).toBe(pdfViewer);
                    });
                docBaseObj.pdfViewer = pdfViewer;
                docBaseObj.initThumbnails();

                expect(renderNextThumbnailImage).toHaveBeenCalled();
                expect(docBaseObj.thumbnailsSidebar.thumbnail.pdfViewer).toBe(pdfViewer);
            });

            test('should create a new ThumbnailSidebar if it is null and initialize it', () => {
                const init = jest.fn();
                Object.defineProperty(ThumbnailsSidebar.prototype, 'init', { value: init });
                docBaseObj.initThumbnails();
                expect(docBaseObj.thumbnailsSidebar).toBeInstanceOf(ThumbnailsSidebar);
                expect(docBaseObj.thumbnailsSidebar.anchorEl).toBe(docBaseObj.thumbnailsSidebarEl);
                expect(docBaseObj.thumbnailsSidebar.pdfViewer).toBe(docBaseObj.pdfViewer);
                expect(docBaseObj.thumbnailsSidebar.preloader).toBe(docBaseObj.preloader);
                const params = {
                    currentPage: docBaseObj.pdfViewer.currentPageNumber,
                    isOpen: true,
                    onSelect: docBaseObj.onThumbnailSelectHandler,
                };
                expect(init).toHaveBeenCalledWith(params);
            });

            test('should keep the legacy ThumbnailsSidebar when the supporting UI flag is off', () => {
                jest.spyOn(ThumbnailsSidebar.prototype, 'init').mockImplementation();
                docBaseObj.initThumbnails();
                expect(docBaseObj.thumbnailsSidebar).toBeInstanceOf(ThumbnailsSidebar);
                expect(docBaseObj.thumbnailsSidebar).not.toBeInstanceOf(ThumbnailsSidebarV2);
            });

            test('should create the Blueprint ThumbnailsSidebarV2 when the supporting UI flag is on', () => {
                jest.spyOn(ThumbnailsSidebar.prototype, 'init').mockImplementation();
                docBaseObj.options.features = { blueprintMigrationSupportingUi: { enabled: true } };
                docBaseObj.initThumbnails();
                expect(docBaseObj.thumbnailsSidebar).toBeInstanceOf(ThumbnailsSidebarV2);
                expect(docBaseObj.thumbnailsSidebar.anchorEl).toBe(docBaseObj.thumbnailsSidebarEl);
                expect(docBaseObj.thumbnailsSidebar.init).toHaveBeenCalledWith({
                    currentPage: docBaseObj.pdfViewer.currentPageNumber,
                    isOpen: true,
                    onSelect: docBaseObj.onThumbnailSelectHandler,
                });
            });
        });
        describe('prefetchPreloaderImages()', () => {
            let mockFile;
            let jpegRep;
            let webpRep;
            const webpUrl = 'https://example.com/webp/page_number?box_client_name=name&box_client_version=version';
            const jpegUrl = 'https://example.com/jpeg/{+asset}?box_client_name=name&box_client_version=version';
            const preloadHeaders = { headers: expect.objectContaining({ Authorization: 'Bearer auth_token' }) };
            beforeEach(() => {
                // Mock representations
                jpegRep = {
                    representation: 'jpg',
                    content: {
                        url_template: 'https://example.com/jpeg/{+asset}',
                    },
                    status: {
                        state: STATUS_SUCCESS,
                    },
                };

                webpRep = {
                    representation: 'webp',
                    content: {
                        url_template: 'https://example.com/webp/{page_number}',
                    },
                    metadata: {
                        pages: 5,
                    },
                    status: {
                        state: STATUS_SUCCESS,
                    },
                };

                mockFile = {
                    id: 'test-file-id',
                    representations: {
                        entries: [jpegRep, webpRep],
                    },
                };
                // Mock options
                docBase.options = {
                    file: { id: 'test-file-id' }, // Add file to options to prevent destroy errors
                    sharedLink: 'original-shared-link',
                    sharedLinkPassword: 'original-password',
                    token: 'auth_token',
                };
            });

            afterEach(() => {
                jest.restoreAllMocks();
            });

            test('should clear sharedLink and sharedLinkPassword options and reset them after prefetching', () => {
                docBase.prefetchPreloaderImages(mockFile);
                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    '',
                    5,
                    webpUrl,
                    preloadHeaders,
                );
                expect(docBase.options.sharedLink).toBe('original-shared-link');
                expect(docBase.options.sharedLinkPassword).toBe('original-password');
            });

            test('should not prefetch when neither jpeg nor webp representations exists', () => {
                mockFile.representations.entries = [];
                docBase.prefetchPreloaderImages(mockFile);

                expect(stubs.getPreloadImageRequestPromises).not.toHaveBeenCalled();
            });

            test('should not prefetch when representations exist but are not ready', () => {
                jpegRep.status.state = STATUS_ERROR;
                webpRep.status.state = STATUS_ERROR;
                docBase.prefetchPreloaderImages(mockFile);

                expect(stubs.getPreloadImageRequestPromises).not.toHaveBeenCalled();
            });

            test('should prefetch jpeg representation when only jpeg is ready', () => {
                webpRep.status.state = STATUS_NONE;
                webpRep.metadata = null;
                docBase.prefetchPreloaderImages(mockFile);

                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    jpegUrl,
                    1, // default fallback page count when webp metadata is not available
                    '',
                    preloadHeaders,
                );
            });

            test('should only prefetch webp representations when webp is ready', () => {
                docBase.prefetchPreloaderImages(mockFile);
                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    '',
                    5,
                    webpUrl,
                    preloadHeaders,
                );
            });

            test('should handle webp representation without metadata pages', () => {
                webpRep.metadata.pages = null;
                docBase.prefetchPreloaderImages(mockFile);

                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    '',
                    8,
                    expect.any(String),
                    preloadHeaders,
                );
            });

            test('should handle webp representation with empty metadata', () => {
                webpRep.metadata = null;

                docBase.prefetchPreloaderImages(mockFile);

                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    '', // jpegUrlAuthTemplate should be false when webp is available
                    8, // default page count when pages is not specified
                    expect.any(String),
                    preloadHeaders,
                );
            });

            test('should handle jpeg representation without content', () => {
                jpegRep.content = null;
                docBase.prefetchPreloaderImages(mockFile);
                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    '', // jpegUrlAuthTemplate should be false when webp is available
                    5,
                    webpUrl,
                    preloadHeaders,
                );
            });

            test('should handle webp representation without content', () => {
                webpRep.content = null;
                docBase.prefetchPreloaderImages(mockFile);
                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    jpegUrl,
                    1,
                    '',
                    preloadHeaders,
                );
            });

            test('should call Promise.all with the returned promises', () => {
                const mockPromises = [Promise.resolve('promise1'), Promise.resolve('promise2')];
                stubs.getPreloadImageRequestPromises.mockReturnValue(mockPromises);
                const promiseAllSpy = jest.spyOn(Promise, 'all');

                docBase.prefetchPreloaderImages(mockFile);

                expect(promiseAllSpy).toHaveBeenCalledWith(mockPromises);

                promiseAllSpy.mockRestore();
            });

            test('should handle null file parameter gracefully', () => {
                // Mock getRepresentation to handle null file without throwing
                expect(() => {
                    docBase.prefetchPreloaderImages(null);
                }).not.toThrow();
                expect(stubs.getPreloadImageRequestPromises).not.toHaveBeenCalled();
            });

            test('should use staggered loading when docFirstPagesConfig is provided with priorityPages', async () => {
                jest.useFakeTimers();
                const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([Promise.resolve('mock')]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 2,
                    maxPreloadPages: 8,
                    secondBatchDelayMs: 200,
                };

                docBase.prefetchPreloaderImages(mockFile);

                // Should call getPreloadImageRequestPromisesByBatch for priority batch (pages 1-2)
                expect(getPreloadImageRequestPromisesByBatchSpy).toHaveBeenCalledWith(
                    docBase.api,
                    expect.any(String),
                    1,
                    2,
                    preloadHeaders,
                );

                // Wait for promises to resolve
                await Promise.resolve();
                await Promise.resolve();

                // Verify setTimeout was set up with correct delay
                expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 200);

                jest.useRealTimers();
                setTimeoutSpy.mockRestore();
                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should apply secondBatchDelayMs when using staggered loading', async () => {
                jest.useFakeTimers();
                const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([Promise.resolve('mock')]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 1,
                    maxPreloadPages: 8,
                    secondBatchDelayMs: 300,
                };

                docBase.prefetchPreloaderImages(mockFile);

                // First batch should be called immediately
                expect(getPreloadImageRequestPromisesByBatchSpy).toHaveBeenCalledTimes(1);

                // Wait for promise to resolve
                await Promise.resolve();
                await Promise.resolve();

                // Verify setTimeout was called with correct delay
                expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 300);

                jest.useRealTimers();
                setTimeoutSpy.mockRestore();
                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should fall back to non-staggered loading when docFirstPagesConfig has no priorityPages', () => {
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 0, // Invalid/disabled
                    maxPreloadPages: 8,
                };

                docBase.prefetchPreloaderImages(mockFile);

                // Should use the legacy getPreloadImageRequestPromises path
                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalled();
                expect(getPreloadImageRequestPromisesByBatchSpy).not.toHaveBeenCalled();

                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should only prefetch priority pages when prefetchPriorityPagesOnly is true', async () => {
                jest.useFakeTimers();
                const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([Promise.resolve('mock')]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 2,
                    maxPreloadPages: 8,
                    secondBatchDelayMs: 200,
                    prefetchPriorityPagesOnly: true,
                };

                docBase.prefetchPreloaderImages(mockFile);

                // Should call getPreloadImageRequestPromisesByBatch for priority batch only (pages 1-2)
                expect(getPreloadImageRequestPromisesByBatchSpy).toHaveBeenCalledWith(
                    docBase.api,
                    expect.any(String),
                    1,
                    2,
                    preloadHeaders,
                );
                expect(getPreloadImageRequestPromisesByBatchSpy).toHaveBeenCalledTimes(1);

                // Wait for promises to resolve
                await Promise.resolve();
                await Promise.resolve();

                // Verify setTimeout was NOT called (second batch skipped)
                expect(setTimeoutSpy).not.toHaveBeenCalled();

                // Verify no additional batch was fetched
                expect(getPreloadImageRequestPromisesByBatchSpy).toHaveBeenCalledTimes(1);

                jest.useRealTimers();
                setTimeoutSpy.mockRestore();
                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should prefetch both batches when prefetchPriorityPagesOnly is false', async () => {
                jest.useFakeTimers();
                const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([Promise.resolve('mock')]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 2,
                    maxPreloadPages: 8,
                    secondBatchDelayMs: 200,
                    prefetchPriorityPagesOnly: false,
                };

                docBase.prefetchPreloaderImages(mockFile);

                // Should call getPreloadImageRequestPromisesByBatch for priority batch (pages 1-2)
                expect(getPreloadImageRequestPromisesByBatchSpy).toHaveBeenCalledWith(
                    docBase.api,
                    expect.any(String),
                    1,
                    2,
                    preloadHeaders,
                );

                // Wait for promises to resolve
                await Promise.resolve();
                await Promise.resolve();

                // Verify setTimeout WAS called (second batch scheduled)
                expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 200);

                jest.useRealTimers();
                setTimeoutSpy.mockRestore();
                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should prefetch both batches when prefetchPriorityPagesOnly is not specified (default false)', async () => {
                jest.useFakeTimers();
                const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([Promise.resolve('mock')]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 2,
                    maxPreloadPages: 8,
                    secondBatchDelayMs: 200,
                    // prefetchPriorityPagesOnly not specified
                };

                docBase.prefetchPreloaderImages(mockFile);

                // Wait for promises to resolve
                await Promise.resolve();
                await Promise.resolve();

                // Verify setTimeout WAS called (second batch scheduled by default)
                expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 200);

                jest.useRealTimers();
                setTimeoutSpy.mockRestore();
                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should set preloaderImagesPrefetched to true after JPEG prefetch completes', async () => {
                webpRep.status.state = STATUS_NONE;
                webpRep.metadata = null;
                const mockPromises = [Promise.resolve('done')];
                stubs.getPreloadImageRequestPromises.mockReturnValue(mockPromises);

                expect(docBase.preloaderImagesPrefetched).toBe(false);

                docBase.prefetchPreloaderImages(mockFile);

                // Wait for Promise.all to resolve
                await Promise.resolve();
                await Promise.resolve();

                expect(docBase.preloaderImagesPrefetched).toBe(true);
            });

            test('should set preloaderImagesPrefetched to true after WebP prefetch completes', async () => {
                const mockPromises = [Promise.resolve('done')];
                stubs.getPreloadImageRequestPromises.mockReturnValue(mockPromises);

                expect(docBase.preloaderImagesPrefetched).toBe(false);

                docBase.prefetchPreloaderImages(mockFile);

                // Wait for Promise.all to resolve
                await Promise.resolve();
                await Promise.resolve();

                expect(docBase.preloaderImagesPrefetched).toBe(true);
            });

            test('should set preloaderImagesPrefetched to true after staggered WebP priority pages prefetch completes', async () => {
                jest.useFakeTimers();
                const getPreloadImageRequestPromisesByBatchSpy = jest
                    .spyOn(util, 'getPreloadImageRequestPromisesByBatch')
                    .mockReturnValue([Promise.resolve('mock')]);

                docBase.options.docFirstPagesConfig = {
                    priorityPages: 2,
                    maxPreloadPages: 8,
                    secondBatchDelayMs: 200,
                };

                expect(docBase.preloaderImagesPrefetched).toBe(false);

                docBase.prefetchPreloaderImages(mockFile);

                // Wait for priority promises to resolve
                await Promise.resolve();
                await Promise.resolve();

                expect(docBase.preloaderImagesPrefetched).toBe(true);

                jest.useRealTimers();
                getPreloadImageRequestPromisesByBatchSpy.mockRestore();
            });

            test('should use createContentUrlV2 and pass headers when prefetching preloader images', () => {
                const mockHeaders = { Authorization: 'Bearer token123' };
                jest.spyOn(docBase, 'createContentUrlV2').mockImplementation(url => {
                    if (url.includes('page_number')) {
                        return 'webp-url-without-token';
                    }
                    return 'jpeg-url-without-token';
                });
                jest.spyOn(docBase, 'appendAuthHeader').mockReturnValue(mockHeaders);

                docBase.prefetchPreloaderImages(mockFile);

                expect(docBase.createContentUrlV2).toHaveBeenCalled();
                expect(stubs.getPreloadImageRequestPromises).toHaveBeenCalledWith(
                    docBase.api,
                    '',
                    5,
                    'webp-url-without-token',
                    { headers: mockHeaders },
                );
            });
        });

        describe('checkPdfOperationLimit', () => {
            const makeDoc = (numPages, operationsPerPage) => ({
                numPages,
                getPage: jest.fn().mockResolvedValue({
                    getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(operationsPerPage) }),
                }),
            });

            test('should add operations across pages before comparing with the limit', async () => {
                const mockDoc = {
                    numPages: 3,
                    getPage: jest
                        .fn()
                        .mockResolvedValueOnce({
                            getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(100) }),
                        })
                        .mockResolvedValueOnce({
                            getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(200) }),
                        })
                        .mockResolvedValueOnce({
                            getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(300) }),
                        }),
                };

                expect(await checkPdfOperationLimit(mockDoc, 3, 500)).toBe(true);
                expect(mockDoc.getPage).toHaveBeenCalledTimes(3);
            });

            test('should check only maxPages pages', async () => {
                const mockDoc = makeDoc(10, 100);

                expect(await checkPdfOperationLimit(mockDoc, 2, 200)).toBe(false);
                expect(mockDoc.getPage).toHaveBeenCalledTimes(2);
            });

            test.each`
                operationsPerPage | expected
                ${64000}          | ${false}
                ${64001}          | ${true}
            `(
                'should return $expected for $operationsPerPage operations on each of the first 5 pages by default',
                async ({ operationsPerPage, expected }) => {
                    const mockDoc = makeDoc(10, operationsPerPage);

                    expect(await checkPdfOperationLimit(mockDoc)).toBe(expected);
                    expect(mockDoc.getPage).toHaveBeenCalledTimes(5);
                },
            );

            test('should stop requesting pages once the count exceeds the operation limit', async () => {
                const mockDoc = makeDoc(5, 400);

                expect(await checkPdfOperationLimit(mockDoc, 5, 500)).toBe(true);
                expect(mockDoc.getPage).toHaveBeenCalledTimes(2);
            });

            test('should keep counting while the count equals the operation limit', async () => {
                const mockDoc = makeDoc(3, 250);

                expect(await checkPdfOperationLimit(mockDoc, 3, 500)).toBe(true);
                expect(mockDoc.getPage).toHaveBeenCalledTimes(3);
            });

            test('should stop requesting pages after a page fails', async () => {
                const mockDoc = makeDoc(3, 100);
                mockDoc.getPage.mockResolvedValueOnce({
                    getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(100) }),
                });
                mockDoc.getPage.mockRejectedValueOnce(new Error('Page error'));

                await expect(checkPdfOperationLimit(mockDoc, 3, 500)).rejects.toThrow('Page error');
                expect(mockDoc.getPage).toHaveBeenCalledTimes(2);
            });

            test('should request pages one at a time', async () => {
                let resolveFirstPage;
                const mockDoc = makeDoc(2, 100);
                mockDoc.getPage.mockReturnValueOnce(
                    new Promise(resolve => {
                        resolveFirstPage = resolve;
                    }),
                );

                const resultPromise = checkPdfOperationLimit(mockDoc, 2, 500);
                await Promise.resolve();
                await Promise.resolve();
                expect(mockDoc.getPage).toHaveBeenCalledTimes(1);
                expect(mockDoc.getPage).toHaveBeenCalledWith(1);

                resolveFirstPage({ getOperatorList: jest.fn().mockResolvedValue({ fnArray: new Array(100) }) });

                expect(await resultPromise).toBe(false);
                expect(mockDoc.getPage).toHaveBeenNthCalledWith(2, 2);
            });
        });
    });
});
