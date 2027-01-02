import { setImmediate as flushImmediate } from 'timers';
import { createRoot } from 'react-dom/client';
import * as file from '../file';
import * as util from '../util';
import Api from '../api';
import Browser from '../Browser';
import { ComparisonBannerRoot } from '../ComparisonBanner';
import DownloadReachability from '../DownloadReachability';
import Logger from '../Logger';
import Preview from '../Preview';
import PreviewError from '../PreviewError';
import PreviewPerf from '../PreviewPerf';
import Timer from '../Timer';
import loaders from '../loaders';
import BaseViewer from '../viewers/BaseViewer';
import {
    API_HOST,
    CLASS_NAVIGATION_VISIBILITY,
    PRELOAD_REP_NAME,
    AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES,
} from '../constants';
import {
    VIEWER_EVENT,
    ERROR_CODE,
    LOAD_METRIC,
    FIRST_RENDER_METRIC,
    CACHE_STATUS,
    PREVIEW_METRIC,
    PREVIEW_PRELOAD_OUTCOME_EVENT,
} from '../events';
import PageTracker from '../PageTracker';
import { isFeatureEnabled } from '../featureChecking';
import { dropHeldImage, releaseHeldImage } from '../viewers/image/imageNavigationTransition';

function flushPromises() {
    return new Promise(resolve => {
        flushImmediate(resolve);
    });
}

jest.mock('../Logger');
jest.mock('../viewers/image/imageNavigationTransition');
jest.mock('../util', () => ({
    ...jest.requireActual('../util'),
    appendQueryParams: jest.fn(),
    decodeKeydown: jest.fn(),
    findScriptLocation: () => ({
        hostname: 'localhost',
        locale: 'en-US',
    }),
    getHeaders: jest.fn(),
    openUrlInsideIframe: jest.fn(),
}));
jest.mock('../featureChecking');

jest.mock('react-dom/client', () => ({
    createRoot: jest.fn(),
}));

const tokens = require('../tokens');

const PREFETCH_COUNT = 4; // number of files to prefetch
const MOUSEMOVE_THROTTLE = 1500; // for showing or hiding the navigation icons
const KEYDOWN_EXCEPTIONS = ['INPUT', 'SELECT', 'TEXTAREA']; // Ignore keydown events on these elements
const FILMSTRIP_V2_FEATURES = [
    'useFilmstripV2.enabled',
    'videoPlayerV2.enabled',
    'blueprintMigrationMediaControls.enabled',
];
const sandbox = sinon.createSandbox();

let stubs = {};
let preview;
let containerEl;

describe('lib/Preview', () => {
    const features = { shouldUseFeature: { enabled: true } };

    beforeEach(() => {
        fixture.load('__tests__/Preview-test.html');
        containerEl = document.querySelector('.container');
        preview = new Preview();
        preview.container = containerEl;
        preview.logger = new Logger();
        stubs = {};
        stubs.api = new Api();
        window.PerformanceObserver = jest.fn(() => ({
            disconnect: jest.fn(),
            observe: jest.fn(),
        }));

        createRoot.mockReturnValue({
            render: jest.fn(),
            unmount: jest.fn(),
        });
    });

    afterEach(() => {
        sandbox.verifyAndRestore();
        fixture.cleanup();
        preview.destroy();
        preview = null;
        stubs = null;

        jest.resetAllMocks();
    });

    describe('constructor()', () => {
        test('should set the preview to be closed', () => {
            expect(preview.open).toBe(false);
        });

        test('should initialize the various preview objects', () => {
            expect(preview.count.success).toBe(0);
            expect(preview.count.error).toBe(0);
            expect(preview.count.navigation).toBe(0);
            expect(preview.file).toEqual({});
            expect(preview.options).toEqual({});
            expect(preview.disabledViewers).toEqual({ Office: 1 });
            expect(preview.loaders).toBe(loaders);
            expect(preview.location.hostname).toBe('localhost');
            expect(preview.location.locale).toBe('en-US');
        });

        test('should publish the constructor for hosts that load the CDN script', () => {
            expect(global.Box.Preview).toBe(Preview);
        });
    });

    describe('npm build', () => {
        let previousBox;

        beforeEach(() => {
            previousBox = global.Box;
        });

        afterEach(() => {
            global.Box = previousBox;
            delete global.__BCP_NPM_BUILD__;
        });

        test('should export Preview without publishing it or reading preview.js', () => {
            global.__BCP_NPM_BUILD__ = true;
            global.Box = {};

            jest.isolateModules(() => {
                // eslint-disable-next-line global-require
                const NpmPreview = require('../Preview').default;
                // eslint-disable-next-line global-require
                const translations = require('../translations');
                const setLanguage = jest.spyOn(translations, 'setLanguage');
                const setMessages = jest.spyOn(translations, 'setMessages');
                const messages = { 'bcp.media_autoplay': 'Automatische Wiedergabe' };
                const npmInstance = new NpmPreview();
                const load = jest.spyOn(npmInstance, 'load').mockImplementation();

                expect(global.Box.Preview).toBeUndefined();
                expect(npmInstance.location).toEqual({});

                expect(() => npmInstance.show('123', 'token')).toThrow(
                    'Missing preview location. Load preview.js, or pass location to show().',
                );
                expect(load).not.toHaveBeenCalled();

                npmInstance.show('123', 'token', {
                    features: { useNpmPdfjs: false },
                    intl: { messages },
                    location: {
                        locale: 'de-DE',
                        staticBaseURI: 'https://cdn.example/preview/',
                        version: '9.9.9',
                    },
                });
                expect(npmInstance.location.locale).toBe('de-DE');
                expect(setLanguage).toHaveBeenCalledWith('de-DE');
                expect(setMessages).toHaveBeenCalledWith(messages);
                expect(npmInstance.previewOptions.features.useNpmPdfjs).toBe(true);
                expect(load).toHaveBeenCalledWith('123');
                npmInstance.destroy();
            });
        });
    });

    describe('destroy()', () => {
        beforeEach(() => {
            stubs.repStatus = {
                destroy: jest.fn(),
            };

            stubs.viewer = {
                destroy: jest.fn(),
                getLoadStatus: jest.fn(),
            };
        });

        test('should invoke emitLoadMetrics()', () => {
            stubs.emitLoadMetrics = jest.spyOn(preview, 'emitLoadMetrics');
            preview.destroy();
            expect(stubs.emitLoadMetrics).toHaveBeenCalled();
        });

        test('should destroy the viewer if it exists', () => {
            preview.viewer = {
                destroy: undefined,
                getLoadStatus: jest.fn(),
            };

            preview.destroy();
            expect(stubs.viewer.destroy).not.toHaveBeenCalled();

            preview.viewer = stubs.viewer;

            preview.destroy();
            expect(stubs.viewer.destroy).toHaveBeenCalled();
        });

        test('should stop the duration timer, reset it, and log a preview end event', () => {
            preview.file = {
                id: 1,
            };

            jest.spyOn(preview, 'emitLogEvent').mockImplementation();
            jest.spyOn(Timer, 'createTag').mockImplementation(() => 'duration_tag');
            jest.spyOn(Timer, 'get').mockImplementation(() => ({ elapsed: 7 }));
            jest.spyOn(Timer, 'stop');
            jest.spyOn(Timer, 'reset');
            preview.viewer = stubs.viewer;

            preview.destroy();
            expect(Timer.createTag).toHaveBeenCalled();
            expect(Timer.stop).toHaveBeenCalledWith('duration_tag');
            expect(preview.emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, {
                event_name: 'preview_end',
                value: 7,
            });
        });

        test('should clear the viewer', () => {
            preview.destroy();
            expect(preview.viewer).toBeUndefined();
        });
    });

    describe('show()', () => {
        beforeEach(() => {
            stubs.load = jest.spyOn(preview, 'load');
            stubs.updateCollection = jest.spyOn(preview, 'updateCollection');
            stubs.parseOptions = jest.fn();
        });

        test('should set the preview options with string token', () => {
            preview.show('123', 'token', { viewer: 'viewer' });
            expect(preview.previewOptions).toEqual({
                token: 'token',
                viewer: 'viewer',
            });
        });

        test('should set the preview options with function token', () => {
            const foo = () => {}; // eslint-disable-line require-jsdoc

            preview.show('123', foo, { viewer: 'viewer' });
            expect(preview.previewOptions).toEqual({
                token: foo,
                viewer: 'viewer',
            });
        });

        test('should set the preview options with null token', () => {
            preview.show('123', null);
            expect(preview.previewOptions).toEqual({
                token: null,
            });
        });

        test('should set the preview options with no token', () => {
            preview.show('123');
            expect(preview.previewOptions).toEqual({
                token: undefined,
            });
        });

        test('should call update collection with optional collection', () => {
            preview.show('123', 'token', { collection: 'collection' });
            expect(stubs.updateCollection).toHaveBeenCalledWith('collection');
        });

        test('should load file associated with the passed in file ID', () => {
            preview.show('123', 'token');
            expect(stubs.load).toHaveBeenCalledWith('123');
        });

        test('should call update collection with passed in collection', () => {
            preview.show('123', 'token', { collection: 'collection' });
            expect(stubs.updateCollection).toHaveBeenCalledWith('collection');
        });

        test('should load file matching the passed in file object', () => {
            const file123 = {
                id: '123',
                permissions: {},
                shared_link: null,
                sha1: 'sha1',
                file_version: {},
                name: 'blah',
                size: 123,
                extension: 'pdf',
                representations: {},
                watermark_info: {},
                authenticated_download_url: 'url',
                is_download_available: true,
            };

            preview.show(file123, 'foken');
            expect(stubs.load).toHaveBeenCalledWith(file123);
        });

        test('should throw an error if auth token is a random object', () => {
            const spy = jest.spyOn(preview, 'show');

            try {
                preview.show('123', {});
            } catch (e) {
                expect(spy).toThrow();
                expect(e.message).toBe('Bad access token!');
            }
        });

        test('should parse the preview options', () => {
            preview.retryCount = 0;
            preview.parseOptions = stubs.parseOptions;

            const token = 'token';
            const options = {
                foo: 'bar',
            };

            preview.show('123', token, options);

            expect(stubs.parseOptions).toHaveBeenCalledWith({ ...options, token });
        });

        test('should initialize performance observers', () => {
            preview.show('123', 'token');

            expect(preview.perf).toBeInstanceOf(PreviewPerf);
        });

        test('should throw when neither the script nor the caller supplied a location', () => {
            preview.location = {};

            expect(() => preview.show('123', 'token')).toThrow(
                'Missing preview location. Load preview.js, or pass location to show().',
            );
            expect(stubs.load).not.toHaveBeenCalled();
        });

        test('should allow a script location whose locale segment is empty', () => {
            preview.location = { locale: '', baseURI: 'http://127.0.0.1:8000/' };
            preview.show('123', 'token');
            expect(stubs.load).toHaveBeenCalledWith('123');
        });

        test('should use a caller location when the script location is empty', () => {
            preview.location = {};
            preview.show('123', 'token', {
                location: {
                    locale: 'fr-FR',
                    staticBaseURI: 'https://cdn.example/preview/',
                    version: '1.2.3',
                },
            });

            expect(preview.location).toEqual({
                locale: 'fr-FR',
                staticBaseURI: 'https://cdn.example/preview/',
                version: '1.2.3',
            });
            expect(stubs.load).toHaveBeenCalledWith('123');
        });

        test('should let a caller location override the script location', () => {
            preview.location = { locale: 'en-US', staticBaseURI: 'https://script.example/' };
            preview.show('123', 'token', {
                location: { locale: 'ja-JP', staticBaseURI: 'https://caller.example/' },
            });

            expect(preview.location).toEqual({
                locale: 'ja-JP',
                staticBaseURI: 'https://caller.example/',
            });
        });
    });

    describe('hide()', () => {
        beforeEach(() => {
            stubs.destroy = jest.spyOn(preview, 'destroy').mockImplementation();
            stubs.cleanup = jest.spyOn(preview.ui, 'cleanup').mockImplementation();
        });

        test('should indicate that the preview is closed', () => {
            preview.open = true;

            preview.hide();
            expect(preview.open).toBe(false);
        });

        test('should destroy the viewer', () => {
            preview.hide();
            expect(stubs.destroy).toHaveBeenCalled();
        });

        test('should fade out an image held for the next file', () => {
            preview.hide();
            expect(releaseHeldImage).toHaveBeenCalled();
        });

        test('should cleanup the ui', () => {
            preview.hide();
            expect(stubs.cleanup).toHaveBeenCalled();
        });

        test('should clear the file', () => {
            preview.file = 'file';

            preview.hide();
            expect(preview.file).toBeUndefined();
        });

        test('should initialize performance observers', () => {
            preview.perf = {
                destroy: jest.fn(),
            };
            preview.hide();

            expect(preview.perf.destroy).toHaveBeenCalled();
        });
    });

    describe('reload()', () => {
        beforeEach(() => {
            jest.spyOn(preview, 'destroy');
            jest.spyOn(preview, 'setupUI');
            jest.spyOn(preview, 'loadViewer');
            jest.spyOn(preview, 'load');

            preview.file = {
                id: '123',
                permissions: [],
                shared_link: '',
                sha1: '',
                file_version: {},
                name: 'blah',
                size: 123,
                extension: 'docx',
                representations: {},
                watermark_info: {},
                authenticated_download_url: 'url',
                is_download_available: true,
            };
        });

        test('should default to skipServerUpdate Preview option if no params are passed in', () => {
            preview.options.skipServerUpdate = true;
            preview.reload();
            expect(preview.load).not.toHaveBeenCalled();
        });

        test('should not do anything if skipServerUpdate is true and file is not valid', () => {
            preview.file = {};

            preview.reload(true);

            expect(preview.destroy).not.toHaveBeenCalled();
            expect(preview.setupUI).not.toHaveBeenCalled();
            expect(preview.loadViewer).not.toHaveBeenCalled();
        });

        test('should reload preview without fetching file info if skipServerUpdate is true', () => {
            preview.reload(true);

            expect(preview.destroy).toHaveBeenCalled();
            expect(preview.setupUI).toHaveBeenCalled();
            expect(preview.loadViewer).toHaveBeenCalled();
            expect(preview.load).not.toHaveBeenCalled();
        });

        test('should not do anything if skipServerUpdate is false and file ID does not exist', () => {
            preview.file = {};

            preview.reload(false);

            expect(preview.load).not.toHaveBeenCalled();
        });

        test('should fetch file info and reload preview if skipServerUpdate is false', () => {
            preview.reload(false);
            expect(preview.load).toHaveBeenCalled();
        });
    });

    describe('updateCollection()', () => {
        beforeEach(() => {
            stubs.showNavigation = jest.spyOn(preview.ui, 'showNavigation').mockImplementation();
            stubs.updateFileCache = jest.spyOn(preview, 'updateFileCache').mockImplementation();
        });

        test('should set the preview collection to an array of file ids', () => {
            const array = ['1', '2', '3', '4'];

            preview.updateCollection(array);
            expect(stubs.updateFileCache).toHaveBeenCalledWith([]);
            expect(preview.collection).toEqual(array);
        });

        test('should set the preview collection to an array of file ids when files passed in', () => {
            const files = ['1', { id: '2' }, 3, { id: '4' }, { id: 5 }];

            preview.updateCollection(files);
            expect(stubs.updateFileCache).toHaveBeenCalledWith([{ id: '2' }, { id: '4' }, { id: '5' }]);
            expect(preview.collection).toEqual(['1', '2', '3', '4', '5']);
        });

        test('should throw when bad array of files passed in', () => {
            const files = ['1', {}, '3'];

            expect(preview.updateCollection.bind(preview, files)).toThrowError(Error);
            expect(stubs.updateFileCache).not.toHaveBeenCalled();
        });

        test('should throw when bad array of file ids passed in', () => {
            const files = ['', '3'];

            expect(preview.updateCollection.bind(preview, files)).toThrowError(Error);
            expect(stubs.updateFileCache).not.toHaveBeenCalled();
        });

        test('should reset the preview collection to an empty array', () => {
            const array = '1,2,3,4';

            preview.updateCollection(array);
            expect(stubs.updateFileCache).toHaveBeenCalledWith([]);
            expect(preview.collection).toEqual([]);
        });

        test('should show navigation if the file exists', () => {
            preview.file = undefined;

            preview.updateCollection();
            expect(stubs.showNavigation).not.toHaveBeenCalled();

            preview.file = {
                id: 0,
            };

            preview.updateCollection();
            expect(stubs.showNavigation).toHaveBeenCalledWith(0, []);
        });
    });

    describe('updateFileCache()', () => {
        beforeEach(() => {
            stubs.checkFileValid = jest.spyOn(file, 'checkFileValid').mockImplementation();
            stubs.cacheFile = jest.spyOn(file, 'cacheFile').mockImplementation();
            stubs.consoleError = jest.spyOn(console, 'error').mockImplementation();
            stubs.emitPreviewError = jest.spyOn(preview, 'emitPreviewError').mockImplementation();
        });

        test('should format the metadata into an array', () => {
            const files = {
                id: 0,
                watermark_info: {
                    is_watermarked: false,
                },
            };

            stubs.checkFileValid.mockReturnValueOnce(true);

            preview.updateFileCache(files);
            expect(stubs.cacheFile).toHaveBeenCalledWith(preview.cache, files);
        });

        test('should add the file to the cache if it is valid', () => {
            const files = [
                {
                    id: 0,
                    watermark_info: {
                        is_watermarked: false,
                    },
                },
                {
                    id: 1,
                    watermark_info: {
                        is_watermarked: false,
                    },
                },
            ];

            stubs.checkFileValid.mockReturnValueOnce(true).mockReturnValueOnce(false);

            preview.updateFileCache(files);
            expect(stubs.cacheFile).toHaveBeenCalledTimes(1);
            expect(stubs.consoleError).toHaveBeenCalledTimes(1);
            expect(stubs.emitPreviewError).toHaveBeenCalledTimes(1);
        });

        test('should not cache a file if it is watermarked', () => {
            const files = {
                id: 0,
                watermark_info: {
                    is_watermarked: true,
                },
            };

            stubs.checkFileValid.mockReturnValue(true);

            preview.updateFileCache(files);
            expect(stubs.cacheFile).not.toHaveBeenCalled();
            expect(stubs.consoleError).not.toHaveBeenCalled();
        });
    });

    describe('getCurrentViewer()', () => {
        test('should return the viewer', () => {
            const viewer = preview.getCurrentViewer();
            expect(viewer).toBe(preview.viewer);
        });
    });

    describe('getCurrentFile()', () => {
        test('should return the current file', () => {
            const currentFile = preview.getCurrentFile();
            expect(currentFile).toBe(preview.file);
        });
    });

    describe('getCurrentCollection()', () => {
        test('should return the current collection', () => {
            const collection = preview.getCurrentCollection();
            expect(collection).toBe(preview.collection);
        });
    });

    describe('setAnnotatorViewMode()', () => {
        beforeEach(() => {
            preview.viewer = {
                annotator: {
                    setViewMode: jest.fn(),
                },
                renderUI: jest.fn(),
            };
        });

        test('should set currentAnnotatorViewMode on the viewer', () => {
            preview.setAnnotatorViewMode('boundingBoxes');
            expect(preview.viewer.currentAnnotatorViewMode).toBe('boundingBoxes');
        });

        test('should call annotator.setViewMode with the given mode', () => {
            preview.setAnnotatorViewMode('boundingBoxes');
            expect(preview.viewer.annotator.setViewMode).toHaveBeenCalledWith('boundingBoxes');
        });

        test('should call renderUI to refresh controls', () => {
            preview.setAnnotatorViewMode('boundingBoxes');
            expect(preview.viewer.renderUI).toHaveBeenCalled();
        });

        test('should do nothing when given an invalid view mode', () => {
            preview.setAnnotatorViewMode('invalidMode');
            expect(preview.viewer.annotator.setViewMode).not.toHaveBeenCalled();
            expect(preview.viewer.renderUI).not.toHaveBeenCalled();
        });

        test('should do nothing when annotator does not have setViewMode', () => {
            preview.viewer = { annotator: {} };
            expect(() => preview.setAnnotatorViewMode('boundingBoxes')).not.toThrow();
        });
    });

    describe('hideBoundingBoxHighlights()', () => {
        beforeEach(() => {
            jest.spyOn(preview, 'setAnnotatorViewMode').mockImplementation();
        });

        test('should call setAnnotatorViewMode with annotations', () => {
            preview.hideBoundingBoxHighlights();
            expect(preview.setAnnotatorViewMode).toHaveBeenCalledWith('annotations');
        });
    });

    describe('showBoundingBoxHighlights()', () => {
        beforeEach(() => {
            preview.viewer = {
                annotator: {
                    setBoundingBoxHighlights: jest.fn(),
                    selectBoundingBoxHighlight: jest.fn(),
                    setViewMode: jest.fn(),
                },
                renderUI: jest.fn(),
            };
            preview.options.enableBoundingBoxHighlights = true;
        });

        test('should do nothing when enableBoundingBoxHighlights is not set', () => {
            preview.options.enableBoundingBoxHighlights = false;
            preview.showBoundingBoxHighlights([{ id: '1' }]);
            expect(preview.viewer.annotator.setBoundingBoxHighlights).not.toHaveBeenCalled();
            expect(preview.viewer.annotator.selectBoundingBoxHighlight).not.toHaveBeenCalled();
        });

        test('should do nothing when given an empty array', () => {
            preview.showBoundingBoxHighlights([]);
            expect(preview.viewer.annotator.setBoundingBoxHighlights).not.toHaveBeenCalled();
            expect(preview.viewer.annotator.selectBoundingBoxHighlight).not.toHaveBeenCalled();
        });

        test('should do nothing when viewer has no annotator', () => {
            preview.viewer = { annotator: null };
            expect(() => preview.showBoundingBoxHighlights([{ id: '1' }])).not.toThrow();
        });

        test('should do nothing when viewer is not available', () => {
            preview.viewer = null;
            expect(() => preview.showBoundingBoxHighlights([{ id: '1' }])).not.toThrow();
        });

        test('should do nothing when annotator lacks setViewMode', () => {
            preview.viewer.annotator = {
                setBoundingBoxHighlights: jest.fn(),
                selectBoundingBoxHighlight: jest.fn(),
            };
            preview.showBoundingBoxHighlights([{ id: '1' }]);
            expect(preview.viewer.annotator.setBoundingBoxHighlights).not.toHaveBeenCalled();
            expect(preview.viewer.annotator.selectBoundingBoxHighlight).not.toHaveBeenCalled();
        });

        test('should do nothing when annotator lacks setBoundingBoxHighlights', () => {
            preview.viewer.annotator = {
                setViewMode: jest.fn(),
                selectBoundingBoxHighlight: jest.fn(),
            };
            preview.showBoundingBoxHighlights([{ id: '1' }]);
            expect(preview.viewer.annotator.selectBoundingBoxHighlight).not.toHaveBeenCalled();
        });

        test('should do nothing when annotator lacks selectBoundingBoxHighlight', () => {
            preview.viewer.annotator = {
                setViewMode: jest.fn(),
                setBoundingBoxHighlights: jest.fn(),
            };
            preview.showBoundingBoxHighlights([{ id: '1' }]);
            expect(preview.viewer.annotator.setBoundingBoxHighlights).not.toHaveBeenCalled();
        });

        test('should do nothing when first bounding box has no id', () => {
            preview.showBoundingBoxHighlights([{ x: 10, y: 20 }]);
            expect(preview.viewer.annotator.setBoundingBoxHighlights).not.toHaveBeenCalled();
            expect(preview.viewer.annotator.selectBoundingBoxHighlight).not.toHaveBeenCalled();
        });

        test('should switch to bounding box view mode', () => {
            preview.showBoundingBoxHighlights([{ id: '1' }]);
            expect(preview.viewer.currentAnnotatorViewMode).toBe('boundingBoxes');
            expect(preview.viewer.annotator.setViewMode).toHaveBeenCalledWith('boundingBoxes');
        });

        test('should set the bounding boxes on the annotator', () => {
            const boxes = [{ id: '1' }, { id: '2' }];
            preview.showBoundingBoxHighlights(boxes);
            expect(preview.viewer.annotator.setBoundingBoxHighlights).toHaveBeenCalledWith(boxes);
        });

        test('should select the first bounding box', () => {
            preview.showBoundingBoxHighlights([{ id: 'first' }, { id: 'second' }]);
            expect(preview.viewer.annotator.selectBoundingBoxHighlight).toHaveBeenCalledWith('first');
        });
    });

    describe('getViewers()', () => {
        test('should add the viewers from the given loaders', () => {
            const textLoader = preview.loaders[0];
            const viewers = textLoader.getViewers();
            preview.loaders = [textLoader];

            const getViewers = preview.getViewers();
            expect(getViewers).toEqual(viewers);
        });
    });

    describe('prefetch()', () => {
        let fileId;
        let token;
        let sharedLink;
        let sharedLinkPassword;
        let loader;
        let viewer;
        let someFile;

        beforeEach(() => {
            fileId = '0';
            token = 'someToken';
            sharedLink = 'someSharedLink';
            sharedLinkPassword = 'someSharedLinkPassword';
            someFile = {};
            loader = {
                determineViewer: () => {},
                determineRepresentation: () => {},
            };
            viewer = {
                CONSTRUCTOR: function constr() {},
            };

            sandbox.stub(file, 'getCachedFile').withArgs(preview.cache, sinon.match.any).returns(someFile);
            sandbox.stub(preview, 'getLoader').withArgs(someFile).returns(loader);
        });

        test('should short circuit if no appropriate viewer is found', () => {
            jest.spyOn(loader, 'determineViewer').mockReturnValue(null);
            sandbox.mock(loader).expects('determineRepresentation').never();
            sandbox.mock(viewer).expects('CONSTRUCTOR').never();
            preview.prefetch({ fileId, token, sharedLink, sharedLinkPassword });
        });

        test('should get the appropriate viewer', () => {
            sandbox
                .mock(loader)
                .expects('determineViewer')
                .withArgs(someFile, undefined, { viewer: {} })
                .returns(viewer);
            preview.options.viewers = { viewer: {} };
            preview.prefetch({ fileId, token, sharedLink, sharedLinkPassword });
        });

        test('should determine representation', () => {
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);
            sandbox.mock(loader).expects('determineRepresentation').withArgs(someFile, viewer);
            preview.prefetch({ fileId, token, sharedLink, sharedLinkPassword });
        });

        test('should set sharedLink and sharedLinkPassword when preload is true', () => {
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);
            jest.spyOn(preview, 'createViewerOptions');

            preview.prefetch({
                fileId,
                token,
                sharedLink,
                sharedLinkPassword,
                preload: true,
                isDocFirstPrefetchEnabled: false,
            });

            expect(preview.createViewerOptions).toHaveBeenCalledWith({
                viewer,
                file: someFile,
                token,
                representation: undefined,
                sharedLink,
                sharedLinkPassword,
                isDocFirstPrefetchEnabled: false,
                docFirstPagesConfig: null,
            });
        });

        test('should prefetch assets, preload, and content if viewer defines a prefetch function and preload is false, but viewer preload option is true', () => {
            viewer = {
                CONSTRUCTOR: function constr() {
                    return {
                        prefetch: sandbox.mock().withArgs({
                            assets: true,
                            preload: true,
                            content: true,
                        }),
                        getViewerOption: sandbox.stub().withArgs('preload').returns(true),
                    };
                },
            };
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);

            preview.prefetch({ fileId, token, sharedLink, sharedLinkPassword, preload: false });
        });

        test('should prefetch assets and content but not preload if viewer defines a prefetch function and preload is false, and viewer preload option is false', () => {
            viewer = {
                CONSTRUCTOR: function constr() {
                    return {
                        prefetch: sandbox.mock().withArgs({
                            assets: true,
                            preload: false,
                            content: true,
                        }),
                        getViewerOption: sandbox.stub().withArgs('preload').returns(false),
                    };
                },
            };
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);

            preview.prefetch({ fileId, token, sharedLink, sharedLinkPassword, preload: false });
        });

        test('should prefetch assets and preload, but not content if viewer defines a prefetch function and preload is true', () => {
            viewer = {
                CONSTRUCTOR: function constr() {
                    return {
                        prefetch: sandbox.mock().withArgs({
                            assets: true,
                            preload: true,
                            content: false,
                        }),
                    };
                },
            };
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);

            preview.prefetch({ fileId, token, sharedLink, sharedLinkPassword, preload: true });
        });

        test.each([true, false])('should resolve to the result of the viewer prefetch, %s', async result => {
            viewer = {
                CONSTRUCTOR: function constr() {
                    return { prefetch: () => Promise.resolve(result) };
                },
            };
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);

            await expect(preview.prefetch({ fileId, token, preload: true })).resolves.toBe(result);
        });

        test('should resolve to undefined if the viewer prefetch does not report a result', async () => {
            viewer = {
                CONSTRUCTOR: function constr() {
                    return { prefetch: () => undefined };
                },
            };
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);

            await expect(preview.prefetch({ fileId, token, preload: true })).resolves.toBeUndefined();
        });

        test('should resolve to undefined if the viewer has no prefetch function', async () => {
            jest.spyOn(loader, 'determineViewer').mockReturnValue(viewer);

            await expect(preview.prefetch({ fileId, token, preload: true })).resolves.toBeUndefined();
        });

        test('should resolve to undefined if no appropriate viewer is found', async () => {
            jest.spyOn(loader, 'determineViewer').mockReturnValue(null);

            await expect(preview.prefetch({ fileId, token, preload: true })).resolves.toBeUndefined();
        });

        test('should resolve to undefined if determining the viewer throws', async () => {
            jest.spyOn(console, 'error').mockImplementation();
            jest.spyOn(preview, 'emitPreviewError').mockImplementation();
            jest.spyOn(loader, 'determineViewer').mockImplementation(() => {
                throw new Error('no viewer');
            });

            await expect(preview.prefetch({ fileId, token, preload: true })).resolves.toBeUndefined();
        });
    });

    describe('prefetchViewers()', () => {
        describe('prefetch stubbed', () => {
            let prefetchStub;

            beforeEach(() => {
                prefetchStub = jest.fn();

                /* eslint-disable require-jsdoc */
                const stubViewer = function constr() {
                    return { prefetch: prefetchStub };
                };
                /* eslint-enable require-jsdoc */

                const mockViewers = [
                    {
                        NAME: 'viewer1',
                        CONSTRUCTOR: stubViewer,
                    },
                    {
                        NAME: 'viewer2',
                        CONSTRUCTOR: stubViewer,
                    },
                    {
                        NAME: 'viewer3',
                        CONSTRUCTOR: stubViewer,
                    },
                ];

                stubs.getViewers = jest.spyOn(preview, 'getViewers').mockReturnValue(mockViewers);
            });

            test('should prefetch no viewers if no viewer names are specified', () => {
                preview.prefetchViewers();
                expect(prefetchStub).not.toHaveBeenCalled();
            });

            test('should prefetch only passed in viewers', () => {
                const viewerToPrefetch = preview.getViewers()[0];
                const viewerName = viewerToPrefetch.NAME;

                preview.prefetchViewers([viewerName]);
                expect(prefetchStub).toHaveBeenCalledTimes(1);
                expect(prefetchStub).toHaveBeenCalledWith({
                    assets: true,
                    preload: false,
                    content: false,
                });
            });
        });

        test('should not throw when prefetching the viewers', () => {
            // Get the list of all possible viewers and extract the names
            const PREVIEW_SDK_VIEWERS_TO_PREFETCH = preview.getViewers().map(viewer => viewer.NAME);

            expect(() => preview.prefetchViewers(PREVIEW_SDK_VIEWERS_TO_PREFETCH)).not.toThrow();
        });
    });

    describe('loadViewers()', () => {
        let loadViewerAssetsStub;
        let prefetchStub;

        beforeEach(() => {
            loadViewerAssetsStub = jest.fn();
            prefetchStub = jest.fn();

            /* eslint-disable require-jsdoc */
            const stubViewer = function constr() {
                return { loadViewerAssets: loadViewerAssetsStub };
            };

            const stubViewer2 = function constr() {
                return { prefetch: prefetchStub };
            };
            /* eslint-enable require-jsdoc */

            const mockViewers = [
                {
                    NAME: 'Document',
                    CONSTRUCTOR: stubViewer,
                },
                {
                    NAME: 'MP4',
                    CONSTRUCTOR: stubViewer2,
                },
                {
                    NAME: 'IMAGE',
                    CONSTRUCTOR: stubViewer2,
                },
            ];

            stubs.getViewers = jest.spyOn(preview, 'getViewers').mockReturnValue(mockViewers);
        });

        test('should load the viewers', () => {
            preview.loadViewers(['Document', 'MP4', 'IMAGE']);
            expect(loadViewerAssetsStub).toHaveBeenCalledTimes(1);
            expect(prefetchStub).not.toHaveBeenCalled();
        });

        test('forwards options to each viewer instance loadViewerAssets', () => {
            const options = { isUseNpmPdfjsEnabled: true };
            preview.loadViewers(['Document', 'MP4', 'IMAGE'], options);
            expect(loadViewerAssetsStub).toHaveBeenCalledWith(options);
        });
    });

    describe('disableViewers()', () => {
        beforeEach(() => {
            preview.disabledViewers = {};
        });

        test('should disable each viewer passed in', () => {
            const viewersToDisable = { text: 'viewer', csv: 'viewer', excel: 'viewer' };

            preview.disableViewers(Object.keys(viewersToDisable));
            Object.keys(viewersToDisable).forEach(viewer => {
                expect(preview.disabledViewers[viewer]).toBe(1);
            });
        });

        test('should disable only one viewer if only one is passed in', () => {
            const viewerToDisable = 'text';

            preview.disableViewers(viewerToDisable);
            expect(preview.disabledViewers.text).toBe(1);
        });
    });

    describe('enableViewers()', () => {
        test('should enable an array of passed in viewers', () => {
            const viewersToEnable = { text: 'viewer', csv: 'viewer', excel: 'viewer' };

            preview.disableViewers(Object.keys(viewersToEnable));
            preview.enableViewers(Object.keys(viewersToEnable));
            expect(preview.disabledViewers).toEqual({ Office: 1 });
        });

        test('should enable a single viewer that is passed in', () => {
            const viewersToEnable = { text: 'viewer', csv: 'viewer', excel: 'viewer' };

            preview.disableViewers(Object.keys(viewersToEnable));
            preview.enableViewers('text');
            expect(preview.disabledViewers.text).toBeUndefined();
            expect(preview.disabledViewers.csv).toBe(1);
        });
    });

    describe('disableHotkeys()', () => {
        test('should turn off hot keys in the options', () => {
            preview.disableHotkeys();
            expect(preview.options.useHotkeys).toBe(false);
        });
    });

    describe('enableHotkeys()', () => {
        test('should turn on hot keys in the options', () => {
            preview.enableHotkeys();
            expect(preview.options.useHotkeys).toBe(true);
        });
    });

    describe('resize()', () => {
        test('should resize if the viewer exists', () => {
            preview.viewer = {
                resize: jest.fn(),
            };

            preview.resize();
            expect(preview.viewer.resize).toHaveBeenCalled();
        });
    });

    describe('print()', () => {
        beforeEach(() => {
            stubs.canDownload = jest.spyOn(file, 'canDownload');
            stubs.checkFeature = jest.spyOn(file, 'checkFeature');
            preview.viewer = {
                print: jest.fn(),
            };
        });

        test('should print if file can be downloaded and feature exists', () => {
            stubs.canDownload.mockReturnValue(true);
            stubs.checkFeature.mockReturnValue(true);

            preview.print();
            expect(preview.viewer.print).toHaveBeenCalled();
        });

        test('should not print if feature does not exist', () => {
            stubs.canDownload.mockReturnValue(true);
            stubs.checkFeature.mockReturnValue(false);

            preview.print();
            expect(preview.viewer.print).not.toHaveBeenCalled();
        });

        test('should not print if file cannot be downloaded', () => {
            stubs.canDownload.mockReturnValue(false);
            stubs.checkFeature.mockReturnValue(false);

            preview.print();
            expect(preview.viewer.print).not.toHaveBeenCalled();
        });
    });

    describe('canPrint()', () => {
        beforeEach(() => {
            stubs.canDownload = jest.spyOn(file, 'canDownload');
            stubs.checkFeature = jest.spyOn(file, 'checkFeature');
        });

        test('should return true is file is downloadable and has printing feature', () => {
            stubs.canDownload.mockReturnValue(true);
            stubs.checkFeature.mockReturnValue(true);

            expect(preview.canPrint()).toBe(true);
        });

        test('should return false is file is not downloadable and has printing feature', () => {
            stubs.canDownload.mockReturnValue(false);
            stubs.checkFeature.mockReturnValue(true);

            expect(preview.canPrint()).toBe(false);
        });

        test('should return false is file is downloadable and but does not have printing feature', () => {
            stubs.canDownload.mockReturnValue(true);
            stubs.checkFeature.mockReturnValue(false);

            expect(preview.canPrint()).toBe(false);
        });
    });

    describe('download()', () => {
        beforeEach(() => {
            stubs.downloadReachability = new DownloadReachability({});

            stubs.promise = Promise.resolve({
                data: {
                    download_url: 'dl.boxcloud.com',
                },
            });

            preview.ui = {
                showNotification: jest.fn(),
            };
            preview.viewer = {
                getRepresentation: jest.fn(),
                getAssetPath: jest.fn(),
                getLoadStatus: jest.fn(),
                createContentUrlV2: jest.fn(),
                options: {
                    viewer: {
                        ASSET: '',
                    },
                },
            };
            jest.spyOn(preview, 'emit');
            jest.spyOn(file, 'canDownload');
            jest.spyOn(file, 'shouldDownloadWM');
            jest.spyOn(util, 'openUrlInsideIframe');
            jest.spyOn(util, 'appendQueryParams');
            jest.spyOn(DownloadReachability.prototype, 'downloadWithReachabilityCheck');

            jest.spyOn(file, 'getDownloadURL');
            jest.spyOn(preview, 'getRequestHeaders');
            jest.spyOn(Api.prototype, 'get');
        });

        test('should show error notification and not download file if file cannot be downloaded', () => {
            file.canDownload.mockReturnValue(false);
            preview.download();
            expect(preview.ui.showNotification).toHaveBeenCalled();
            expect(util.openUrlInsideIframe).not.toHaveBeenCalled();
        });

        test('should show error notification and not download watermarked file if file should be downloaded as watermarked, but file does not have a previewable representation', () => {
            file.canDownload.mockReturnValue(true);
            file.shouldDownloadWM.mockReturnValue(true);
            preview.viewer.getRepresentation.mockReturnValue({});

            preview.download();

            expect(preview.ui.showNotification).toHaveBeenCalled();
            expect(util.openUrlInsideIframe).not.toHaveBeenCalled();
        });

        test('should download watermarked representation if file should be downloaded as watermarked', () => {
            file.canDownload.mockReturnValue(true);
            file.shouldDownloadWM.mockReturnValue(true);

            const template = 'someTemplate';
            const representation = {
                content: {
                    url_template: template,
                },
            };
            const url = 'someurl';
            const blobUrl = 'blob:http://localhost/watermarked';
            const blob = new Blob(['wm']);
            const click = jest.fn();
            const realCreateElement = document.createElement.bind(document);
            let anchor;

            preview.file = { name: 'watermarked.jpg' };
            preview.viewer.getRepresentation.mockReturnValue(representation);
            preview.viewer.getAssetPath.mockReturnValue('1.jpg');
            preview.viewer.createContentUrlV2.mockReturnValue(url);
            preview.getRequestHeaders.mockReturnValue({ Authorization: 'Bearer token' });
            util.appendQueryParams.mockReturnValue(url);
            Api.prototype.get.mockResolvedValue(blob);
            jest.spyOn(URL, 'createObjectURL').mockReturnValue(blobUrl);
            jest.spyOn(URL, 'revokeObjectURL');
            jest.spyOn(document, 'createElement').mockImplementation(tagName => {
                const el = realCreateElement(tagName);
                if (tagName === 'a') {
                    anchor = el;
                    el.click = click;
                }
                return el;
            });

            preview.download();

            expect(util.appendQueryParams).toHaveBeenCalledWith(url, {
                response_content_disposition_type: 'attachment',
            });

            return Promise.resolve().then(() => {
                expect(Api.prototype.get).toHaveBeenCalledWith(url, {
                    type: 'blob',
                    headers: { Authorization: 'Bearer token' },
                });
                expect(click).toHaveBeenCalled();
                expect(anchor.download).toBe('watermarked.jpg');
                expect(anchor.href).toBe(blobUrl);
                expect(URL.revokeObjectURL).toHaveBeenCalledWith(blobUrl);
                expect(stubs.downloadReachability.downloadWithReachabilityCheck).not.toHaveBeenCalled();
            });
        });

        test('should show a policy error when watermarked download is forbidden', () => {
            file.canDownload.mockReturnValue(true);
            file.shouldDownloadWM.mockReturnValue(true);
            preview.viewer.getRepresentation.mockReturnValue({
                content: { url_template: 'someTemplate' },
            });
            preview.viewer.getAssetPath.mockReturnValue('1.jpg');
            preview.viewer.createContentUrlV2.mockReturnValue('someurl');
            util.appendQueryParams.mockReturnValue('someurl');
            preview.getRequestHeaders.mockReturnValue({ Authorization: 'Bearer token' });
            Api.prototype.get.mockRejectedValue({
                response: { data: { code: 'forbidden_by_policy' } },
            });

            preview.download();

            return Promise.resolve()
                .then(() => Promise.resolve())
                .then(() => {
                    expect(preview.ui.showNotification).toHaveBeenCalledWith(
                        __('notification_cannot_download_due_to_policy'),
                        null,
                        false,
                        'error',
                    );
                    expect(stubs.downloadReachability.downloadWithReachabilityCheck).not.toHaveBeenCalled();
                });
        });

        test('should download original file if file should not be downloaded as watermarked', () => {
            file.canDownload.mockReturnValue(true);
            file.shouldDownloadWM.mockReturnValue(false);

            const url = 'someurl';
            util.appendQueryParams.mockReturnValue(url);

            const promise = Promise.resolve({
                download_url: url,
            });

            stubs.api.get.mockReturnValue(promise);

            preview.download();

            return promise.then(() => {
                expect(stubs.downloadReachability.downloadWithReachabilityCheck).toHaveBeenCalledWith(url);
            });
        });

        test.each`
            description                    | errorData                          | message
            ${'a generic forbidden error'} | ${{}}                              | ${'notification_cannot_download'}
            ${'an access policy error'}    | ${{ code: 'forbidden_by_policy' }} | ${'notification_cannot_download_due_to_policy'}
        `(
            'should show the matching notification when the original download URL request fails with $description',
            async ({ errorData, message }) => {
                file.canDownload.mockReturnValue(true);
                file.shouldDownloadWM.mockReturnValue(false);
                util.appendQueryParams.mockReturnValue('someurl');
                stubs.api.get.mockRejectedValue({ response: { status: 403, data: errorData } });

                preview.download();
                await new Promise(resolve => {
                    setTimeout(resolve);
                });

                expect(preview.ui.showNotification).toHaveBeenCalledWith(__(message), null, false, 'error');
                expect(stubs.downloadReachability.downloadWithReachabilityCheck).not.toHaveBeenCalled();
            },
        );

        test('should emit the download attempted metric', () => {
            file.canDownload.mockReturnValue(true);
            file.shouldDownloadWM.mockReturnValue(false);
            const url = 'someurl';
            util.appendQueryParams.mockReturnValue(url);

            stubs.api.get.mockResolvedValue({
                download_url: url,
            });

            preview.download();
            expect(preview.emit).toHaveBeenCalledWith('preview_metric', expect.any(Object));
        });
    });

    describe('updateToken()', () => {
        beforeEach(() => {
            jest.spyOn(preview, 'reload');
        });

        test('should update token in options with the passed in string or function', () => {
            const newToken = 'daredevil';
            preview.updateToken(newToken, false);
            expect(preview.previewOptions.token).toBe(newToken);
        });

        test('should reload preview by default', () => {
            preview.file = { id: '1' };
            jest.spyOn(preview, 'load');
            preview.updateToken('DownloadReachability-strange');
            expect(preview.reload).toHaveBeenCalled();
        });

        test('should not reload preview if reload is false', () => {
            preview.file = { id: '123' };
            jest.spyOn(preview, 'load');
            preview.updateToken('nick-fury', false);
            expect(preview.reload).not.toHaveBeenCalled();
        });
    });

    describe('load()', () => {
        beforeEach(() => {
            stubs.tokens = {
                0: 'file0',
            };
            stubs.file = {
                id: '123',
                permissions: {},
                shared_link: null,
                sha1: 'sha1',
                file_version: {},
                name: 'blah',
                size: 123,
                extension: 'pdf',
                representations: {
                    entries: [],
                },
                watermark_info: {},
                authenticated_download_url: 'url',
                is_download_available: true,
            };

            stubs.promise = Promise.resolve({
                token: 'token',
            });

            stubs.getTokens = jest.spyOn(tokens, 'default').mockReturnValue(stubs.promise);
            stubs.handleTokenResponse = jest.spyOn(preview, 'handleTokenResponse').mockImplementation();
            stubs.apiAddRequestInterceptor = jest.spyOn(Api.prototype, 'addRequestInterceptor');
            stubs.apiAddResponseInterceptor = jest.spyOn(Api.prototype, 'addResponseInterceptor');

            stubs.get = jest.spyOn(preview.cache, 'get');
            stubs.destroy = jest.spyOn(preview, 'destroy');

            stubs.getCachedFile = jest.spyOn(file, 'getCachedFile');

            preview.fileVersions = {};
        });

        test('should cleanup any existing viewer', () => {
            preview.load('0');
            expect(stubs.destroy).toHaveBeenCalled();
        });

        test('should drop an image held for the same file', () => {
            preview.load('0');
            expect(dropHeldImage).toHaveBeenCalledWith('0');
        });

        test('should set the preview to open, and initialize the performance logger', () => {
            jest.spyOn(Browser, 'getBrowserInfo');
            preview.load('0');
            expect(preview.open).toBe(true);
            expect(preview.logger).toBeDefined();
            expect(Browser.getBrowserInfo).not.toHaveBeenCalled(); // cached from preview constructor
        });

        test('should fetch file from cache using file ID as key if file version ID is not in options', () => {
            const fileId = '123';
            preview.load(fileId);
            expect(file.getCachedFile).toHaveBeenCalledWith(preview.cache, { fileId });
        });

        test('should fetch file from cache and convert file id to string when file id passed as a number', () => {
            const fileId = 123;
            preview.load(fileId);
            expect(file.getCachedFile).toHaveBeenCalledWith(preview.cache, { fileId: fileId.toString() });
        });

        test('should fetch file from cache using file version ID as key if file version ID is in options', () => {
            const fileId = '123';
            const fileVersionId = '1234';

            sandbox.stub(preview, 'getFileOption').withArgs(fileId, 'fileVersionId').returns(fileVersionId);
            preview.load(fileId);

            expect(file.getCachedFile).toHaveBeenCalledWith(preview.cache, { fileVersionId });
        });

        test('should clear the retry timeout', () => {
            preview.load('0');
            expect(preview.retryTimeout).toBeUndefined();
        });

        test('should load preview when a well-formed file object is passed and server update should be skipped', () => {
            preview.options.skipServerUpdate = true;

            preview.load(stubs.file);
            expect(stubs.handleTokenResponse).toHaveBeenCalledWith({});
            expect(stubs.getTokens).not.toHaveBeenCalled();
        });

        test('should set the retry count if we are retrying by file ID', () => {
            preview.retryCount = 0;
            preview.file.id = '0';

            preview.load('0');
            expect(preview.retryCount).toBe(1);

            preview.file = undefined;

            preview.load('0');
            expect(preview.retryCount).toBe(0);
        });

        test('should set the retry count if we are retrying by file version ID', () => {
            preview.retryCount = 0;

            // The current file we are attempting to preview has file version '1234'
            preview.file.file_version = {
                id: '1234',
            };

            // Calling load() with file version ID '1234'
            stubs.getFileVersionId = sandbox
                .stub(preview, 'getFileOption')
                .withArgs(sinon.match.any, 'fileVersionId')
                .returns('1234');
            preview.load('0');

            expect(preview.retryCount).toBe(1);

            // Calling load() with file version ID '12345'
            stubs.getFileVersionId.returns('12345');
            preview.load('0');

            expect(preview.retryCount).toBe(0);
        });

        test('should throw an error if incompatible file object is passed in', () => {
            const invalidFile = {
                not: 'the',
                right: 'fields',
            };

            expect(preview.load.bind(preview, invalidFile)).toThrowError(PreviewError);
        });

        test('should start a timer for the total preview load time, for the file', () => {
            const id = 'my_file_id';
            const tag = Timer.createTag(id, LOAD_METRIC.previewLoadTime);

            preview.load({ id });

            const timer = Timer.get(tag);

            expect(timer).toBeDefined();
            expect(timer.start).toBeDefined();
        });

        describe('first render timing', () => {
            beforeEach(() => {
                Timer.reset(Timer.createTag(stubs.file.id, FIRST_RENDER_METRIC));
            });

            afterEach(() => {
                Timer.reset(Timer.createTag(stubs.file.id, FIRST_RENDER_METRIC));
            });

            test('should emit first render time again when reopening a cached file', () => {
                const emitMetric = jest.fn();
                const now = jest.spyOn(global.performance, 'now').mockReturnValue(100);
                stubs.getCachedFile.mockReturnValue(stubs.file);

                preview.load(stubs.file.id);
                preview.viewer = new BaseViewer({ file: preview.file });
                preview.viewer.on(VIEWER_EVENT.metric, emitMetric);
                now.mockReturnValue(150);
                preview.viewer.emitFirstRenderMetric();
                preview.viewer.emitFirstRenderMetric();

                expect(emitMetric).toHaveBeenCalledTimes(1);
                expect(emitMetric).toHaveBeenLastCalledWith({ event: LOAD_METRIC.firstRenderTime, data: 50 });

                preview.destroy();
                now.mockReturnValue(300);
                preview.load(stubs.file.id);
                preview.viewer = new BaseViewer({ file: preview.file });
                preview.viewer.on(VIEWER_EVENT.metric, emitMetric);
                now.mockReturnValue(325);
                preview.viewer.emitFirstRenderMetric();
                preview.viewer.emitFirstRenderMetric();

                expect(emitMetric).toHaveBeenCalledTimes(2);
                expect(emitMetric).toHaveBeenLastCalledWith({ event: LOAD_METRIC.firstRenderTime, data: 25 });
            });

            test('should measure first render from reopening after a close before rendering', () => {
                const now = jest.spyOn(global.performance, 'now').mockReturnValue(100);

                preview.load(stubs.file.id);
                preview.destroy();

                now.mockReturnValue(300);
                preview.load(stubs.file.id);
                preview.viewer = new BaseViewer({ file: preview.file });
                const emitMetric = jest.spyOn(preview.viewer, 'emitMetric');
                now.mockReturnValue(325);
                preview.viewer.emitFirstRenderMetric();

                expect(emitMetric).toHaveBeenCalledWith(LOAD_METRIC.firstRenderTime, 25);
            });
        });

        test('should get the tokens when file id is available', () => {
            preview.previewOptions.token = 'token';

            preview.load({ id: '123' });
            return stubs.promise.then(() => {
                expect(stubs.getTokens).toHaveBeenCalledWith('123', 'token');
                expect(stubs.handleTokenResponse).toHaveBeenCalled();
            });
        });

        test('should get the tokens and either handle the response or error', () => {
            preview.previewOptions.token = 'token';

            preview.load('0');
            return stubs.promise.then(() => {
                expect(stubs.getTokens).toHaveBeenCalledWith('0', 'token');
                expect(stubs.handleTokenResponse).toHaveBeenCalled();
            });
        });

        test('should ignore stale getTokens rejections after a newer load starts', async () => {
            let rejectFirst;
            const firstTokenPromise = new Promise((_, reject) => {
                rejectFirst = reject;
            });
            stubs.getTokens.mockReturnValueOnce(firstTokenPromise).mockReturnValueOnce(Promise.resolve({ 2: 'token-b' }));
            stubs.handleFetchError = jest.spyOn(preview, 'handleFetchError').mockImplementation();
            preview.previewOptions.token = 'token';

            preview.load('1');
            preview.load('2');

            rejectFirst(new Error('stale token failure'));
            await flushPromises();

            expect(stubs.handleFetchError).not.toHaveBeenCalled();
            expect(stubs.handleTokenResponse).toHaveBeenCalledTimes(1);
            expect(stubs.handleTokenResponse).toHaveBeenCalledWith({ 2: 'token-b' });
        });

        test('should load response interceptor if an option', () => {
            preview.options.responseInterceptor = jest.fn();

            preview.load('0');
            expect(stubs.apiAddResponseInterceptor).toHaveBeenCalled();
        });

        test('should load request interceptor if an option', () => {
            preview.options.requestInterceptor = jest.fn();

            preview.load('0');
            expect(stubs.apiAddRequestInterceptor).toHaveBeenCalled();
        });
    });

    describe('handleTokenResponse()', () => {
        beforeEach(() => {
            stubs.cacheFile = jest.spyOn(file, 'cacheFile');
            stubs.checkFileValid = jest.spyOn(file, 'checkFileValid');
            stubs.checkPermission = jest.spyOn(file, 'checkPermission');
            stubs.loadFromCache = jest.spyOn(preview, 'loadFromCache').mockImplementation();
            stubs.loadFromServer = jest.spyOn(preview, 'loadFromServer').mockImplementation();
            stubs.setupUI = jest.spyOn(preview, 'setupUI');
            stubs.ui = jest.spyOn(preview.ui, 'isSetup');
        });

        test('should set the token option', () => {
            preview.retryCount = 0;
            const TOKEN = 'bar';
            const FILE_ID = '123';
            preview.file = {
                id: FILE_ID,
            };
            preview.handleTokenResponse({
                [FILE_ID]: TOKEN,
            });

            expect(preview.options.token).toBe(TOKEN);
        });

        test('should setup UI', () => {
            preview.handleTokenResponse({});
            expect(stubs.setupUI).toHaveBeenCalled();
        });

        test('should load from cache if the file is valid', () => {
            stubs.checkFileValid.mockReturnValue(true);

            preview.handleTokenResponse({});
            expect(stubs.cacheFile).toHaveBeenCalledWith(preview.cache, preview.file);
            expect(stubs.loadFromCache).toHaveBeenCalled();
            expect(stubs.loadFromServer).not.toHaveBeenCalled();
        });

        test('should load from the server on a cache miss', () => {
            stubs.checkFileValid.mockReturnValue(false);

            preview.handleTokenResponse({});
            expect(stubs.loadFromCache).not.toHaveBeenCalled();
            expect(stubs.loadFromServer).toHaveBeenCalled();
        });

        test('should setup UI if ui is not setup', () => {
            stubs.ui.mockReturnValue(false);
            preview.handleTokenResponse({});
            expect(stubs.setupUI).toHaveBeenCalled();
        });

        test('should setup UI if not retrying', () => {
            stubs.ui.mockReturnValue(true);
            preview.retryCount = 0;
            preview.handleTokenResponse({});
            expect(stubs.setupUI).toHaveBeenCalled();
        });

        test('should not setup UI if UI is setup and is retrying', () => {
            stubs.ui.mockReturnValue(true);
            preview.retryCount = 1;
            preview.handleTokenResponse({});
            expect(stubs.setupUI).not.toHaveBeenCalled();
        });
    });

    describe('setupUI', () => {
        test('should setup the shell, update navigation, and show loading/start progress', () => {
            const previewUIMock = sandbox.mock(preview.ui);
            previewUIMock.expects('setup');
            previewUIMock.expects('showLoadingIcon');
            previewUIMock.expects('showLoadingIndicator');
            previewUIMock.expects('showNavigation');
            previewUIMock.expects('setupNotification');

            preview.setupUI();
        });

        test('should show the version banner after setting up the shell when comparing with version info', () => {
            jest.spyOn(preview.ui, 'setup').mockReturnValue(containerEl);
            jest.spyOn(preview.ui, 'setupNotification').mockImplementation();
            jest.spyOn(preview.ui, 'showLoadingIcon').mockImplementation();
            jest.spyOn(preview.ui, 'showLoadingIndicator').mockImplementation();
            jest.spyOn(preview.ui, 'showNavigation').mockImplementation();
            preview.options = {
                isComparing: true,
                comparisonBanner: { currentFileVersion: { version_number: 12 } },
            };

            preview.setupUI();

            expect(preview.comparisonBannerRoot).toBeDefined();
        });
    });

    describe('comparison banner', () => {
        const currentFileVersion = { version_number: 12, modified_by: { name: 'Emily Huang' } };
        const previousFileVersion = { version_number: 11, modified_by: { name: 'Jordan Lee' } };
        let render;

        beforeEach(() => {
            render = jest.fn();
            jest.spyOn(ComparisonBannerRoot.prototype, 'render').mockImplementation(render);
            jest.spyOn(ComparisonBannerRoot.prototype, 'destroy').mockImplementation();
            preview.options = { comparisonBanner: { currentFileVersion, previousFileVersion } };
        });

        describe('updateComparisonBanner()', () => {
            test('should not show a banner when not comparing', () => {
                preview.updateComparisonBanner();

                expect(preview.comparisonBannerRoot).toBeUndefined();
                expect(render).not.toHaveBeenCalled();
            });

            test('should not show a banner before the container exists', () => {
                preview.container = undefined;
                preview.options.isComparing = true;

                preview.updateComparisonBanner();

                expect(preview.comparisonBannerRoot).toBeUndefined();
            });

            test('should show the current version in the current pane', () => {
                preview.options.isComparing = true;

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(currentFileVersion, {
                    isComparedPreview: false,
                    isOnDark: false,
                    locale: 'en-US',
                    menuContainer: containerEl,
                    onCloseComparison: undefined,
                    onDelete: undefined,
                    onDownload: undefined,
                    onMakeCurrent: undefined,
                    onOpenFullPreview: undefined,
                });
            });

            test('should show the previous version in the compared pane', () => {
                preview.options.isComparing = true;
                preview.options.isComparedPreview = true;

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(previousFileVersion, {
                    isComparedPreview: true,
                    isOnDark: false,
                    locale: 'en-US',
                    menuContainer: containerEl,
                    onCloseComparison: undefined,
                    onDelete: undefined,
                    onDownload: undefined,
                    onMakeCurrent: undefined,
                    onOpenFullPreview: undefined,
                });
            });

            test('should reuse the banner when updated again', () => {
                preview.options.isComparing = true;

                preview.updateComparisonBanner();
                const { comparisonBannerRoot } = preview;
                preview.updateComparisonBanner();

                expect(preview.comparisonBannerRoot).toBe(comparisonBannerRoot);
                expect(render).toHaveBeenCalledTimes(2);
            });

            test.each`
                name      | isAudioPlayerV2 | isOnDark
                ${'MP4'}  | ${undefined}    | ${true}
                ${'Dash'} | ${undefined}    | ${true}
                ${'MP3'}  | ${true}         | ${true}
                ${'MP3'}  | ${false}        | ${false}
                ${'Text'} | ${undefined}    | ${false}
            `(
                'should pass isOnDark=$isOnDark for the $name viewer (audio v2: $isAudioPlayerV2)',
                ({ name, isAudioPlayerV2, isOnDark }) => {
                    preview.options.isComparing = true;
                    preview.viewer = { options: { viewer: { NAME: name } }, isAudioPlayerV2 };

                    preview.updateComparisonBanner();

                    expect(render).toHaveBeenCalledWith(currentFileVersion, expect.objectContaining({ isOnDark }));
                },
            );

            test('should not pass isOnDark before a viewer exists', () => {
                preview.options.isComparing = true;
                preview.viewer = undefined;

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(currentFileVersion, expect.objectContaining({ isOnDark: false }));
            });

            test('should still mount when version info is missing (banner renders null)', () => {
                preview.options.isComparing = true;
                preview.options.comparisonBanner = {};

                preview.updateComparisonBanner();

                expect(preview.comparisonBannerRoot).toBeDefined();
                expect(render).toHaveBeenCalledWith(undefined, {
                    isComparedPreview: false,
                    isOnDark: false,
                    locale: 'en-US',
                    menuContainer: containerEl,
                    onCloseComparison: undefined,
                    onDelete: undefined,
                    onDownload: undefined,
                    onMakeCurrent: undefined,
                    onOpenFullPreview: undefined,
                });
            });

            test('should not download from Preview when the banner has no download handler', () => {
                preview.options.isComparing = true;
                preview.options.isComparedPreview = true;

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    previousFileVersion,
                    expect.objectContaining({ onDownload: undefined }),
                );
            });

            test('should pass the host close handler on the compared pane', () => {
                const onCloseComparison = jest.fn();
                preview.options.isComparing = true;
                preview.options.isComparedPreview = true;
                preview.options.comparisonBanner = { ...preview.options.comparisonBanner, onCloseComparison };

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    previousFileVersion,
                    expect.objectContaining({ onCloseComparison }),
                );
            });

            test('should not pass the host close handler on the current pane', () => {
                const onCloseComparison = jest.fn();
                preview.options.isComparing = true;
                preview.options.comparisonBanner = { ...preview.options.comparisonBanner, onCloseComparison };

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    currentFileVersion,
                    expect.objectContaining({ onCloseComparison: undefined }),
                );
            });

            test('should pass the host open-full-preview handler on the compared pane', () => {
                const onOpenFullPreview = jest.fn();
                preview.options.isComparing = true;
                preview.options.isComparedPreview = true;
                preview.options.comparisonBanner = { ...preview.options.comparisonBanner, onOpenFullPreview };

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    previousFileVersion,
                    expect.objectContaining({ onOpenFullPreview }),
                );
            });

            test('should pass version actions from comparisonBanner on the compared pane', () => {
                const onDelete = jest.fn();
                const onDownload = jest.fn();
                const onMakeCurrent = jest.fn();
                preview.options.isComparing = true;
                preview.options.isComparedPreview = true;
                preview.options.comparisonBanner = {
                    ...preview.options.comparisonBanner,
                    onDelete,
                    onDownload,
                    onMakeCurrent,
                };

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    previousFileVersion,
                    expect.objectContaining({ onDelete, onDownload, onMakeCurrent }),
                );
            });

            test('should not pass version actions on the current pane', () => {
                const onDelete = jest.fn();
                const onDownload = jest.fn();
                const onMakeCurrent = jest.fn();
                preview.options.isComparing = true;
                preview.options.comparisonBanner = {
                    ...preview.options.comparisonBanner,
                    onDelete,
                    onDownload,
                    onMakeCurrent,
                };

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    currentFileVersion,
                    expect.objectContaining({
                        onDelete: undefined,
                        onDownload: undefined,
                        onMakeCurrent: undefined,
                    }),
                );
            });

            test('should not pass the host open-full-preview handler on the current pane', () => {
                const onOpenFullPreview = jest.fn();
                preview.options.isComparing = true;
                preview.options.comparisonBanner = { ...preview.options.comparisonBanner, onOpenFullPreview };

                preview.updateComparisonBanner();

                expect(render).toHaveBeenCalledWith(
                    currentFileVersion,
                    expect.objectContaining({ onOpenFullPreview: undefined }),
                );
            });
        });

        describe('setComparisonMode()', () => {
            test('should show the banner when comparison starts', () => {
                preview.setComparisonMode({ isComparing: true });

                expect(preview.options.isComparing).toBe(true);
                expect(preview.comparisonBannerRoot).toBeDefined();
                expect(render).toHaveBeenCalledWith(currentFileVersion, expect.any(Object));
            });

            test('should treat a compared preview as comparing', () => {
                preview.setComparisonMode({ isComparedPreview: true });

                expect(preview.options.isComparing).toBe(true);
                expect(preview.options.isComparedPreview).toBe(true);
                expect(render).toHaveBeenCalledWith(
                    previousFileVersion,
                    expect.objectContaining({ isComparedPreview: true }),
                );
            });

            test('should not clear isComparedPreview when only isComparing is passed', () => {
                preview.setComparisonMode({ isComparing: true, isComparedPreview: true });
                render.mockClear();

                preview.setComparisonMode({ isComparing: true });

                expect(preview.options.isComparedPreview).toBe(true);
                expect(preview.options.isComparing).toBe(true);
                expect(render).toHaveBeenCalledWith(
                    previousFileVersion,
                    expect.objectContaining({ isComparedPreview: true }),
                );
            });

            test('should remove the banner when comparison ends', () => {
                preview.setComparisonMode({ isComparing: true });
                preview.setComparisonMode({ isComparing: false, isComparedPreview: false });

                expect(ComparisonBannerRoot.prototype.destroy).toHaveBeenCalled();
                expect(preview.comparisonBannerRoot).toBeUndefined();
            });
        });

        describe('destroyComparisonBanner()', () => {
            test('should do nothing without a banner', () => {
                expect(() => preview.destroyComparisonBanner()).not.toThrow();
            });

            test('should survive destroy() so same-file retries that skip setupUI keep the banner', () => {
                preview.setComparisonMode({ isComparing: true });
                const { comparisonBannerRoot } = preview;

                preview.destroy();

                expect(ComparisonBannerRoot.prototype.destroy).not.toHaveBeenCalled();
                expect(preview.comparisonBannerRoot).toBe(comparisonBannerRoot);
            });

            test('should be invoked by hide() before the shell is cleaned up', () => {
                preview.setComparisonMode({ isComparing: true });
                jest.spyOn(preview, 'destroy').mockImplementation();
                jest.spyOn(preview.ui, 'cleanup').mockImplementation();

                preview.hide();

                expect(ComparisonBannerRoot.prototype.destroy).toHaveBeenCalled();
                expect(preview.comparisonBannerRoot).toBeUndefined();
                expect(preview.ui.cleanup).toHaveBeenCalled();
            });
        });
    });

    describe('parseOptions()', () => {
        beforeEach(() => {
            stubs.sharedLink = 'www.app.box.com/shared';
            stubs.sharedLinkPassword = 'password';
            stubs.apiHost = 'endpoint/';
            stubs.appHost = 'https://host.app.box.com';
            stubs.header = 'dark';
            stubs.logoUrl = 'www.app.box.com/logo';
            stubs.collection = ['file0', 'file1'];
            stubs.loaders = ['customloader'];
            preview.previewOptions = {
                container: containerEl,
                sharedLink: stubs.sharedLink,
                sharedLinkPassword: stubs.sharedLinkPassword,
                apiHost: stubs.apiHost,
                appHost: stubs.appHost,
                features,
                header: stubs.header,
                logoUrl: stubs.logoUrl,
                showDownload: true,
                showAnnotations: true,
                fixDependencies: true,
                collection: stubs.collection,
                loaders: stubs.loaders,
                enableThumbnailsSidebar: true,
            };

            stubs.assign = jest.spyOn(Object, 'assign');
            stubs.disableViewers = jest.spyOn(preview, 'disableViewers');
            stubs.enableViewers = jest.spyOn(preview, 'enableViewers');

            preview.file = {
                id: 0,
            };
        });

        test('should set the container', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.container).toBe(containerEl);
        });

        test('should parse the version comparison options', () => {
            const comparisonBanner = { currentFileVersion: { version_number: 2 } };

            preview.parseOptions({ ...preview.previewOptions, comparisonBanner, isComparing: true });
            expect(preview.options.comparisonBanner).toBe(comparisonBanner);
            expect(preview.options.isComparing).toBe(true);
            expect(preview.options.isComparedPreview).toBe(false);

            preview.parseOptions({ ...preview.previewOptions, isComparedPreview: true });
            expect(preview.options.isComparing).toBe(true);
            expect(preview.options.isComparedPreview).toBe(true);

            preview.parseOptions(preview.previewOptions);
            expect(preview.options.comparisonBanner).toEqual({});
            expect(preview.options.isComparing).toBe(false);
            expect(preview.options.isComparedPreview).toBe(false);
        });

        test('should set shared link and shared link password', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.sharedLink).toBe(stubs.sharedLink);
            expect(preview.options.sharedLinkPassword).toBe(stubs.sharedLinkPassword);
        });

        test('should save a reference to the api host', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.apiHost).toBe('endpoint');

            // Check default
            preview.previewOptions.apiHost = undefined;
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.apiHost).toBe('https://api.box.com');
        });

        test('should save a reference to the app host', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.appHost).toBe(stubs.appHost);

            // Check default
            preview.previewOptions.appHost = undefined;
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.appHost).toBe('https://app.box.com');
        });

        test('should set whether to show the header or a custom logo', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.header).toBe(stubs.header);
            expect(preview.options.logoUrl).toBe(stubs.logoUrl);

            preview.previewOptions.header = undefined;
            preview.previewOptions.logoUrl = undefined;

            preview.parseOptions(preview.previewOptions);
            expect(preview.options.header).toBe('light');
            expect(preview.options.logoUrl).toBe('');
        });

        test('should set whether to show a download link or annotations', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.showDownload).toBe(true);
            expect(preview.options.showAnnotations).toBe(true);
        });

        test('should set whether to show loading indicators', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.showLoading).toBe(true);

            preview.previewOptions.showLoading = false;
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.showLoading).toBe(false);
        });

        test('should set whether to skip load from the server and any server updates', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.skipServerUpdate).toBe(false);

            preview.previewOptions.skipServerUpdate = true;
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.skipServerUpdate).toBe(true);
        });

        test('should set whether to fix dependencies', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.fixDependencies).toBe(true);
        });

        test('should allow auto focussing by default', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.autoFocus).toBe(true);
        });

        test('should not allow auto focussing when told not to', () => {
            preview.parseOptions({ ...preview.previewOptions, autoFocus: false });
            expect(preview.options.autoFocus).toBe(false);
        });

        test('should add user created loaders before standard loaders', () => {
            const expectedLoaders = stubs.loaders.concat(loaders);

            preview.parseOptions(preview.previewOptions);
            expect(preview.loaders).toEqual(expectedLoaders);
            expect(preview.loaders[0]).toEqual(expectedLoaders[0]);
        });

        test('should disable any specified viewers, otherwise enable', () => {
            preview.previewOptions.viewers = {
                Office: {
                    disabled: true,
                },
                text: {
                    disabled: false,
                },
            };

            preview.parseOptions(preview.previewOptions);
            expect(stubs.disableViewers).toHaveBeenCalledWith('Office');
            expect(stubs.enableViewers).toHaveBeenCalledWith('text');
        });

        test('should set whether to enable thumbnails sidebar', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.enableThumbnailsSidebar).toBe(true);
        });

        test('should set the request interceptor if provided', () => {
            const requestInterceptor = jest.fn();
            preview.previewOptions.requestInterceptor = requestInterceptor;
            preview.parseOptions(preview.previewOptions);

            expect(preview.options.requestInterceptor).toBe(requestInterceptor);
        });

        test('should set the response interceptor if provided', () => {
            const responseInterceptor = jest.fn();
            preview.previewOptions.responseInterceptor = responseInterceptor;
            preview.parseOptions(preview.previewOptions);

            expect(preview.options.responseInterceptor).toBe(responseInterceptor);
        });

        test('should set features to the Preview options field', () => {
            expect(preview.options.features).toBeUndefined();

            preview.parseOptions(preview.previewOptions);

            expect(preview.options.features).toEqual(features);
        });

        test('should default Preview options features to {} when theres no features passed in', () => {
            expect(preview.options.features).toBeUndefined();

            preview.parseOptions({ ...preview.previewOptions, features: undefined });

            expect(preview.options.features).toEqual({});
        });

        test('should store host-supplied monitoring dimensions', () => {
            preview.parseOptions({
                ...preview.previewOptions,
                accessPattern: 'direct_link',
                previewMode: 'shared_file',
                sharedLinkAuth: 'logged_out',
                preloadStatus: 'hit',
                clientName: 'enduserapp',
            });
            expect(preview.options.accessPattern).toBe('direct_link');
            expect(preview.options.previewMode).toBe('shared_file');
            expect(preview.options.sharedLinkAuth).toBe('logged_out');
            expect(preview.options.preloadStatus).toBe('hit');
            expect(preview.options.clientName).toBe('enduserapp');
        });

        test('should leave monitoring dimensions undefined when host omits them', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.accessPattern).toBeUndefined();
            expect(preview.options.previewMode).toBeUndefined();
            expect(preview.options.sharedLinkAuth).toBeUndefined();
            expect(preview.options.preloadStatus).toBeUndefined();
            expect(preview.options.clientName).toBeUndefined();
        });

        test('should store the annotatorToken resolver for the annotator', () => {
            const annotatorToken = jest.fn();
            preview.parseOptions({ ...preview.previewOptions, annotatorToken });
            expect(preview.options.annotatorToken).toBe(annotatorToken);
        });

        test('should leave annotatorToken undefined when host omits it', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.annotatorToken).toBeUndefined();
        });

        test.each([['some-string'], [{}], [null]])('should throw when annotatorToken is %p', value => {
            expect(() => preview.parseOptions({ ...preview.previewOptions, annotatorToken: value })).toThrow(
                'Bad annotatorToken!',
            );
        });

        test('should merge options.location into this.location', () => {
            preview.location = { baseURI: 'preserved/' };
            preview.parseOptions({
                ...preview.previewOptions,
                location: { staticBaseURI: 'static/', locale: 'en-US', version: '1.2.3' },
            });
            expect(preview.location).toEqual({
                baseURI: 'preserved/',
                staticBaseURI: 'static/',
                locale: 'en-US',
                version: '1.2.3',
            });
        });

        test('should leave this.location unchanged when options.location is omitted', () => {
            preview.location = { baseURI: 'preserved/' };
            preview.parseOptions(preview.previewOptions);
            expect(preview.location).toEqual({ baseURI: 'preserved/' });
        });

        test('should stash options.pdfjs on this.options.pdfjs', () => {
            preview.parseOptions({
                ...preview.previewOptions,
                pdfjs: { workerSrc: 'https://cdn.example/pdf.worker.mjs' },
            });
            expect(preview.options.pdfjs).toEqual({ workerSrc: 'https://cdn.example/pdf.worker.mjs' });
        });

        test('should default this.options.pdfjs to an empty object when omitted', () => {
            preview.parseOptions(preview.previewOptions);
            expect(preview.options.pdfjs).toEqual({});
        });
    });

    describe('createViewerOptions()', () => {
        test('should create viewer options with location', () => {
            preview.location = 'someLocation';
            expect(preview.createViewerOptions().location).toBe(preview.location);
        });

        test('should deep clone options', () => {
            const someOption = {};
            expect(preview.createViewerOptions({ someOption }).someOption).not.toBe(someOption);
        });
    });

    describe('loadFromCache()', () => {
        beforeEach(() => {
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation();
            stubs.loadFromServer = jest.spyOn(preview, 'loadFromServer').mockImplementation();
        });

        test('should set the file as cached in the logger', () => {
            preview.loadFromCache();
            expect(preview.logger.setCached).toHaveBeenCalled();
        });

        test('should load the viewer', () => {
            preview.loadFromCache();
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should not refresh the file from the server when need to skip server update', () => {
            preview.options.skipServerUpdate = true;
            preview.loadFromCache();
            expect(preview.loadFromServer).not.toHaveBeenCalled();
        });

        test('should refresh from server when skipServerUpdate but video lacks transcription rep', () => {
            isFeatureEnabled.mockImplementation((_, name) => name === AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            jest.spyOn(preview, 'hasTranscriptionRep').mockReturnValue(false);
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);
            preview.options.skipServerUpdate = true;
            preview.file = {
                id: '123',
                extension: 'avi',
                representations: {
                    entries: [{ representation: 'dash', content: { url_template: 'https://example.com/dash' } }],
                },
            };

            preview.loadFromCache();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(stubs.loadFromServer).toHaveBeenCalled();
        });

        test('should refresh from server when skipServerUpdate but video lacks the filmstrip_v2 rep', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => FILMSTRIP_V2_FEATURES.includes(name));
            preview.options.viewers = { Dash: { useReactControls: true } };
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);
            preview.options.skipServerUpdate = true;
            preview.file = {
                id: '123',
                extension: 'avi',
                representations: {
                    entries: [{ representation: 'dash', content: { url_template: 'https://example.com/dash' } }],
                },
            };

            preview.loadFromCache();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(stubs.loadFromServer).toHaveBeenCalled();
        });

        test('should not refresh for filmstrip_v2 when skipServerUpdate and dash is unavailable', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(false);
            isFeatureEnabled.mockImplementation((_, name) => FILMSTRIP_V2_FEATURES.includes(name));
            preview.options.viewers = { Dash: { useReactControls: true } };
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);
            preview.options.skipServerUpdate = true;
            preview.file = {
                id: '123',
                extension: 'avi',
                representations: {
                    entries: [{ representation: 'mp4', content: { url_template: 'https://example.com/mp4' } }],
                },
            };

            preview.loadFromCache();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(stubs.loadFromServer).not.toHaveBeenCalled();
        });

        test('should not refresh for filmstrip_v2 when skipServerUpdate and the rep is cached', () => {
            isFeatureEnabled.mockImplementation((_, name) => FILMSTRIP_V2_FEATURES.includes(name));
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);
            preview.options.skipServerUpdate = true;
            preview.file = {
                id: '123',
                extension: 'avi',
                representations: {
                    entries: [
                        { representation: 'dash', content: { url_template: 'https://example.com/dash' } },
                        {
                            representation: 'filmstrip_v2',
                            content: { url_template: 'https://example.com/{+asset_path}' },
                        },
                    ],
                },
            };

            preview.loadFromCache();

            expect(stubs.loadFromServer).not.toHaveBeenCalled();
        });

        test('should load the viewer immediately when skipServerUpdate but video lacks playable reps', () => {
            isFeatureEnabled.mockImplementation((_, name) => name === AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            jest.spyOn(preview, 'hasTranscriptionRep').mockReturnValue(false);
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(false);
            preview.options.skipServerUpdate = true;
            preview.file = { id: '123', extension: 'avi' };

            preview.loadFromCache();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(stubs.loadFromServer).toHaveBeenCalled();
        });

        test('should defer mounting MP4Viewer and refresh from server when skipServerUpdate and browser can play DASH but cached video only has mp4', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);
            preview.options.skipServerUpdate = true;
            preview.file = {
                id: '123',
                extension: 'mp4',
                representations: {
                    entries: [{ representation: 'mp4', content: { url_template: 'https://example.com/mp4' } }],
                },
            };

            preview.loadFromCache();

            expect(stubs.loadViewer).not.toHaveBeenCalled();
            expect(stubs.loadFromServer).toHaveBeenCalled();
        });

        test('should refresh the file from the server to update the cache', () => {
            preview.loadFromCache();
            expect(preview.loadFromServer).toHaveBeenCalled();
        });
    });

    describe('loadFromServer()', () => {
        beforeEach(() => {
            stubs.promise = Promise.resolve('file');
            stubs.get = jest.spyOn(Api.prototype, 'get').mockReturnValue(stubs.promise);
            stubs.handleFileInfoResponse = jest.spyOn(preview, 'handleFileInfoResponse');
            stubs.handleFetchError = jest.spyOn(preview, 'handleFetchError');
            stubs.getURL = jest.spyOn(file, 'getURL').mockReturnValue('/get_url');
            preview.open = true;
            preview.file = {
                id: 1,
            };
            preview.options.apiHost = 'https://api.example.com';
        });

        test('should handle load response on a successful get', () => {
            preview.loadFromServer();
            expect(stubs.get).toHaveBeenCalled();
            expect(stubs.getURL).toHaveBeenCalled();
            return stubs.promise.then(() => {
                expect(stubs.handleFileInfoResponse).toHaveBeenCalled();
                expect(stubs.handleFetchError).not.toHaveBeenCalled();
            });
        });

        test('should use getURL with file id, file version id, and apiHost for file info URL', () => {
            preview.file = { id: '123' };
            preview.options.apiHost = 'https://api.example.com';
            preview.getFileOption = jest.fn().mockReturnValue('');
            preview.loadFromServer();
            expect(stubs.getURL).toHaveBeenCalledWith('123', '', 'https://api.example.com');
        });

        test('should start a Timer for file info timing', () => {
            const startStub = jest.spyOn(Timer, 'start');
            const expectedTag = Timer.createTag(1, LOAD_METRIC.fileInfoTime);
            preview.loadFromServer();
            expect(startStub).toHaveBeenCalledWith(expectedTag);
        });

        test('should not call handleFetchError when file-info fails but a playable viewer is showing', async () => {
            stubs.get.mockReturnValue(Promise.reject(new Error('network')));
            preview.viewer = {};
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

            preview.loadFromServer();
            await flushPromises();

            expect(stubs.handleFetchError).not.toHaveBeenCalled();
        });

        test('should fall back to loadViewer when file-info fails after deferring a playable cached video', async () => {
            stubs.get.mockReturnValue(Promise.reject(new Error('network')));
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation();
            preview.viewer = undefined;
            preview.deferredDashRefreshLoadId = preview.loadId;
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

            preview.loadFromServer();
            await flushPromises();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(preview.deferredDashRefreshLoadId).toBeNull();
            expect(stubs.handleFetchError).not.toHaveBeenCalled();
        });

        test('should route fallback loadViewer errors to triggerError after a failed deferred DASH refresh', async () => {
            stubs.get.mockReturnValue(Promise.reject(new Error('network')));
            const viewerError = new PreviewError(ERROR_CODE.NOT_DOWNLOADABLE, 'not downloadable');
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation(() => {
                throw viewerError;
            });
            stubs.triggerError = jest.spyOn(preview, 'triggerError').mockImplementation();
            preview.viewer = undefined;
            preview.deferredDashRefreshLoadId = preview.loadId;
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

            preview.loadFromServer();
            await flushPromises();

            expect(stubs.triggerError).toHaveBeenCalledWith(viewerError);
            expect(stubs.handleFetchError).not.toHaveBeenCalled();
        });

        test('should ignore a stale deferred DASH refresh rejection from an earlier load', async () => {
            let rejectFirst;
            const firstRequest = new Promise((_, reject) => {
                rejectFirst = reject;
            });
            let resolveSecond;
            const secondRequest = new Promise(resolve => {
                resolveSecond = resolve;
            });
            stubs.get.mockReturnValueOnce(firstRequest).mockReturnValueOnce(secondRequest);
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation();
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

            preview.viewer = undefined;
            preview.loadId = 1;
            preview.deferredDashRefreshLoadId = 1;
            preview.loadFromServer();

            // Simulate navigating to a second cached MP4 video before the first request settles
            preview.loadId = 2;
            preview.deferredDashRefreshLoadId = 2;
            preview.loadFromServer();

            rejectFirst(new Error('network'));
            await flushPromises();

            expect(stubs.loadViewer).not.toHaveBeenCalled();
            expect(preview.deferredDashRefreshLoadId).toBe(2);
            expect(stubs.handleFetchError).not.toHaveBeenCalled();

            resolveSecond({
                id: '2',
                file_version: { id: '20', sha1: 'same' },
                representations: { entries: [{ representation: 'dash' }] },
            });
            await flushPromises();

            expect(stubs.handleFileInfoResponse).toHaveBeenCalled();
        });

        test('should fall back to cached viewer when a deferred DASH refresh times out', () => {
            jest.useFakeTimers();
            try {
                stubs.get.mockReturnValue(new Promise(() => {}));
                stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation();
                preview.viewer = undefined;
                preview.deferredDashRefreshLoadId = preview.loadId;
                jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

                preview.loadFromServer();
                expect(stubs.loadViewer).not.toHaveBeenCalled();

                jest.advanceTimersByTime(5000);

                expect(stubs.loadViewer).toHaveBeenCalled();
                expect(preview.deferredDashRefreshLoadId).toBeNull();
            } finally {
                jest.useRealTimers();
            }
        });

        test('should resolve previewOptions.token before refreshing when options.token was cleared by skipServerUpdate', async () => {
            const tokenFn = jest.fn().mockResolvedValue({ file_1: 'resolved-token' });
            const getRequestHeadersSpy = jest.spyOn(preview, 'getRequestHeaders');
            preview.options.token = undefined;
            preview.previewOptions = { token: tokenFn };

            preview.loadFromServer();
            await flushPromises();

            expect(tokenFn).toHaveBeenCalledWith(['file_1']);
            expect(preview.options.token).toBe('resolved-token');
            expect(getRequestHeadersSpy).toHaveBeenCalledWith('resolved-token');
            expect(stubs.get).toHaveBeenCalled();
        });

        test('should fall back to cached viewer if token service rejects during deferred DASH refresh', async () => {
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation();
            preview.viewer = undefined;
            preview.options.token = undefined;
            preview.previewOptions = { token: () => Promise.reject(new Error('offline')) };
            preview.deferredDashRefreshLoadId = preview.loadId;
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

            preview.loadFromServer();
            await flushPromises();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(preview.deferredDashRefreshLoadId).toBeNull();
            expect(stubs.handleFetchError).not.toHaveBeenCalled();
        });

        test('should fall back to cached viewer when deferred DASH response has a mismatched file version', async () => {
            stubs.get.mockReturnValue(
                Promise.resolve({
                    id: '1',
                    file_version: { id: 'v2', sha1: 'new' },
                    representations: { entries: [{ representation: 'dash' }] },
                }),
            );
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer').mockImplementation();
            preview.viewer = undefined;
            preview.file = {
                id: '1',
                file_version: { id: 'v1', sha1: 'old' },
                representations: { entries: [{ representation: 'mp4' }] },
            };
            preview.deferredDashRefreshLoadId = preview.loadId;
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(true);

            preview.loadFromServer();
            await flushPromises();

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(preview.deferredDashRefreshLoadId).toBeNull();
        });

        test('should call handleFetchError when file-info fails and no playable viewer is showing', async () => {
            const error = new Error('network');
            stubs.get.mockReturnValue(Promise.reject(error));
            preview.viewer = undefined;
            jest.spyOn(preview, 'hasPlayableVideoReps').mockReturnValue(false);

            preview.loadFromServer();
            await flushPromises();

            expect(stubs.handleFetchError).toHaveBeenCalledWith(error);
        });
    });

    describe('handleFileInfoResponse()', () => {
        beforeEach(() => {
            preview.open = true;
            preview.file = {
                id: 0,
            };

            stubs.getCachedFile = jest.spyOn(file, 'getCachedFile');
            stubs.set = jest.spyOn(preview.cache, 'set');
            stubs.triggerError = jest.spyOn(preview, 'triggerError');
            stubs.loadViewer = jest.spyOn(preview, 'loadViewer');
            stubs.reload = jest.spyOn(preview, 'reload');
            stubs.cacheFile = jest.spyOn(file, 'cacheFile');
            stubs.uncacheFile = jest.spyOn(file, 'uncacheFile');
            stubs.checkFileValid = jest.spyOn(file, 'checkFileValid').mockReturnValue(true);
            stubs.isWatermarked = jest.spyOn(file, 'isWatermarked').mockReturnValue(false);
            stubs.file = {
                id: '123',
                name: 'file',
                file_version: {
                    id: '1234',
                    sha1: 2,
                },
                representations: {
                    entries: [],
                },
            };
            preview.fileVersions = {};
        });

        test('should load the viewer when cached file is valid and sha1 matches after deferring for DASH refresh', () => {
            stubs.getCachedFile.mockReturnValue(stubs.file);
            stubs.loadViewer.mockImplementation();
            preview.deferredDashRefreshLoadId = preview.loadId;

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.loadViewer).toHaveBeenCalled();
            expect(preview.deferredDashRefreshLoadId).toBeNull();
            expect(stubs.reload).not.toHaveBeenCalled();
        });

        test('should normalize the file version object from server if previewing a file verison', () => {
            preview.file.id = '123';
            jest.spyOn(file, 'normalizeFileVersion').mockReturnValue({
                id: preview.file.id,
                shared_link: {},
                file_version: {
                    id: '1234',
                },
            });
            const fileVersion = {
                id: '1234',
            };
            sandbox.stub(preview, 'getFileOption').withArgs('123', 'fileVersionId').returns(fileVersion.id);

            preview.handleFileInfoResponse(fileVersion);

            expect(file.normalizeFileVersion).toHaveBeenCalledWith(fileVersion, preview.file.id);
        });

        test('should do nothing if the preview is closed', () => {
            preview.open = false;
            preview.file.id = '123';
            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.set).not.toHaveBeenCalled();
        });

        test('should do nothing if response comes back for an incorrect file', () => {
            preview.file = {
                id: '123',
                file_version: {
                    id: '1234',
                },
            };
            stubs.file.file_version.id = '1233';

            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.set).not.toHaveBeenCalled();
        });

        test('should save a reference to the file and update the logger', () => {
            preview.handleFileInfoResponse(stubs.file);
            expect(preview.file).toBe(stubs.file);
            expect(preview.logger.setFile).toHaveBeenCalled();
        });

        test('should get the latest cache, then update it with the new file', () => {
            stubs.getCachedFile.mockReturnValue({
                file_version: {
                    sha1: 0,
                },
            });

            stubs.file.file_version.sha1 = 0;

            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.getCachedFile).toHaveBeenCalledWith(preview.cache, {
                fileVersionId: stubs.file.file_version.id,
            });
            expect(stubs.cacheFile).toHaveBeenCalledWith(preview.cache, stubs.file);
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should upgrade the MP4 preload viewer in place when the playable file still uses MP4', () => {
            const viewerLoad = jest.fn();
            preview.viewer = {
                options: {
                    viewer: { NAME: 'MP4' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
                load: viewerLoad,
            };
            stubs.file.representations.entries = [{ representation: 'mp4' }];
            stubs.getCachedFile.mockReturnValue({ file_version: { sha1: 2 } });
            const mp4Rep = { representation: 'mp4', content: { url_template: 'https://example.com/video.mp4' } };
            stubs.getLoader = jest.spyOn(preview, 'getLoader').mockReturnValue({
                determineRepresentation: jest.fn().mockReturnValue(mp4Rep),
                determineViewer: jest.fn().mockReturnValue({ NAME: 'MP4' }),
            });

            preview.handleFileInfoResponse(stubs.file);

            expect(preview.viewer.options.file).toBe(stubs.file);
            expect(preview.viewer.options.representation).toBe(mp4Rep);
            expect(viewerLoad).toHaveBeenCalled();
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test("should reload the viewer when the Dash preload viewer's file only has mp4 (switches to MP4)", () => {
            stubs.loadViewer.mockImplementation(() => {});
            preview.viewer = {
                options: {
                    viewer: { NAME: 'Dash' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
            };
            stubs.file.representations.entries = [{ representation: 'mp4' }];
            stubs.getCachedFile.mockReturnValue({ file_version: { sha1: 2 } });
            stubs.getLoader = jest.spyOn(preview, 'getLoader').mockReturnValue({
                determineRepresentation: jest.fn().mockReturnValue({ representation: 'mp4' }),
                determineViewer: jest.fn().mockReturnValue({ NAME: 'MP4' }),
            });

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should reload the viewer instead of upgrading in place when the playable file needs a different viewer (Video360)', () => {
            stubs.loadViewer.mockImplementation(() => {});
            const viewerLoad = jest.fn();
            preview.viewer = {
                options: {
                    viewer: { NAME: 'Dash' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
                load: viewerLoad,
            };
            stubs.file.name = 'video.360.mp4';
            stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }, { representation: 'dash' }];
            stubs.getCachedFile.mockReturnValue({ file_version: { sha1: 2 } });
            const determineRepresentation = jest.fn().mockReturnValue({ representation: 'dash' });
            const determineViewer = jest.fn().mockReturnValue({ NAME: 'Video360' });
            stubs.getLoader = jest.spyOn(preview, 'getLoader').mockReturnValue({
                determineRepresentation,
                determineViewer,
            });

            preview.handleFileInfoResponse(stubs.file);

            expect(determineViewer).toHaveBeenCalledWith(stubs.file, expect.any(Array), preview.options.viewers);
            expect(determineRepresentation).not.toHaveBeenCalled();
            expect(viewerLoad).not.toHaveBeenCalled();
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should pick Video360 with the real loaders when a .360 Dash preload gets dash', () => {
            stubs.loadViewer.mockImplementation(() => {});
            jest.spyOn(Browser, 'getName').mockReturnValue('Chrome');
            jest.spyOn(Browser, 'isIOS').mockReturnValue(false);
            jest.spyOn(Browser, 'hasWebGL').mockReturnValue(true);
            const viewerLoad = jest.fn();
            preview.viewer = {
                options: {
                    viewer: { NAME: 'Dash', REP: 'dash' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
                load: viewerLoad,
            };
            stubs.file.name = 'video.360.mp4';
            stubs.file.extension = 'mp4';
            stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }, { representation: 'dash' }];
            stubs.getCachedFile.mockReturnValue({ file_version: { sha1: 2 } });

            preview.handleFileInfoResponse(stubs.file);

            expect(preview.getLoader(stubs.file).determineViewer(stubs.file).NAME).toBe('Video360');
            expect(viewerLoad).not.toHaveBeenCalled();
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should reload the viewer when no loader can play the file so loadViewer reports the real error', () => {
            stubs.loadViewer.mockImplementation(() => {});
            const viewerLoad = jest.fn();
            preview.viewer = {
                options: {
                    viewer: { NAME: 'MP4', REP: 'mp4' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
                load: viewerLoad,
            };
            stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }, { representation: 'dash' }];
            stubs.getCachedFile.mockReturnValue({ file_version: { sha1: 2 } });
            jest.spyOn(preview, 'getLoader').mockReturnValue(undefined);

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.triggerError).not.toHaveBeenCalled();
            expect(viewerLoad).not.toHaveBeenCalled();
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should upgrade the Dash preload viewer in place when the playable file still uses Dash', () => {
            const viewerLoad = jest.fn();
            preview.viewer = {
                options: {
                    viewer: { NAME: 'Dash' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
                load: viewerLoad,
            };
            stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }, { representation: 'dash' }];
            stubs.getCachedFile.mockReturnValue({ file_version: { sha1: 2 } });
            const dashRep = { representation: 'dash' };
            stubs.getLoader = jest.spyOn(preview, 'getLoader').mockReturnValue({
                determineRepresentation: jest.fn().mockReturnValue(dashRep),
                determineViewer: jest.fn().mockReturnValue({ NAME: 'Dash' }),
            });

            preview.handleFileInfoResponse(stubs.file);

            expect(preview.viewer.options.representation).toBe(dashRep);
            expect(viewerLoad).toHaveBeenCalled();
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should trigger account error when video file has only preload rep and no playable reps', () => {
            stubs.file.extension = 'mp4';
            stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }];
            stubs.getCachedFile.mockReturnValue(null);

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.triggerError).toHaveBeenCalledWith(expect.any(PreviewError));
            expect(stubs.triggerError.mock.calls[0][0].code).toBe(ERROR_CODE.ACCOUNT);
            expect(stubs.triggerError.mock.calls[0][0].message).toBe(__('error_account'));
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should trigger account error when Instant Preview viewer is showing jpg but server file has no playable reps', () => {
            preview.viewer = {
                options: {
                    viewer: { NAME: 'Dash' },
                    representation: { representation: PRELOAD_REP_NAME },
                },
            };
            stubs.file.extension = 'mp4';
            stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }];
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: stubs.file.file_version.sha1 },
            });

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.triggerError).toHaveBeenCalledWith(expect.any(PreviewError));
            expect(stubs.triggerError.mock.calls[0][0].code).toBe(ERROR_CODE.ACCOUNT);
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test.each`
            watermarkSource
            ${'is_watermark_inherited'}
            ${'is_watermarked_by_access_policy'}
        `(
            'should trigger the matching watermark error when a video file has no playable reps and is blocked by $watermarkSource',
            ({ watermarkSource }) => {
                stubs.file.extension = 'mp4';
                stubs.file.representations.entries = [{ representation: PRELOAD_REP_NAME }];
                stubs.file.watermark_info = {
                    is_watermarked: true,
                    [watermarkSource]: true,
                };
                stubs.getCachedFile.mockReturnValue(null);
                stubs.isWatermarked.mockReturnValue(true);

                preview.handleFileInfoResponse(stubs.file);

                expect(stubs.triggerError).toHaveBeenCalledWith(expect.any(PreviewError));
                expect(stubs.triggerError.mock.calls[0][0].code).toBe(ERROR_CODE.UNSUPPORTED_FILE_TYPE);
                const expectedMessage =
                    watermarkSource === 'is_watermark_inherited' ? 'error_parent_watermarked' : 'error_policy_watermarked';
                expect(stubs.triggerError.mock.calls[0][0].message).toBe(
                    __(expectedMessage),
                );
                expect(stubs.loadViewer).not.toHaveBeenCalled();
            },
        );

        test('should not trigger account error when video file has pending dash rep', () => {
            stubs.loadViewer.mockImplementation(() => {});
            stubs.file.extension = 'mp4';
            stubs.file.representations.entries = [
                { representation: PRELOAD_REP_NAME },
                { representation: 'dash', status: { state: 'pending' } },
            ];
            stubs.getCachedFile.mockReturnValue(null);

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.triggerError).not.toHaveBeenCalled();
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should uncache the file if the file is watermarked', () => {
            stubs.isWatermarked.mockReturnValue(true);
            stubs.getCachedFile.mockReturnValue({
                file_version: {
                    sha1: 0,
                },
            });

            stubs.file.file_version.sha1 = 0;

            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.uncacheFile).toHaveBeenCalledWith(preview.cache, stubs.file);
        });

        test('should load the viewer if the file is not in the cache', () => {
            stubs.getCachedFile.mockReturnValue(null);

            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should load the viewer if the cached file is not valid', () => {
            stubs.checkFileValid.mockReturnValue(false);

            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.loadViewer).toHaveBeenCalled();
        });

        test('should set the cache stale and re-load the viewer if the cached sha1 does not match the files sha1', () => {
            stubs.getCachedFile.mockReturnValue({
                file_version: {
                    sha1: 0,
                },
            });

            stubs.file.file_version.sha1 = 2;

            preview.handleFileInfoResponse(stubs.file);
            expect(preview.logger.setCacheStale).toHaveBeenCalled();
            expect(stubs.reload).toHaveBeenCalled();
        });

        test('should update viewer and load transcription when cache lacked extracted_text and viewer is loaded', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => name === AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            preview.file.extension = 'avi';
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: 2 },
                representations: {
                    entries: [{ representation: 'dash', content: { url_template: 'https://example.com/dash' } }],
                },
            });
            stubs.file.representations.entries = [
                { representation: 'dash', content: { url_template: 'https://example.com/dash' } },
                { representation: 'extracted_text', content: { url_template: 'https://example.com/vtt' } },
            ];
            const loadTranscription = jest.fn();
            preview.viewer = {
                options: { file: {} },
                player: {},
                isLoaded: () => true,
                loadTranscription,
            };

            preview.handleFileInfoResponse(stubs.file);

            expect(preview.viewer.options.file).toBe(stubs.file);
            expect(loadTranscription).toHaveBeenCalled();
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should update viewer and load the filmstrip when cache lacked filmstrip_v2 and viewer is loaded', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => FILMSTRIP_V2_FEATURES.includes(name));
            preview.options.viewers = { Dash: { useReactControls: true } };
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            preview.file.extension = 'avi';
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: 2 },
                representations: {
                    entries: [{ representation: 'dash', content: { url_template: 'https://example.com/dash' } }],
                },
            });
            stubs.file.representations.entries = [
                { representation: 'dash', content: { url_template: 'https://example.com/dash' } },
                { representation: 'filmstrip_v2', content: { url_template: 'https://example.com/{+asset_path}' } },
            ];
            const loadFilmStrip = jest.fn();
            const loadTranscription = jest.fn();
            preview.viewer = {
                options: { file: {} },
                player: {},
                isLoaded: () => true,
                loadFilmStrip,
                loadTranscription,
            };

            preview.handleFileInfoResponse(stubs.file);

            expect(preview.viewer.options.file).toBe(stubs.file);
            expect(loadFilmStrip).toHaveBeenCalled();
            expect(loadTranscription).not.toHaveBeenCalled();
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test.each`
            name                                                | viewerHasRep | shouldLoad
            ${'the host already cached the rep but the viewer'} | ${false}     | ${true}
            ${'the viewer already has the rep'}                 | ${true}      | ${false}
        `('should decide the filmstrip_v2 reload from the viewer file when $name', ({ viewerHasRep, shouldLoad }) => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => FILMSTRIP_V2_FEATURES.includes(name));
            preview.options.viewers = { Dash: { useReactControls: true } };
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            preview.file.extension = 'avi';
            const dash = { representation: 'dash', content: { url_template: 'https://example.com/dash' } };
            const filmstripV2 = {
                representation: 'filmstrip_v2',
                content: { url_template: 'https://example.com/{+asset_path}' },
            };
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: 2 },
                representations: { entries: [dash, filmstripV2] },
            });
            stubs.file.representations.entries = [dash, filmstripV2];
            const loadFilmStrip = jest.fn();
            preview.viewer = {
                options: { file: { representations: { entries: viewerHasRep ? [dash, filmstripV2] : [dash] } } },
                player: {},
                isLoaded: () => true,
                loadFilmStrip,
            };

            preview.handleFileInfoResponse(stubs.file);

            expect(loadFilmStrip).toHaveBeenCalledTimes(shouldLoad ? 1 : 0);
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should update file but not load transcription when viewer exists but is not loaded', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => name === AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            preview.file.extension = 'avi';
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: 2 },
                representations: {
                    entries: [{ representation: 'dash', content: { url_template: 'https://example.com/dash' } }],
                },
            });
            stubs.file.representations.entries = [
                { representation: 'dash', content: { url_template: 'https://example.com/dash' } },
                { representation: 'extracted_text', content: { url_template: 'https://example.com/vtt' } },
            ];
            const loadTranscription = jest.fn();
            preview.viewer = {
                options: { file: {} },
                player: {},
                isLoaded: () => false,
                loadTranscription,
            };

            preview.handleFileInfoResponse(stubs.file);

            expect(preview.viewer.options.file).toBe(stubs.file);
            expect(loadTranscription).not.toHaveBeenCalled();
            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should not throw when the cached file lacks representations entries', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => name === AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            preview.viewer = {
                options: { file: {} },
                isLoaded: () => true,
                loadTranscription: jest.fn(),
            };
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: 2 },
            });
            stubs.file.representations.entries = [
                { representation: 'dash', content: { url_template: 'https://example.com/dash' } },
                { representation: 'extracted_text', content: { url_template: 'https://example.com/vtt' } },
            ];

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.triggerError).not.toHaveBeenCalled();
            expect(preview.viewer.loadTranscription).toHaveBeenCalled();
        });

        test('should not reload the viewer when transcription is still unavailable on the server', () => {
            jest.spyOn(Browser, 'canPlayDash').mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, name) => name === AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES);
            jest.spyOn(preview, 'isVideoFileByExtension').mockReturnValue(true);
            preview.viewer = {
                options: { file: {} },
            };
            stubs.getCachedFile.mockReturnValue({
                file_version: { sha1: 2 },
                representations: {
                    entries: [{ representation: 'dash', content: { url_template: 'https://example.com/dash' } }],
                },
            });
            stubs.file.representations.entries = [
                { representation: 'dash', content: { url_template: 'https://example.com/dash' } },
            ];

            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.loadViewer).not.toHaveBeenCalled();
        });

        test('should set the cache stale and re-load the viewer if the file is watermarked', () => {
            stubs.isWatermarked.mockReturnValue(true);
            stubs.getCachedFile.mockReturnValue({
                file_version: {
                    sha1: 0,
                },
            });

            stubs.file.file_version.sha1 = 2;

            preview.handleFileInfoResponse(stubs.file);
            expect(preview.logger.setCacheStale).toHaveBeenCalled();
            expect(stubs.reload).toHaveBeenCalled();
        });

        test('should trigger an error if any cache or load operations fail', () => {
            const error = new PreviewError('some_code');
            stubs.getCachedFile.mockImplementationOnce(() => {
                throw error;
            });
            preview.handleFileInfoResponse(stubs.file);
            expect(stubs.triggerError).toHaveBeenCalledWith(error);
        });

        test('should trigger a viewer load error if a non-PreviewError is thrown', () => {
            stubs.getCachedFile.mockImplementationOnce(() => {
                throw new Error('random');
            });
            preview.handleFileInfoResponse(stubs.file);

            expect(stubs.triggerError).toHaveBeenCalled();
        });

        test('should stop the Timer for file info time', () => {
            const stopStub = jest.spyOn(Timer, 'stop');
            preview.file = {
                id: 12345,
            };
            Timer.createTag(preview.file.id, LOAD_METRIC.fileInfoTime);
            preview.handleFileInfoResponse(stubs.file);
            expect(stopStub).toHaveBeenCalled();
        });
    });

    describe('loadViewer()', () => {
        beforeEach(() => {
            stubs.viewer = {
                load: jest.fn(),
                addListener: jest.fn(),
                getName: jest.fn(),
                setup: jest.fn(),
            };

            /* eslint-disable require-jsdoc */
            function Viewer() {
                return stubs.viewer;
            }
            /* eslint-enable require-jsdoc */

            stubs.destroy = jest.spyOn(preview, 'destroy');
            stubs.checkPermission = jest.spyOn(file, 'checkPermission').mockReturnValue(true);
            stubs.canDownload = jest.spyOn(file, 'canDownload').mockReturnValue(false);
            stubs.loadPromiseResolve = Promise.resolve();
            stubs.determineRepresentationStatusPromise = Promise.resolve();
            stubs.loader = {
                determineViewer: jest.fn(() => ({
                    CONSTRUCTOR: Viewer,
                })),
                determineRepresentation: jest.fn(() => ({
                    links: {
                        content: {
                            url: 'url',
                        },
                    },
                })),
                determineRepresentationStatus: jest.fn(() => stubs.determineRepresentationStatusPromise),
                load: jest.fn(() => stubs.loadPromiseResolve),
            };

            stubs.getLoader = jest.spyOn(preview, 'getLoader').mockReturnValue(stubs.loader);

            preview.file = {
                is_download_available: true,
            };

            stubs.emit = jest.spyOn(preview, 'emit');
            stubs.attachViewerListeners = jest.spyOn(preview, 'attachViewerListeners');
            preview.open = true;
        });

        test('should do nothing if the preview is closed', () => {
            preview.open = false;
            preview.loadViewer();
            expect(stubs.destroy).not.toHaveBeenCalled();
        });

        test('should destroy existing viewer before creating new one', () => {
            const existingViewer = { destroy: jest.fn() };
            preview.viewer = existingViewer;

            preview.loadViewer();

            expect(existingViewer.destroy).toHaveBeenCalled();
            expect(preview.viewer).toBe(stubs.viewer);
        });

        test.each`
            name          | expectedCalls
            ${'Image'}    | ${0}
            ${'Document'} | ${1}
        `(
            'should release an image held from the previous file $expectedCalls times for $name',
            ({ name, expectedCalls }) => {
                const { CONSTRUCTOR } = stubs.loader.determineViewer();
                stubs.loader.determineViewer.mockReturnValue({ CONSTRUCTOR, NAME: name });

                preview.loadViewer();

                expect(releaseHeldImage).toHaveBeenCalledTimes(expectedCalls);
            },
        );

        test('should give the viewer the collection', () => {
            const createViewerOptions = jest.spyOn(preview, 'createViewerOptions');
            preview.collection = ['1', '2'];

            preview.loadViewer();

            expect(createViewerOptions).toHaveBeenCalledWith(expect.objectContaining({ collection: ['1', '2'] }));
        });

        test('should refresh the comparison banner after the viewer is set up', () => {
            const updateComparisonBanner = jest.spyOn(preview, 'updateComparisonBanner').mockImplementation();

            preview.loadViewer();

            expect(updateComparisonBanner).toHaveBeenCalledTimes(1);
            expect(stubs.viewer.setup.mock.invocationCallOrder[0]).toBeLessThan(
                updateComparisonBanner.mock.invocationCallOrder[0],
            );
        });

        test('should trigger error if file is not downloadable', () => {
            preview.file.is_download_available = false;
            expect(() => preview.loadViewer()).toThrowError(PreviewError);
        });

        test('should throw an error if user does not have permission to preview', () => {
            stubs.checkPermission.mockReturnValue(false);
            expect(() => preview.loadViewer()).toThrowError(PreviewError);
        });

        test.each`
            watermarkSource
            ${'is_watermark_inherited'}
            ${'is_watermarked_by_access_policy'}
        `(
            'should throw the matching watermark error when preview permission is blocked by $watermarkSource',
            ({ watermarkSource }) => {
                stubs.checkPermission.mockReturnValue(false);
                preview.file.watermark_info = {
                    is_preview_blocked_by_watermark: true,
                    [watermarkSource]: true,
                };
                const expectedMessage =
                    watermarkSource === 'is_watermark_inherited' ? 'error_parent_watermarked' : 'error_policy_watermarked';

                expect(() => preview.loadViewer()).toThrow(__(expectedMessage));
            },
        );

        test('should throw an unsupported error if there is no loader for general file types', () => {
            stubs.getLoader.mockReturnValue(undefined);

            try {
                preview.loadViewer();
            } catch (e) {
                expect(e.message).toBe(__('error_unsupported'));
            }
        });

        test('should throw an account upgrade error if there is no loader but the file type is supported', () => {
            preview.file.extension = 'mp4';
            stubs.getLoader.mockReturnValue(undefined);

            try {
                preview.loadViewer();
            } catch (e) {
                expect(e.message).toBe(__('error_account'));
            }
        });

        test('should throw an unsupported error for dxf files when the dxfPreview feature is off', () => {
            preview.file.extension = 'dxf';
            isFeatureEnabled.mockReturnValue(false);
            stubs.getLoader.mockReturnValue(undefined);

            expect(() => preview.loadViewer()).toThrow(__('error_unsupported'));
        });

        test('should get the loader, viewer, and log the type of file', () => {
            preview.loadViewer();
            expect(stubs.getLoader).toHaveBeenCalledWith(expect.any(Object));
            expect(stubs.loader.determineViewer).toHaveBeenCalled();
            expect(preview.logger.setType).toHaveBeenCalled();
        });

        test('should determine the representation to use', () => {
            preview.loadViewer();
            expect(stubs.loader.determineRepresentation).toHaveBeenCalled();
        });

        test('should instantiate the viewer, set logger, attach viewer events, and load the viewer', () => {
            stubs.loader.determineViewer.mockReturnValue({
                CONSTRUCTOR: function constr() {
                    return stubs.viewer;
                },
                NAME: 'someViewerName',
            });

            preview.loadViewer();

            expect(preview.logger.setType).toHaveBeenCalledWith('someViewerName');
            expect(stubs.viewer.load).toHaveBeenCalled();
        });

        test('should emit viewer with the viewer instance', () => {
            preview.loadViewer();
            expect(stubs.emit).toHaveBeenCalledWith('viewer', stubs.viewer);
        });

        test('should reset retry count', () => {
            preview.loadViewer();
            expect(preview.retryCount).toBe(0);
        });
    });

    describe('attachViewerListeners()', () => {
        test('should add listeners for error and viewer events', () => {
            stubs.download = jest.spyOn(preview, 'download');
            preview.viewer = {
                addListener: jest.fn(),
            };

            preview.attachViewerListeners();
            expect(preview.viewer.addListener).toHaveBeenCalledWith('error', expect.any(Function));
            expect(preview.viewer.addListener).toHaveBeenCalledWith(VIEWER_EVENT.default, expect.any(Function));
            expect(preview.viewer.addListener).toHaveBeenCalledWith(VIEWER_EVENT.metric, expect.any(Function));
        });
    });

    describe('handleViewerEvents()', () => {
        test('should call download on download event', () => {
            jest.spyOn(preview, 'download').mockImplementation();
            preview.handleViewerEvents({ event: VIEWER_EVENT.download });
            expect(preview.download).toHaveBeenCalled();
        });

        test('should reload preview on reload event', () => {
            jest.spyOn(preview, 'reload').mockImplementation();
            preview.handleViewerEvents({ event: VIEWER_EVENT.reload });
            expect(preview.reload).toHaveBeenCalled();
        });

        test('should finish loading preview on load event', () => {
            jest.spyOn(preview, 'finishLoading').mockImplementation();
            preview.handleViewerEvents({ event: VIEWER_EVENT.load });
            expect(preview.finishLoading).toHaveBeenCalled();
        });

        test('should emit viewerevent when event does not match', () => {
            jest.spyOn(preview, 'emit');
            const data = {
                event: 'no match',
                data: 'message',
            };
            preview.handleViewerEvents(data);
            expect(preview.emit).toHaveBeenCalledWith(data.event, data.data);
            expect(preview.emit).toHaveBeenCalledWith(VIEWER_EVENT.default, data);
        });

        test('should emit mediaEndPlayNext without navigating', () => {
            jest.spyOn(preview, 'navigateRight').mockImplementation();
            jest.spyOn(preview, 'emit');
            const data = {
                event: VIEWER_EVENT.mediaEndPlayNext,
                data: undefined,
            };
            preview.handleViewerEvents(data);
            expect(preview.navigateRight).not.toHaveBeenCalled();
            expect(preview.emit).toHaveBeenCalledWith(data.event, data.data);
            expect(preview.emit).toHaveBeenCalledWith(VIEWER_EVENT.default, data);
        });

        test('should not emit any messages error events', () => {
            jest.spyOn(preview, 'emit');
            const data = {
                event: 'error',
                data: ':(',
            };
            preview.handleViewerEvents(data);
            expect(preview.emit).not.toHaveBeenCalled();
        });
    });

    describe('handleViewerMetrics()', () => {
        test('should create a formatted event and emit a preview_metric', () => {
            jest.spyOn(preview, 'emitLogEvent');
            const fakeEvent = {
                event: 'test',
                data: 7,
            };

            preview.handleViewerMetrics(fakeEvent);

            expect(preview.emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, {
                event_name: fakeEvent.event,
                value: fakeEvent.data,
            });
        });

        describe('first render time', () => {
            const fileId = '123';
            const firstRenderTag = Timer.createTag(fileId, FIRST_RENDER_METRIC);

            beforeEach(() => {
                preview.file = { id: fileId };
                jest.spyOn(preview, 'emitLogEvent');
            });

            afterEach(() => {
                Timer.reset();
            });

            test('should not flag a first render measured in the foreground', () => {
                Timer.times[firstRenderTag] = { start: 0, end: 500, elapsed: 500, wasHidden: false };

                preview.handleViewerMetrics({ event: LOAD_METRIC.firstRenderTime, data: 500 });

                expect(preview.emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, {
                    event_name: LOAD_METRIC.firstRenderTime,
                    value: 500,
                });
            });

            test('should flag a first render measured while the tab was hidden', () => {
                Timer.times[firstRenderTag] = { start: 0, end: 90000, elapsed: 90000, wasHidden: true };

                preview.handleViewerMetrics({ event: LOAD_METRIC.firstRenderTime, data: 90000 });

                expect(preview.emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, {
                    event_name: LOAD_METRIC.firstRenderTime,
                    value: 90000,
                    unreliable_timing: true,
                });
            });

            test('should flag a first render longer than any real load', () => {
                const sleepWake = 1556334318;
                Timer.times[firstRenderTag] = { start: 0, end: sleepWake, elapsed: sleepWake, wasHidden: false };

                preview.handleViewerMetrics({ event: LOAD_METRIC.firstRenderTime, data: sleepWake });

                expect(preview.emitLogEvent).toHaveBeenCalledWith(
                    PREVIEW_METRIC,
                    expect.objectContaining({ unreliable_timing: true }),
                );
            });

            test('should not apply the first render timer to other viewer metrics', () => {
                Timer.times[firstRenderTag] = { start: 0, end: 90000, elapsed: 90000, wasHidden: true };

                preview.handleViewerMetrics({ event: 'other', data: 7 });

                expect(preview.emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, { event_name: 'other', value: 7 });
            });
        });
    });

    describe('finishLoading()', () => {
        beforeEach(() => {
            stubs.canDownload = jest.spyOn(file, 'canDownload');
            stubs.checkFeature = jest.spyOn(file, 'checkFeature');
            stubs.isMobile = jest.spyOn(Browser, 'isMobile');
            stubs.showDownloadButton = jest.spyOn(preview.ui, 'showDownloadButton').mockImplementation();
            stubs.showPrintButton = jest.spyOn(preview.ui, 'showPrintButton').mockImplementation();
            stubs.hideLoadingIndicator = jest.spyOn(preview.ui, 'hideLoadingIndicator').mockImplementation();
            stubs.emit = jest.spyOn(preview, 'emit');
            stubs.logPreviewEvent = jest.spyOn(preview, 'logPreviewEvent');
            stubs.prefetchNextFiles = jest.spyOn(preview, 'prefetchNextFiles');
            stubs.setupNotification = jest.spyOn(preview.ui, 'setupNotification').mockImplementation();

            stubs.perf = {
                report: jest.fn(() => {}),
            };

            preview.file = {
                id: 0,
            };
            preview.perf = stubs.perf;
            preview.viewer = {
                getPointModeClickHandler: jest.fn(),
            };
        });

        test('should show download button if file can be downloaded', () => {
            stubs.canDownload.mockReturnValue(true);
            preview.finishLoading();
            expect(stubs.showDownloadButton).toHaveBeenCalled();
        });

        test("should not show download button if file can't be downloaded", () => {
            stubs.canDownload.mockReturnValue(false);
            preview.finishLoading();
            expect(stubs.showDownloadButton).not.toHaveBeenCalled();
        });

        test('should show print button if print is supported', () => {
            stubs.checkFeature.mockReturnValue(true);
            stubs.canDownload.mockReturnValue(true);
            preview.finishLoading();
            expect(stubs.showPrintButton).toHaveBeenCalled();
        });

        test('should not show print button if print is not supported', () => {
            stubs.checkFeature.mockReturnValue(false);
            stubs.canDownload.mockReturnValue(true);
            preview.finishLoading();
            expect(stubs.showPrintButton).not.toHaveBeenCalled();
        });

        test("should not show print button if file can't be downloaded", () => {
            stubs.checkFeature.mockReturnValue(true);
            stubs.canDownload.mockReturnValue(false);
            preview.finishLoading();
            expect(stubs.showPrintButton).not.toHaveBeenCalled();
        });

        test('should increment the preview count', () => {
            preview.count.success = 0;

            preview.finishLoading();
            expect(preview.count.success).toBe(1);
        });

        test('should emit a metrics message for successful preview', () => {
            const eventName = 'success';
            const emitLogEvent = jest.spyOn(preview, 'emitLogEvent');

            preview.finishLoading();

            expect(emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, { event_name: eventName });
        });

        test('should emit a metrics message for failed preview', () => {
            const eventName = 'failure';
            const emitLogEvent = jest.spyOn(preview, 'emitLogEvent');

            preview.finishLoading({ error: {} });

            expect(emitLogEvent).toHaveBeenCalledWith(PREVIEW_METRIC, { event_name: eventName });
        });

        test('should emit the load event', () => {
            preview.finishLoading();
            expect(stubs.emit).toHaveBeenCalled();
            expect(preview.logger.done).toHaveBeenCalled();
        });

        test('should log a preview event via the Events API if there was not an error', () => {
            preview.finishLoading({ error: 'error!' });
            expect(stubs.logPreviewEvent).not.toHaveBeenCalled();

            preview.finishLoading({ error: undefined });
            expect(stubs.logPreviewEvent).toHaveBeenCalled();
        });

        test('should call phantom for a health check, if it is available', () => {
            window.callPhantom = undefined;

            preview.finishLoading();

            // setting the function after the first call so that it can be spyed
            window.callPhantom = () => {};

            const callPhantomSpy = jest.spyOn(window, 'callPhantom');
            expect(window.callPhantom).not.toHaveBeenCalled();

            preview.finishLoading();
            expect(callPhantomSpy).toHaveBeenCalled();
        });

        test('should focus the viewer container', () => {
            preview.options.autoFocus = true;
            preview.viewer.containerEl = {
                focus: () => {},
            };
            sandbox.mock(preview.viewer.containerEl).expects('focus');
            preview.finishLoading();
        });

        test('should not focus the viewer container with autoFocus is false', () => {
            preview.options.autoFocus = false;
            preview.viewer.containerEl = {
                focus: () => {},
            };
            sandbox.mock(preview.viewer.containerEl).expects('focus').never();
            preview.finishLoading();
        });

        test('should hide the loading indicator', () => {
            preview.finishLoading();
            expect(stubs.hideLoadingIndicator).toHaveBeenCalled();
        });

        test('should prefetch next files', () => {
            preview.finishLoading();
            expect(stubs.prefetchNextFiles).toHaveBeenCalled();
        });

        test('should stop the timer for full document load if a file exists', () => {
            preview.file.id = 1234;
            const expectedTag = Timer.createTag(preview.file.id, LOAD_METRIC.contentLoadTime);
            jest.spyOn(Timer, 'stop');
            preview.finishLoading();
            expect(Timer.stop).toHaveBeenCalledWith(expectedTag);
        });

        test('should stop the timer for preview load if a file exists', () => {
            preview.file.id = 1234;
            const expectedTag = Timer.createTag(preview.file.id, LOAD_METRIC.previewLoadTime);
            jest.spyOn(Timer, 'stop');
            preview.finishLoading();
            expect(Timer.stop).toHaveBeenCalledWith(expectedTag);
        });

        test('should invoke emitLoadMetrics()', () => {
            stubs.emitLoadMetrics = jest.spyOn(preview, 'emitLoadMetrics');
            preview.finishLoading();
            expect(stubs.emitLoadMetrics).toHaveBeenCalled();
        });
    });

    describe('logPreviewEvent()', () => {
        beforeEach(() => {
            stubs.promiseResolve = Promise.resolve({});
            stubs.getHeaders = jest.spyOn(util, 'getHeaders');
            stubs.url = `${API_HOST}/2.0/events`;
            preview.previewOptions = {
                contentInsights: {},
            };
            stubs.eventObjectWithSession = {
                additional_information: {
                    view_session: {
                        session_id: expect.anything(),
                    },
                },
            };
        });

        test('should get the headers for the post request', () => {
            jest.spyOn(stubs.api, 'post').mockReturnValue(stubs.promiseResolve);

            preview.logPreviewEvent(0, {});
            expect(stubs.getHeaders).toHaveBeenCalled();
        });

        test('should reset the log retry count on a successful post', () => {
            jest.spyOn(Api.prototype, 'post').mockReturnValue(stubs.promiseResolve);
            preview.logRetryCount = 3;

            preview.logPreviewEvent(0, {});
            return stubs.promiseResolve.then(() => {
                expect(preview.logRetryCount).toBe(0);
            });
        });

        test('should reset the log retry count if the post fails and retry limit has been reached', () => {
            jest.spyOn(stubs.api, 'post').mockRejectedValue({});
            preview.logRetryCount = 3;
            preview.logRetryTimeout = true;

            preview.logPreviewEvent(0, {});
            return stubs.promiseResolve.catch(() => {
                expect(preview.logRetryCount).toBe(0);
                expect(preview.logRetryTimeout).toBe(true);
            });
        });

        test('should set a timeout to try to log the preview event again if post fails and the limit has not been met', () => {
            jest.spyOn(stubs.api, 'post').mockRejectedValueOnce({});
            preview.logRetryCount = 3;
            preview.logRetryTimeout = undefined;

            preview.logPreviewEvent(0, { apiHost: API_HOST });
            return stubs.promiseResolve.catch(() => {
                expect(preview.logRetryCount).toBe(4);
                expect(preview.logRetryTimeout).toBeDefined();
            });
        });

        test('should not add the sessionId prop to the event payload', () => {
            preview.viewer = {};
            jest.spyOn(Api.prototype, 'post').mockReturnValue(stubs.promiseResolve);
            preview.logPreviewEvent(0, { apiHost: API_HOST });
            return stubs.promiseResolve.then(() => {
                expect(Api.prototype.post).toHaveBeenCalledWith(
                    `${API_HOST}/2.0/events`,
                    expect.not.objectContaining(stubs.eventObjectWithSession),
                    expect.any(Object),
                );
            });
        });

        test('should add the sessionId prop to the event payload', () => {
            preview.file.id = 1234;
            preview.viewer = {
                pageTracker: new PageTracker({ isActive: true }, preview.file),
                getSessionId: null,
            };
            preview.viewer.pageTracker.init();
            preview.viewer.getSessionId = jest.fn().mockReturnValue(preview.viewer.pageTracker.getSessionId());
            jest.spyOn(Api.prototype, 'post').mockReturnValue(stubs.promiseResolve);
            preview.logPreviewEvent(0, { apiHost: API_HOST });

            return stubs.promiseResolve.then(() => {
                expect(Api.prototype.post).toHaveBeenCalledWith(
                    `${API_HOST}/2.0/events`,
                    expect.objectContaining(stubs.eventObjectWithSession),
                    expect.any(Object),
                );
            });
        });

        test('should fire the preview_event_report success event on a successful access stats post if aci enabled', () => {
            preview.viewer = {
                emit: jest.fn(),
            };
            isFeatureEnabled.mockReturnValueOnce(true);
            stubs.emit = jest.spyOn(preview.viewer, 'emit');
            jest.spyOn(Api.prototype, 'post').mockReturnValue(stubs.promiseResolve);
            preview.logPreviewEvent(0, {});

            return stubs.promiseResolve.then(() => {
                expect(stubs.emit).toHaveBeenCalledWith('preview_event_report', true);
            });
        });

        test('should not fire the preview_event_report success event on a successful access stats post if aci disabled', () => {
            preview.viewer = {
                emit: jest.fn(),
            };
            isFeatureEnabled.mockReturnValueOnce(false);
            stubs.emit = jest.spyOn(preview.viewer, 'emit');
            jest.spyOn(Api.prototype, 'post').mockReturnValue(stubs.promiseResolve);
            preview.logPreviewEvent(0, {});

            return stubs.promiseResolve.then(() => {
                expect(stubs.emit).not.toHaveBeenCalled();
            });
        });

        test('should fire the preview_event_report failed event if the post fails and retry limit has been reached', () => {
            preview.viewer = {
                emit: jest.fn(),
            };
            stubs.emit = jest.spyOn(preview.viewer, 'emit');
            jest.spyOn(stubs.api, 'post').mockRejectedValue({});
            preview.logRetryCount = 3;
            preview.logRetryTimeout = true;
            preview.logPreviewEvent(0, {});
            return stubs.promiseResolve.catch(() => {
                expect(stubs.emit).toHaveBeenCalledWith('preview_event_report', false);
            });
        });
        test('should not call emit viewer event on logPreviewEvent if preview was hidden and viewer was destroyed', () => {
            preview.viewer = {
                emit: jest.fn(),
                destroy: jest.fn(),
            };

            stubs.emit = jest.spyOn(preview.viewer, 'emit');
            stubs.destroy = jest.spyOn(preview.viewer, 'destroy');

            preview.hide();
            preview.pageTrackerReporter(true);

            expect(stubs.destroy).toHaveBeenCalled();
            expect(stubs.emit).not.toHaveBeenCalled();
        });
    });

    describe('handleFetchError()', () => {
        beforeEach(() => {
            jest.useFakeTimers();

            stubs.uncacheFile = jest.spyOn(file, 'uncacheFile').mockImplementation();
            stubs.triggerError = jest.spyOn(preview, 'triggerError').mockImplementation();
            stubs.load = jest.spyOn(preview, 'load').mockImplementation();
            stubs.error = {
                response: {
                    status: 400,
                },
            };
        });

        test('should do nothing if the preview is closed', () => {
            preview.file = {
                id: '0',
            };
            preview.open = false;

            preview.handleFetchError(stubs.error);
            expect(stubs.uncacheFile).not.toHaveBeenCalled();
        });

        test('should clear the current file from the cache', () => {
            preview.file = {
                id: '0',
            };
            preview.open = true;

            preview.handleFetchError(stubs.error);
            expect(stubs.uncacheFile).toHaveBeenCalled();
        });

        test('should trigger an error if we have hit our retry count limit', () => {
            preview.file = {
                id: '0',
            };
            preview.open = true;
            preview.retryCount = 6;

            preview.handleFetchError(stubs.error);
            expect(stubs.triggerError).toHaveBeenCalled();
        });

        test('should trigger a rate limit error if the status code is 429', () => {
            preview.file = {
                id: '0',
            };
            preview.open = true;
            preview.retryCount = 6;
            stubs.error.response.status = 429;

            preview.handleFetchError(stubs.error);
            try {
                expect(stubs.triggerError).toHaveBeenCalledWith(new Error(__('error_rate_limit')));
            } catch (e) {
                /* no op */
            }
        });

        test('should reset a timeout that tries to load the file again', () => {
            preview.file = {
                id: '0',
            };
            preview.open = true;
            preview.retryCount = 1;
            preview.file.id = 1;

            preview.handleFetchError(stubs.error);
            expect(stubs.triggerError).not.toHaveBeenCalled();

            jest.advanceTimersByTime(2001);
            expect(stubs.load).toHaveBeenCalledWith(1);
        });

        test('should not load the file again after hide cancels a pending retry', () => {
            preview.file = {
                id: '0',
            };
            preview.open = true;
            preview.retryCount = 1;

            preview.handleFetchError(stubs.error);
            preview.hide();

            jest.advanceTimersByTime(10000);
            expect(stubs.load).not.toHaveBeenCalled();
        });

        test('should retry using full jitter', () => {
            preview.file = {
                id: '0',
            };
            preview.open = true;
            preview.retryCount = 3;

            preview.handleFetchError(stubs.error);

            jest.advanceTimersByTime(8001);
            expect(stubs.load).toHaveBeenCalled();
        });

        test.each(['retry-after', 'Retry-After'])(
            'should retry after length specified in %s header if set',
            retryAfter => {
                preview.file = {
                    id: '0',
                };
                stubs.error.headers = {
                    get: sandbox.stub().withArgs(retryAfter).returns(5),
                };
                preview.open = true;
                preview.retryCount = 1;

                preview.handleFetchError(stubs.error);

                jest.advanceTimersByTime(4000);
                expect(stubs.load).not.toHaveBeenCalled();

                jest.advanceTimersByTime(5001);
                expect(stubs.load).toHaveBeenCalled();
            },
        );
    });

    describe('triggerError()', () => {
        const ErrorViewer = {
            load: jest.fn(),
            addListener: jest.fn(),
            setup: jest.fn(),
        };

        beforeEach(() => {
            stubs.uncacheFile = jest.spyOn(file, 'uncacheFile');
            stubs.destroy = jest.spyOn(preview, 'destroy');
            stubs.finishLoading = jest.spyOn(preview, 'finishLoading');
            stubs.getErrorViewer = jest.spyOn(preview, 'getErrorViewer').mockReturnValue(ErrorViewer);
            stubs.promiseResolve = Promise.resolve();
            stubs.hideLoadingIndicator = jest.spyOn(preview.ui, 'hideLoadingIndicator').mockImplementation();
            stubs.checkPermission = jest.spyOn(file, 'checkPermission');
            stubs.showDownloadButton = jest.spyOn(preview.ui, 'showDownloadButton').mockImplementation();
            stubs.emit = jest.spyOn(preview, 'emit');
            stubs.emitPreviewError = jest.spyOn(preview, 'emitPreviewError').mockImplementation();
            stubs.attachViewerListeners = jest.spyOn(preview, 'attachViewerListeners');
            stubs.setupUI = jest.spyOn(preview, 'setupUI');

            preview.open = true;
        });

        test('should only log an error if the preview is closed', () => {
            preview.open = false;

            preview.triggerError(new PreviewError('fail'));
            expect(stubs.uncacheFile).not.toHaveBeenCalled();
            expect(stubs.destroy).not.toHaveBeenCalled();
            expect(stubs.emitPreviewError).toHaveBeenCalled();
        });

        test('should only log an error if the error is silent', () => {
            preview.triggerError(new PreviewError('fail', '', { silent: true }));
            expect(stubs.uncacheFile).not.toHaveBeenCalled();
            expect(stubs.destroy).not.toHaveBeenCalled();
            expect(stubs.emitPreviewError).toHaveBeenCalled();
        });

        test('should prevent any other viewers from loading, clear the cache, complete postload tasks, and destroy anything still visible', () => {
            preview.triggerError();
            expect(preview.open).toBe(false);
            expect(stubs.uncacheFile).toHaveBeenCalled();
            expect(stubs.destroy).toHaveBeenCalled();
            expect(stubs.setupUI).toHaveBeenCalled();
        });

        test('should get the error viewer, attach viewer listeners, and load the error viewer', () => {
            const err = new PreviewError();
            preview.triggerError(err);

            expect(stubs.getErrorViewer).toHaveBeenCalled();
            expect(stubs.attachViewerListeners).toHaveBeenCalled();
            expect(ErrorViewer.load).toHaveBeenCalledWith(err);
        });
    });

    describe('emitLogEvent()', () => {
        beforeEach(() => {
            jest.spyOn(preview, 'emit');
        });

        test('should emit an event containing correct file info properties', () => {
            preview.file = { id: '12345' };
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    content_type: '',
                    extension: '',
                    file_id: '12345',
                    file_version_id: '',
                }),
            );
        });

        test('should use empty string for file_id, if no file', () => {
            preview.file = undefined;
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    file_id: '',
                }),
            );
        });

        test('should use empty string for file_version_id, if no file version', () => {
            preview.file = {
                id: '12345',
                file_version: undefined,
            };
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    file_version_id: '',
                }),
            );
        });

        test('should use empty string for rep_type, if no representation type available in viewer options', () => {
            preview.file = {
                id: '12345',
            };
            preview.viewer = {};
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    rep_type: '',
                }),
            );
        });

        test('should include current_page_number from viewer.pdfViewer.currentPageNumber', () => {
            preview.file = { id: '12345' };
            preview.viewer = {
                pdfViewer: {
                    currentPageNumber: 5,
                },
            };
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    current_page_number: 5,
                }),
            );
        });

        test('should use empty string for current_page_number when pdfViewer is not available', () => {
            preview.file = { id: '12345' };
            preview.viewer = {};
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    current_page_number: '',
                }),
            );
        });

        test('should include file_size from file.size', () => {
            preview.file = {
                id: '12345',
                size: 1024000,
            };
            preview.viewer = {};
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    file_size: 1024000,
                }),
            );
        });

        test('should use empty string for file_size when file.size is not available', () => {
            preview.file = {
                id: '12345',
                // size not set
            };
            preview.viewer = {};
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    file_size: '',
                }),
            );
        });

        test('should include total_pages from viewer.pdfViewer.pdfDocument.numPages', () => {
            preview.file = { id: '12345' };
            preview.viewer = {
                pdfViewer: {
                    pdfDocument: {
                        numPages: 25,
                    },
                },
            };
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    total_pages: 25,
                }),
            );
        });

        test.each([
            [
                'pdfDocument not available',
                {
                    pdfViewer: {
                        /* pdfDocument not set */
                    },
                },
            ],
            ['pdfViewer not available', {}],
        ])('should use empty string for total_pages when %s', (description, viewer) => {
            preview.file = { id: '12345' };
            preview.viewer = viewer;
            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    total_pages: '',
                }),
            );
        });

        test('should NOT include prefetch_status or preload_status on generic events', () => {
            preview.file = { id: '12345' };
            preview.options.preloadStatus = CACHE_STATUS.HIT;
            preview.logger = { log: { cache: { hit: true } } };

            preview.emitLogEvent('test');

            const payload = preview.emit.mock.calls[0][1];
            expect(payload).not.toHaveProperty('preload_status');
            expect(payload).not.toHaveProperty('prefetch_status');
        });

        test('should include host-supplied monitoring dimensions when set', () => {
            preview.file = { id: '12345' };
            preview.options.accessPattern = 'file_list';
            preview.options.previewMode = 'default';
            preview.options.sharedLinkAuth = 'na';
            preview.options.clientName = 'enduserapp';

            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    access_pattern: 'file_list',
                    client_name: 'enduserapp',
                    preview_mode: 'default',
                    shared_link_auth: 'na',
                }),
            );
        });

        test('should pass through undefined when host does not supply a dimension', () => {
            preview.file = { id: '12345' };
            preview.options.accessPattern = undefined;
            preview.options.previewMode = undefined;
            preview.options.sharedLinkAuth = undefined;
            preview.options.clientName = undefined;

            preview.emitLogEvent('test');

            const payload = preview.emit.mock.calls[0][1];
            expect(payload.access_pattern).toBeUndefined();
            expect(payload.preview_mode).toBeUndefined();
            expect(payload.shared_link_auth).toBeUndefined();
            expect(payload.client_name).toBeUndefined();
        });

        test('should report every Blueprint migration wave that is on', () => {
            preview.file = { id: '12345' };
            isFeatureEnabled.mockImplementation((_, feature) =>
                ['blueprintMigrationControlsBar.enabled', 'blueprintMigrationMediaControls.enabled'].includes(feature),
            );

            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    blueprint_archive: false,
                    blueprint_controls_bar: true,
                    blueprint_media_controls: true,
                    blueprint_supporting_ui: false,
                }),
            );
        });

        test('should report the waves that are off rather than leaving them out', () => {
            preview.file = { id: '12345' };
            isFeatureEnabled.mockReturnValue(false);

            preview.emitLogEvent('test');

            expect(preview.emit).toHaveBeenCalledWith(
                'test',
                expect.objectContaining({
                    blueprint_archive: false,
                    blueprint_controls_bar: false,
                    blueprint_media_controls: false,
                    blueprint_supporting_ui: false,
                }),
            );
        });
    });

    describe('emitPreviewError()', () => {
        test('should emit a "preview_error" message with an object describing the error', done => {
            const code = 'an_error';
            const displayMessage = 'Oh no!';
            const error = new PreviewError(code, displayMessage);

            preview.on('preview_error', data => {
                expect(data.error.code).toBe('an_error');
                expect(data.error.displayMessage).toBe('Oh no!');
                done();
            });

            preview.emitPreviewError(error);
        });

        test('should emit a "preview_error" message with info about the preview session', done => {
            const fileId = '1234';
            const fileVersionId = '999';

            preview.file = {
                id: fileId,
                file_version: {
                    id: fileVersionId,
                },
            };

            preview.on('preview_error', data => {
                expect(data.file_id).toBe(fileId);
                expect(data.file_version_id).toBe(fileVersionId);
                done();
            });

            preview.emitPreviewError({});
        });

        test('should use a default browser error code if none is present', done => {
            preview.on('preview_error', data => {
                expect(data.error.code).toBe(ERROR_CODE.BROWSER_GENERIC);
                done();
            });

            preview.emitPreviewError({});
        });

        test('should strip any auth from the message and displayMessage if it is present', done => {
            const message = 'A message';
            const displayMessage = 'A display message';
            const auth = 'access_token="1234abcd"';
            const filtered = 'access_token=[FILTERED]';
            preview.on('preview_error', data => {
                expect(data.error.message).toBe(`${message}?${filtered}`);
                expect(data.error.displayMessage).toBe(`${displayMessage}?${filtered}`);
                done();
            });

            const error = new PreviewError('bad_thing', `${displayMessage}?${auth}`, {}, `${message}?${auth}`);
            preview.emitPreviewError(error);
        });

        test('should tag errors with preload_status=hit when host supplied preloadStatus=hit', done => {
            preview.file = { id: '12345' };
            preview.options.preloadStatus = CACHE_STATUS.HIT;
            preview.logger = { log: { cache: { hit: true } } };

            preview.on('preview_error', data => {
                expect(data.preload_status).toBe(CACHE_STATUS.HIT);
                expect(data.prefetch_status).toBe('hit');
                done();
            });

            preview.emitPreviewError({});
        });

        test('should tag errors with miss by default', done => {
            preview.file = { id: '12345' };

            preview.on('preview_error', data => {
                expect(data.preload_status).toBe(CACHE_STATUS.MISS);
                expect(data.prefetch_status).toBe('miss');
                done();
            });

            preview.emitPreviewError({});
        });
    });

    describe('emitLoadMetrics()', () => {
        const fileId = 123456;

        beforeEach(() => {
            preview.file = {
                id: fileId,
            };
        });

        afterEach(() => {
            Timer.reset();
        });

        test('should do nothing and escape early if no file or file id', () => {
            jest.spyOn(Timer, 'reset');
            jest.spyOn(preview, 'emit');
            preview.file = undefined;
            preview.emitLoadMetrics();
            expect(Timer.reset).not.toHaveBeenCalled();
            expect(preview.emit).not.toHaveBeenCalled();
        });

        test('should emit a preview_metric event', done => {
            preview.once(PREVIEW_METRIC, () => {
                done();
            });
            preview.emitLoadMetrics();
        });

        test('should emit a preview_metric event with event_name "load"', done => {
            preview.once(PREVIEW_METRIC, metric => {
                expect(metric.event_name).toBe(LOAD_METRIC.previewLoadEvent);
                done();
            });
            preview.emitLoadMetrics();
        });

        test('should emit a preview_metric event tagged with the Blueprint migration waves', done => {
            isFeatureEnabled.mockImplementation((_, feature) => feature === 'blueprintMigrationControlsBar.enabled');

            preview.once(PREVIEW_METRIC, metric => {
                expect(metric.blueprint_controls_bar).toBe(true);
                expect(metric.blueprint_media_controls).toBe(false);
                done();
            });
            preview.emitLoadMetrics();
        });

        test('should emit a preview_metric event with an object, with all of the proper load properties', done => {
            preview.once(PREVIEW_METRIC, metric => {
                expect(metric[LOAD_METRIC.fileInfoTime]).toBeDefined();
                expect(metric[LOAD_METRIC.convertTime]).toBeDefined();
                expect(metric[LOAD_METRIC.downloadResponseTime]).toBeDefined();
                expect(metric[LOAD_METRIC.contentLoadTime]).toBeDefined();
                expect(metric.value).toBeDefined();
                done();
            });
            preview.emitLoadMetrics();
        });

        test('should reset the Timer', () => {
            jest.spyOn(Timer, 'reset');
            jest.spyOn(preview, 'emit');
            preview.emitLoadMetrics();
            expect(Timer.reset).toHaveBeenCalled();
            expect(preview.emit).toHaveBeenCalled();
        });

        test('should not re-emit load metrics when called twice in the same session', () => {
            jest.spyOn(preview, 'emit');

            preview.emitLoadMetrics();
            const firstCallCount = preview.emit.mock.calls.length;
            preview.emitLoadMetrics();

            expect(preview.emit.mock.calls.length).toBe(firstCallCount);
        });

        test('should emit preview_preload_outcome with preload_status=hit when host supplied preloadStatus=hit', () => {
            preview.options.preloadStatus = CACHE_STATUS.HIT;
            jest.spyOn(preview, 'emit');

            preview.emitLoadMetrics();

            const outcomeCall = preview.emit.mock.calls.find(
                ([name, payload]) => name === PREVIEW_METRIC && payload.event_name === PREVIEW_PRELOAD_OUTCOME_EVENT,
            );
            expect(outcomeCall).toBeDefined();
            expect(outcomeCall[1].preload_status).toBe(CACHE_STATUS.HIT);
        });

        test('should emit preview_preload_outcome with preload_status=miss when host did not supply preloadStatus', () => {
            jest.spyOn(preview, 'emit');

            preview.emitLoadMetrics();

            const outcomeCall = preview.emit.mock.calls.find(
                ([name, payload]) => name === PREVIEW_METRIC && payload.event_name === PREVIEW_PRELOAD_OUTCOME_EVENT,
            );
            expect(outcomeCall).toBeDefined();
            expect(outcomeCall[1].preload_status).toBe(CACHE_STATUS.MISS);
        });

        test('should tag the load event from host preloadStatus and logger.cache.hit', () => {
            preview.options.preloadStatus = CACHE_STATUS.HIT;
            preview.logger = { log: { cache: { hit: true } } };
            jest.spyOn(preview, 'emit');

            preview.emitLoadMetrics();

            const loadCall = preview.emit.mock.calls.find(
                ([name, payload]) => name === PREVIEW_METRIC && payload.event_name === LOAD_METRIC.previewLoadEvent,
            );
            expect(loadCall).toBeDefined();
            expect(loadCall[1].preload_status).toBe(CACHE_STATUS.HIT);
            expect(loadCall[1].prefetch_status).toBe('hit');
        });

        describe('timing reliability', () => {
            const previewLoadTag = Timer.createTag(fileId, LOAD_METRIC.previewLoadTime);
            const fileInfoTag = Timer.createTag(fileId, LOAD_METRIC.fileInfoTime);

            const setTime = (tag, elapsed, wasHidden = false) => {
                Timer.times[tag] = { start: 0, end: elapsed, elapsed, wasHidden };
            };

            const getLoadMetric = () =>
                preview.emit.mock.calls.find(
                    ([name, payload]) => name === PREVIEW_METRIC && payload.event_name === LOAD_METRIC.previewLoadEvent,
                )[1];

            beforeEach(() => {
                jest.spyOn(preview, 'emit');
            });

            test('should not flag a normal foreground load', () => {
                setTime(previewLoadTag, 1200);

                preview.emitLoadMetrics();

                expect(getLoadMetric().value).toBe(1200);
                expect(getLoadMetric()).not.toHaveProperty('unreliable_timing');
            });

            test('should not flag a slow foreground load under the ceiling', () => {
                setTime(previewLoadTag, 9 * 60 * 1000);

                preview.emitLoadMetrics();

                expect(getLoadMetric()).not.toHaveProperty('unreliable_timing');
            });

            test('should flag a load that was hidden at start or mid-load, but still emit it', () => {
                setTime(previewLoadTag, 45000, true);

                preview.emitLoadMetrics();

                expect(getLoadMetric().unreliable_timing).toBe(true);
                expect(getLoadMetric().value).toBe(45000);
                expect(preview.emit).toHaveBeenCalledWith(
                    PREVIEW_METRIC,
                    expect.objectContaining({ event_name: PREVIEW_PRELOAD_OUTCOME_EVENT }),
                );
            });

            test('should flag a sleep/wake duration above the ceiling', () => {
                setTime(previewLoadTag, 1960409170);

                preview.emitLoadMetrics();

                expect(getLoadMetric().unreliable_timing).toBe(true);
            });

            test('should flag a load whose sub-timing was hidden', () => {
                setTime(previewLoadTag, 1200);
                setTime(fileInfoTag, 300, true);

                preview.emitLoadMetrics();

                expect(getLoadMetric().unreliable_timing).toBe(true);
            });

            test('should ignore a hidden timer that never produced a time', () => {
                Timer.times[previewLoadTag] = { start: 0, end: undefined, elapsed: undefined, wasHidden: true };

                preview.emitLoadMetrics();

                expect(getLoadMetric().value).toBe(0);
                expect(getLoadMetric()).not.toHaveProperty('unreliable_timing');
            });

            test('should measure the next load cleanly after a backgrounded load', () => {
                Timer.start(previewLoadTag);
                Timer.get(previewLoadTag).wasHidden = true;
                Timer.stop(previewLoadTag);
                preview.emitLoadMetrics();
                expect(getLoadMetric().unreliable_timing).toBe(true);

                preview.emit.mockClear();
                preview.loadMetricsEmitted = false;
                Timer.start(previewLoadTag);
                Timer.stop(previewLoadTag);
                preview.emitLoadMetrics();

                expect(getLoadMetric()).not.toHaveProperty('unreliable_timing');
            });
        });

        test('should tag load event miss by default', () => {
            jest.spyOn(preview, 'emit');

            preview.emitLoadMetrics();

            const loadCall = preview.emit.mock.calls.find(
                ([name, payload]) => name === PREVIEW_METRIC && payload.event_name === LOAD_METRIC.previewLoadEvent,
            );
            expect(loadCall).toBeDefined();
            expect(loadCall[1].preload_status).toBe(CACHE_STATUS.MISS);
            expect(loadCall[1].prefetch_status).toBe('miss');
        });
    });

    describe('getRequestHeaders()', () => {
        beforeEach(() => {
            stubs.canPlayDash = jest.spyOn(Browser, 'canPlayDash').mockReturnValue(false);
            stubs.getHeaders = jest.spyOn(util, 'getHeaders');
            stubs.headers = {
                'X-Rep-Hints':
                    '[3d][ocr_pdf][pdf][text][mp3][json][jpg?dimensions=1024x1024&paged=false][jpg?dimensions=2048x2048,png?dimensions=2048x2048]',
            };

            preview.options.sharedLink = 'link';
            preview.options.sharedLinkPassword = 'Passw0rd!';
            preview.options.token = 'previewtoken';
        });

        test('should get headers with the provided token', () => {
            stubs.headers['X-Rep-Hints'] += '[mp4]';

            preview.getRequestHeaders('token');
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'token', 'link', 'Passw0rd!');
        });

        test('should get headers with the options token if none are provided', () => {
            stubs.headers['X-Rep-Hints'] += '[mp4]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should add dash hints if the browser supports dash', () => {
            stubs.canPlayDash.mockReturnValue(true);
            stubs.headers['X-Rep-Hints'] += '[dash,mp4][filmstrip]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should request filmstrip_v2 alongside filmstrip when filmstrip v2 and video player v2 are enabled', () => {
            stubs.canPlayDash.mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, feature) => FILMSTRIP_V2_FEATURES.includes(feature));
            preview.options.viewers = { Dash: { useReactControls: true } };
            stubs.headers['X-Rep-Hints'] += '[dash,mp4][filmstrip][filmstrip_v2]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test.each`
            name                                      | enabledFeatures                                        | useReactControls
            ${'filmstrip v2 without video player v2'} | ${['useFilmstripV2.enabled']}                          | ${true}
            ${'video player v2 without filmstrip v2'} | ${['videoPlayerV2.enabled']}                           | ${true}
            ${'the Blueprint media controls off'}     | ${['useFilmstripV2.enabled', 'videoPlayerV2.enabled']} | ${true}
            ${'the React controls off'}               | ${FILMSTRIP_V2_FEATURES}                               | ${false}
        `('should keep the filmstrip hint with $name', ({ enabledFeatures, useReactControls }) => {
            stubs.canPlayDash.mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, feature) => enabledFeatures.includes(feature));
            preview.options.viewers = { Dash: { useReactControls } };
            stubs.headers['X-Rep-Hints'] += '[dash,mp4][filmstrip]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should not request either filmstrip without dash', () => {
            isFeatureEnabled.mockImplementation((_, feature) => FILMSTRIP_V2_FEATURES.includes(feature));
            stubs.headers['X-Rep-Hints'] += '[mp4]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should add extracted_text hint when ai transcription for video subtitles is enabled', () => {
            stubs.canPlayDash.mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, feature) => feature === 'aiTranscriptionForVideoSubtitles');
            stubs.headers['X-Rep-Hints'] += '[dash,mp4][filmstrip][extracted_text]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
            expect(isFeatureEnabled).toHaveBeenCalledWith(preview.options.features, 'aiTranscriptionForVideoSubtitles');
        });

        test('should add waveform hint when audio player v2 is enabled', () => {
            isFeatureEnabled.mockImplementation((_, feature) => feature === 'audioPlayerV2.enabled');
            stubs.headers['X-Rep-Hints'] += '[mp4][waveform]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
            expect(isFeatureEnabled).toHaveBeenCalledWith(preview.options.features, 'audioPlayerV2.enabled');
        });

        test('should add waveform hint with dash filmstrip when audio player v2 is enabled', () => {
            stubs.canPlayDash.mockReturnValue(true);
            isFeatureEnabled.mockImplementation((_, feature) => feature === 'audioPlayerV2.enabled');
            stubs.headers['X-Rep-Hints'] += '[dash,mp4][filmstrip][waveform]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should not add waveform hint when audio player v2 is disabled', () => {
            isFeatureEnabled.mockReturnValue(false);
            stubs.headers['X-Rep-Hints'] += '[mp4]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should not add extracted_text hint when ai transcription for video subtitles is disabled', () => {
            stubs.canPlayDash.mockReturnValue(true);
            isFeatureEnabled.mockReturnValue(false);
            stubs.headers['X-Rep-Hints'] += '[dash,mp4][filmstrip]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });

        test('should not add dash hints if the browser supports dash but dash is disabled', () => {
            stubs.canPlayDash.mockReturnValue(true);
            preview.disabledViewers.Dash = 1;
            stubs.headers['X-Rep-Hints'] += '[mp4]';

            preview.getRequestHeaders();
            expect(stubs.getHeaders).toHaveBeenCalledWith(stubs.headers, 'previewtoken', 'link', 'Passw0rd!');
        });
    });

    describe('prefetchNextFiles()', () => {
        beforeEach(() => {
            stubs.getTokensPromiseResolve = Promise.resolve({
                0: 'token0',
                1: 'token1',
                2: 'token2',
                3: 'token3',
                4: 'token4',
                5: 'token5',
            });

            stubs.getTokens = jest.spyOn(tokens, 'default');

            stubs.getPromiseResolve = Promise.resolve({
                id: 0,
            });

            stubs.get = jest.spyOn(Api.prototype, 'get').mockReturnValue(stubs.getPromiseResolve);
            stubs.getURL = jest.spyOn(file, 'getURL');
            stubs.getRequestHeaders = jest.spyOn(preview, 'getRequestHeaders');
            stubs.set = jest.spyOn(preview.cache, 'set');
            stubs.prefetch = jest.spyOn(preview, 'prefetch');
            preview.prefetchedCollection = [];
        });

        test('should not prefetch if there are less than 2 files to prefetch', () => {
            preview.collection = [1];

            preview.prefetchNextFiles();
            expect(stubs.getTokens).not.toHaveBeenCalled();
        });

        test('should not prefetch when skipServerUpdate option is present', () => {
            preview.options.skipServerUpdate = true;

            preview.prefetchNextFiles();
            expect(stubs.getTokens).not.toHaveBeenCalled();
        });

        test('should do nothing if there are no new files to prefetch', () => {
            preview.file = {
                id: 3,
            };

            preview.collection = [1, 2, 3];

            preview.prefetchNextFiles();
            expect(stubs.getTokens).not.toHaveBeenCalled();
        });

        test('should get tokens for the next PREFETCH_COUNT files in the collection', () => {
            stubs.getTokens.mockReturnValue(stubs.getTokensPromiseResolve);
            preview.file = {
                id: 0,
            };
            preview.previewOptions.token = 'token';
            preview.collection = [0, 1, 2, 3, 4, 5];

            preview.prefetchNextFiles();
            return stubs.getTokensPromiseResolve.then(() => {
                expect(stubs.getTokens).toHaveBeenCalledWith([1, 2, 3, 4], 'token');
            });
        });

        test('should get info for the next PREFETCH_COUNT files', () => {
            stubs.getTokens.mockReturnValue(stubs.getTokensPromiseResolve);
            preview.file = {
                id: 0,
            };
            preview.previewOptions.token = 'token';
            preview.collection = [0, 1, 2, 3, 4, 5];

            preview.prefetchNextFiles();
            return stubs.getTokensPromiseResolve.then(() => {
                expect(stubs.getRequestHeaders).toHaveBeenCalledTimes(PREFETCH_COUNT);
                expect(stubs.get).toHaveBeenCalledTimes(PREFETCH_COUNT);
            });
        });

        test('should set the cache, add to the prefetched collection, and prefetch the actual content', () => {
            stubs.getTokens.mockReturnValue(stubs.getTokensPromiseResolve);
            preview.file = {
                id: 0,
            };
            preview.previewOptions.token = 'token';
            preview.collection = [0, 1, 2, 3, 4, 5];

            preview.prefetchNextFiles();
            return stubs.getTokensPromiseResolve.then(() => {
                return stubs.getPromiseResolve.then(() => {
                    expect(stubs.set).toHaveBeenCalledTimes(PREFETCH_COUNT);
                    expect(stubs.prefetch).toHaveBeenCalledTimes(PREFETCH_COUNT);
                    expect(preview.prefetchedCollection.length).toBe(PREFETCH_COUNT);
                });
            });
        });
    });

    describe('getGlobalMousemoveHandler()', () => {
        test("should clear the timeout handler and do nothing if the container doesn't exist", () => {
            preview.container = false;

            const handler = preview.getGlobalMousemoveHandler();
            handler();
            expect(preview.timeoutHandler).toBeUndefined();
        });

        test('should remove the navigation arrows', () => {
            preview.viewer = {
                allowNavigationArrows: jest.fn(() => false),
            };

            const handler = preview.getGlobalMousemoveHandler();
            handler();
            expect(preview.container.classList.contains(CLASS_NAVIGATION_VISIBILITY)).toBe(false);
        });

        test("should add the navigation arrows back if the viewer allows them or we aren't previewing", () => {
            preview.viewer = false;

            let handler = preview.getGlobalMousemoveHandler();
            handler();
            expect(preview.container.classList.contains(CLASS_NAVIGATION_VISIBILITY)).toBe(true);

            preview.viewer = {
                allowNavigationArrows: jest.fn(() => true),
            };

            handler = preview.getGlobalMousemoveHandler();
            handler();
            expect(preview.container.classList.contains(CLASS_NAVIGATION_VISIBILITY)).toBe(true);
        });

        test('should set a timeout to remove the arrows if the container exists', () => {
            jest.useFakeTimers();

            const handler = preview.getGlobalMousemoveHandler();
            preview.viewer = {
                allowNavigationArrows: jest.fn(),
            };

            handler();
            jest.advanceTimersByTime(MOUSEMOVE_THROTTLE + 1);

            expect(preview.container.classList.contains(CLASS_NAVIGATION_VISIBILITY)).toBe(false);
        });
    });

    describe('navigateToIndex()', () => {
        beforeEach(() => {
            stubs.emit = jest.spyOn(preview, 'emit');
            stubs.load = jest.spyOn(preview, 'load');

            preview.count = {
                navigation: 0,
            };

            preview.collection = ['file', 'file2', 'file3'];
        });

        test('should do nothing if the collection is invalid', () => {
            preview.collection = 'foo';
            preview.navigateToIndex(1);
            expect(stubs.emit).not.toHaveBeenCalled();

            preview.collection = [];
            preview.navigateToIndex(1);
            expect(stubs.emit).not.toHaveBeenCalled();
        });

        test('should emit the navigation event', () => {
            preview.navigateToIndex(1);
            expect(stubs.emit).toHaveBeenCalled();
        });

        test('should increment the navigation count', () => {
            preview.navigateToIndex(1);
            expect(preview.count.navigation).toBe(1);
        });

        test('should load the requested file', () => {
            preview.navigateToIndex(2);
            expect(stubs.load).toHaveBeenCalledWith('file3');
        });
    });

    describe('navigateLeft()', () => {
        beforeEach(() => {
            stubs.navigateToIndex = jest.spyOn(preview, 'navigateToIndex');
            preview.file = {
                id: 1,
            };
            preview.collection = [3, 2, 1];
        });

        test('should navigate to index if it is not the first file in the collection', () => {
            preview.navigateLeft();
            expect(stubs.navigateToIndex).toHaveBeenCalled();
        });

        test('should not navigate to index if it is the first file in the collection', () => {
            preview.collection = [1, 2, 3];

            preview.navigateLeft();
            expect(stubs.navigateToIndex).not.toHaveBeenCalled();
        });
    });

    describe('navigateRight()', () => {
        beforeEach(() => {
            stubs.navigateToIndex = jest.spyOn(preview, 'navigateToIndex');
            preview.file.id = 1;
            preview.collection = [1, 2, 3];
        });

        test('should navigate to index if it is not the last file in the collection', () => {
            preview.navigateRight();
            expect(stubs.navigateToIndex).toHaveBeenCalled();
        });

        test('should not navigate to index if it is the last file in the collection', () => {
            preview.collection = [3, 2, 1];

            preview.navigateRight();
            expect(stubs.navigateToIndex).not.toHaveBeenCalled();
        });
    });

    describe('getLoader()', () => {
        test('should return the first capable loader based on file info', () => {
            preview.loaders = [
                {
                    name: 'error',
                    canLoad: jest.fn(() => false),
                },
                {
                    name: 'text',
                    canLoad: jest.fn(() => false),
                },
                {
                    name: 'csv',
                    canLoad: jest.fn(() => true),
                },
            ];
            preview.options.viewers = { viewer: {} };

            const loader = preview.getLoader('file');

            expect(loader.name).toBe('csv');
            preview.loaders.forEach(loaderMock => {
                expect(loaderMock.canLoad).toHaveBeenCalledWith('file', ['Office'], { viewer: {} });
            });
        });

        test('should not return a loader for dxf files when the dxfPreview feature is off', () => {
            preview.loaders = [{ canLoad: jest.fn(() => true) }];
            isFeatureEnabled.mockReturnValue(false);

            expect(preview.getLoader({ extension: 'dxf' })).toBeUndefined();
            expect(preview.loaders[0].canLoad).not.toHaveBeenCalled();
        });

        test('should return a loader for dxf files when the dxfPreview feature is on', () => {
            const loader = { canLoad: jest.fn(() => true) };
            preview.loaders = [loader];
            isFeatureEnabled.mockImplementation((_, name) => name === 'dxfPreview.enabled');

            expect(preview.getLoader({ extension: 'dxf' })).toBe(loader);
        });
    });

    describe('keydownHandler()', () => {
        beforeEach(() => {
            stubs.decodeKeydown = jest.spyOn(util, 'decodeKeydown');
            stubs.navigateLeft = jest.spyOn(preview, 'navigateLeft');
            stubs.navigateRight = jest.spyOn(preview, 'navigateRight');
            stubs.event = {
                preventDefault: jest.fn(),
                stopPropagation: jest.fn(),
                target: {
                    getAttribute: jest.fn(),
                    nodeName: KEYDOWN_EXCEPTIONS[0],
                },
            };

            preview.options.useHotkeys = true;
            preview.viewer = {};
        });

        test('should do nothing if keyboard shortcuts are disabled', () => {
            preview.options.useHotkeys = false;

            preview.keydownHandler({ target: undefined });
            expect(stubs.decodeKeydown).not.toHaveBeenCalled();
        });

        test('should do nothing if there is no target', () => {
            preview.keydownHandler({ target: undefined });
            expect(stubs.decodeKeydown).not.toHaveBeenCalled();
        });

        test('should do nothing if there is no target or the target is a keydown exception', () => {
            preview.keydownHandler(stubs.event);
            expect(stubs.decodeKeydown).not.toHaveBeenCalled();
        });

        describe('read-only PDF form field', () => {
            beforeEach(() => {
                const annotationLayer = document.createElement('div');
                annotationLayer.className = 'annotationLayer';
                const field = document.createElement('textarea');
                field.readOnly = true;
                annotationLayer.appendChild(field);
                stubs.event.target = field;
            });

            test('should send hotkeys from the field to the viewer', () => {
                stubs.event.key = ']';
                stubs.decodeKeydown.mockReturnValue(']');
                preview.viewer.onKeydown = jest.fn().mockReturnValue(true);

                preview.keydownHandler(stubs.event);
                expect(preview.viewer.onKeydown).toHaveBeenCalledWith(']', stubs.event);
                expect(stubs.event.preventDefault).toHaveBeenCalled();
            });

            test.each(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'])(
                'should leave %s to move the caret in the field',
                key => {
                    stubs.event.key = key;
                    preview.viewer.onKeydown = jest.fn();

                    preview.keydownHandler(stubs.event);
                    expect(stubs.decodeKeydown).not.toHaveBeenCalled();
                    expect(preview.viewer.onKeydown).not.toHaveBeenCalled();
                    expect(stubs.navigateRight).not.toHaveBeenCalled();
                    expect(stubs.event.preventDefault).not.toHaveBeenCalled();
                },
            );
        });

        test('should do nothing if the target is a read-only input outside of a PDF', () => {
            const input = document.createElement('input');
            input.readOnly = true;
            stubs.event.target = input;

            preview.keydownHandler(stubs.event);
            expect(stubs.decodeKeydown).not.toHaveBeenCalled();
        });

        test('should do nothing if the target is an editable field in a PDF', () => {
            const annotationLayer = document.createElement('div');
            annotationLayer.className = 'annotationLayer';
            const field = document.createElement('input');
            annotationLayer.appendChild(field);
            stubs.event.target = field;

            preview.keydownHandler(stubs.event);
            expect(stubs.decodeKeydown).not.toHaveBeenCalled();
        });

        test('should do nothing if the target is a content editable div', () => {
            stubs.event.target.nodeName = 'DIV';
            stubs.event.target.getAttribute = jest.fn(() => true);

            preview.keydownHandler(stubs.event);
            expect(stubs.decodeKeydown).not.toHaveBeenCalled();
        });

        test('should do nothing if the target is not a decodable key', () => {
            preview.viewer.onKeydown = jest.fn(() => false);
            stubs.event.target.nodeName = 'ArrowLeft';
            stubs.decodeKeydown.mockReturnValue(false);

            preview.keydownHandler(stubs.event);
            expect(stubs.event.preventDefault).not.toHaveBeenCalled();
        });

        test('should navigate left is key is ArrowLeft and the event has not been consumed', () => {
            preview.viewer.onKeydown = jest.fn(() => false);
            stubs.event.target.nodeName = 'ArrowLeft';
            stubs.decodeKeydown.mockReturnValue('ArrowLeft');

            preview.keydownHandler(stubs.event);
            expect(stubs.navigateLeft).toHaveBeenCalled();
        });

        test('should navigate right is key is ArrowRight and the event has not been consumed', () => {
            stubs.event.target.nodeName = 'ArrowRight';
            stubs.decodeKeydown.mockReturnValue('ArrowRight');

            preview.keydownHandler(stubs.event);
            expect(stubs.navigateRight).toHaveBeenCalled();
        });

        test('should prevent default and stop propagation if the event has been consumed by the viewer', () => {
            preview.viewer.onKeydown = jest.fn(() => true);
            stubs.event.target.nodeName = 'ArrowLeft';
            stubs.decodeKeydown.mockReturnValue('ArrowRight');

            preview.keydownHandler(stubs.event);
            expect(stubs.event.preventDefault).toHaveBeenCalled();
            expect(stubs.event.stopPropagation).toHaveBeenCalled();
        });
    });

    describe('getFileOption()', () => {
        test('should return matching file option', () => {
            preview.previewOptions = {
                fileOptions: {
                    123: {
                        fileVersionId: '1234',
                    },
                },
            };

            expect(preview.getFileOption('123', 'fileVersionId')).toBe('1234');
        });

        test('should return matching file option when file object is passed', () => {
            preview.previewOptions = {
                fileOptions: {
                    123: {
                        fileVersionId: '1234',
                    },
                },
            };

            expect(preview.getFileOption({ id: '123' }, 'fileVersionId')).toBe('1234');
        });

        test('should return undefined when no matching file option is set', () => {
            preview.previewOptions = {
                fileOptions: {
                    123: {
                        fileVersionId: '1234',
                    },
                },
            };

            expect(preview.getFileOption({ id: '1234' }, 'fileVersionId')).toBeUndefined();
            expect(preview.getFileOption('1234', 'fileVersionId')).toBeUndefined();
            expect(preview.getFileOption('123', 'location')).toBeUndefined();

            preview.previewOptions = undefined;

            expect(preview.getFileOption('123', 'fileVersionId')).toBeUndefined();
        });
    });

    describe('refreshToken()', () => {
        test('should return a new token if the previewOptions.token is a function', done => {
            preview.file = {
                id: 'file_123',
            };
            preview.previewOptions.token = id => Promise.resolve({ [id]: 'new_token' });
            preview.refreshToken().then(token => {
                expect(token).toBe('new_token');
                done();
            });
        });

        test('should reject if previewOptions.token is not a function', done => {
            preview.previewOptions.token = 'token';
            preview.refreshToken().catch(error => {
                expect(error.message).toBe('Token is not a function and cannot be refreshed.');
                done();
            });
        });
    });

    describe('updateContentInsightsOptions()', () => {
        test('should update the content insights options', () => {
            preview.previewOptions.features = {
                advancedContentInsights: { isActive: false },
            };

            preview.viewer = {
                pageTracker: new PageTracker(),
            };

            stubs.updateOptions = jest.spyOn(preview.viewer.pageTracker, 'updateOptions');
            const options = { isActive: true };

            preview.updateContentInsightsOptions(options);

            expect(preview.options.features.advancedContentInsights).toBe(options);
            expect(preview.previewOptions.features.advancedContentInsights).toBe(options);
            expect(stubs.updateOptions).toHaveBeenCalledWith(options);
        });
    });
});
/* eslint-enable no-unused-expressions */
