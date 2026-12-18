/* eslint-disable no-unused-expressions */
import { setImmediate as flushImmediate } from 'timers';
import noop from 'lodash/noop';
import Api from '../../../api';
import Browser from '../../../Browser';
import DashViewer from '../DashViewer';
import FilmstripV2Loader from '../filmstripV2';
import PrefetchedFrameVideo from '../PrefetchedFrameVideo';
import { clearPrefetchedSegments, prefetchSegmentsAt } from '../DashSegmentPrefetcher';
import VideoBaseViewer from '../VideoBaseViewer';
import VideoSeekPreview from '../VideoSeekPreview';
import BaseViewer from '../../BaseViewer';
import PreviewError from '../../../PreviewError';
import Timer from '../../../Timer';
import { MEDIA_STATIC_ASSETS_VERSION, PRELOAD_REP_NAME } from '../../../constants';
import { VIEWER_EVENT } from '../../../events';

jest.mock('../PrefetchedFrameVideo');
jest.mock('../DashSegmentPrefetcher');

// eslint-disable-next-line import/no-dynamic-require
const shaka = require(`../../../../third-party/media/${MEDIA_STATIC_ASSETS_VERSION}/shaka-player.compiled.js`);

const CSS_CLASS_MEDIA = 'bp-media';
const CSS_CLASS_HD = 'bp-media-controls-is-hd';
const sandbox = sinon.createSandbox();

function flushPromises() {
    return new Promise(resolve => {
        flushImmediate(resolve);
    });
}

let dash;
let stubs = {};

describe('lib/viewers/media/DashViewer', () => {
    const setupFunc = BaseViewer.prototype.setup;

    beforeAll(() => {
        global.shaka = shaka;
    });

    beforeEach(() => {
        jest.spyOn(shaka.polyfill, 'installAll').mockImplementation();
        fixture.load('viewers/media/__tests__/DashViewer-test.html');
        const containerEl = document.querySelector('.container');
        stubs.api = new Api();
        dash = new DashViewer({
            api: stubs.api,
            cache: {
                set: () => {},
                has: () => {},
                get: () => {},
                unset: () => {},
            },
            file: {
                id: 0,
                permissions: {
                    can_download: true,
                },
            },
            container: containerEl,
            location: { locale: 'en-US' },
            representation: {
                content: {
                    url_template: 'url',
                },
                status: {},
            },
        });

        // Stubbing out sub-components of the dash player
        stubs.emit = jest.spyOn(dash, 'emit');
        dash.filmstripStatus = {
            destroy: () => {},
        };

        stubs.networkEngine = {
            registerRequestFilter: () => {},
        };
        dash.player = {
            addEventListener: () => {},
            configure: () => {},
            destroy: () => {},
            getNetworkingEngine: jest.fn(() => stubs.networkEngine),
            getStats: () => {},
            getTextTracks: () => {},
            getVariantTracks: () => [],
            isAudioOnly: () => {},
            load: () => {},
            selectTextTrack: () => {},
            selectVariantTrack: () => {},
            selectAudioLanguage: () => {},
            setTextTrackVisibility: () => {},
        };
        dash.autoCaptionDisplayer = {
            append: () => {},
            setTextVisibility: () => {},
        };
        stubs.mockPlayer = sandbox.mock(dash.player);
        stubs.mockDisplayer = sandbox.mock(dash.autoCaptionDisplayer);

        dash.mediaControls = {
            addListener: () => {},
            enableHDSettings: () => {},
            destroy: () => {},
            initFilmstrip: () => {},
            initSubtitles: () => {},
            initAlternateAudio: () => {},
            removeAllListeners: () => {},
            removeListener: () => {},
            show: jest.fn(),
            setLabel: () => {},
        };
        stubs.mockControls = sandbox.mock(dash.mediaControls);

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
        dash.containerEl = containerEl;
        dash.setup();
    });

    afterEach(() => {
        sandbox.verifyAndRestore();

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (dash && typeof dash.destroy === 'function' && !dash.destroyed) {
            dash.destroy();
        }

        dash = null;
        stubs = {};
    });

    describe('setup()', () => {
        test('should set up dash element', () => {
            expect(dash.bandwidthHistory).toEqual([]);
            expect(dash.switchHistory).toEqual([]);
            expect(dash.hdVideoId).toBe(-1);
            expect(dash.sdVideoId).toBe(-1);
            expect(dash.wrapperEl).toHaveClass(CSS_CLASS_MEDIA);
            expect(dash.videoAnnotationsEnabled).toBe(false);
        });

        test('should set videoAnnotationsEnabled to true if feature is enabled', () => {
            jest.spyOn(dash, 'featureEnabled').mockImplementation(feature => feature === 'videoAnnotations.enabled');
            dash.setup();
            expect(dash.videoAnnotationsEnabled).toBe(true);
        });
    });

    describe('destroy()', () => {
        test('should remove event listeners on the dash', () => {
            stubs.removeStats = jest.spyOn(dash, 'removeStats');
            stubs.resize = jest.spyOn(dash, 'resize');

            dash.destroy();
            expect(stubs.emit).toBeCalledWith('bandwidthhistory', []);
            expect(stubs.emit).toBeCalledWith('switchhistory', []);
            expect(stubs.emit).toBeCalledWith('destroy');
            expect(stubs.removeStats).toBeCalled();

            // Ensures that afterEach() cleanup doesn't trigger destroy() again
            dash = null;
        });

        test('should destroy the frame video', () => {
            const frameVideo = { destroy: jest.fn() };
            dash.frameVideo = frameVideo;

            dash.destroy();

            expect(frameVideo.destroy).toHaveBeenCalled();
            expect(dash.frameVideo).toBeUndefined();
            dash = null;
        });

        test('should destroy transcriptionStatus if it exists', () => {
            const destroySpy = jest.fn();
            dash.transcriptionStatus = { destroy: destroySpy };

            dash.destroy();

            expect(destroySpy).toBeCalled();
            dash = null;
        });

        test('should not fail if transcriptionStatus does not exist', () => {
            dash.transcriptionStatus = undefined;

            expect(() => dash.destroy()).not.toThrow();
            dash = null;
        });
    });

    describe('load()', () => {
        test('should load a media source', () => {
            stubs.promise = Promise.resolve();
            jest.spyOn(dash, 'setup').mockImplementation();
            jest.spyOn(dash, 'loadDashPlayer').mockImplementation();
            jest.spyOn(dash, 'resetLoadTimeout').mockImplementation();
            jest.spyOn(dash, 'loadAssets').mockImplementation();
            jest.spyOn(dash, 'isAutoplayEnabled').mockReturnValue(true);
            jest.spyOn(dash, 'autoplay').mockImplementation();
            jest.spyOn(dash, 'loadUI').mockImplementation();

            jest.spyOn(dash, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(Promise, 'all').mockReturnValue(stubs.promise);

            return dash
                .load()
                .then(() => {
                    expect(dash.setup).toBeCalled();
                    expect(dash.loadDashPlayer).toBeCalled();
                    expect(dash.resetLoadTimeout).toBeCalled();
                    expect(dash.autoplay).toBeCalled();
                    expect(dash.loadUI).toBeCalled();
                })
                .catch(() => {});
        });

        test('should not start loading the filmstrip with the manifest, even with seek previews enabled', async () => {
            jest.spyOn(dash, 'loadAssets').mockResolvedValue();
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(dash, 'loadDashPlayer').mockImplementation();
            jest.spyOn(dash, 'handleAssetAndRepLoad').mockImplementation();
            jest.spyOn(dash, 'resetLoadTimeout').mockImplementation();
            jest.spyOn(dash, 'loadFilmStrip').mockImplementation();
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);

            await dash.load();

            expect(dash.loadDashPlayer).toBeCalled();
            expect(dash.loadFilmStrip).not.toBeCalled();
        });

        test('should not emit VIEWER_EVENT.load when representation is PRELOAD_REP_NAME (JPG-only)', () => {
            dash.options.representation = { representation: PRELOAD_REP_NAME };
            jest.spyOn(dash, 'showPreload').mockImplementation();
            jest.spyOn(dash, 'emit').mockImplementation();

            return dash.load().then(() => {
                expect(dash.showPreload).toBeCalled();
                expect(dash.emit).not.toBeCalledWith(VIEWER_EVENT.load);
            });
        });

        test('should attach media error listener on iOS', async () => {
            jest.spyOn(Browser, 'isIOS').mockReturnValue(true);
            jest.spyOn(dash, 'loadAssets').mockResolvedValue();
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(dash, 'loadDashPlayer').mockImplementation();
            jest.spyOn(dash, 'handleAssetAndRepLoad').mockImplementation();
            jest.spyOn(dash, 'resetLoadTimeout').mockImplementation();
            const addEventListenerSpy = jest.spyOn(dash.mediaEl, 'addEventListener');

            await dash.load();

            expect(addEventListenerSpy).toHaveBeenCalledWith('error', dash.handleMediaError);
            Browser.isIOS.mockRestore();
        });

        test('should not attach iOS media error listener on non-iOS', async () => {
            jest.spyOn(Browser, 'isIOS').mockReturnValue(false);
            jest.spyOn(dash, 'loadAssets').mockResolvedValue();
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(dash, 'loadDashPlayer').mockImplementation();
            jest.spyOn(dash, 'handleAssetAndRepLoad').mockImplementation();
            jest.spyOn(dash, 'resetLoadTimeout').mockImplementation();
            const addEventListenerSpy = jest.spyOn(dash.mediaEl, 'addEventListener');

            await dash.load();

            expect(addEventListenerSpy).not.toHaveBeenCalledWith('error', dash.handleMediaError);
            Browser.isIOS.mockRestore();
        });
    });

    describe('prefetch()', () => {
        beforeEach(() => {
            stubs.prefetchAssets = jest.spyOn(dash, 'prefetchAssets').mockImplementation();
            stubs.createUrl = jest.spyOn(dash, 'createContentUrlV2').mockImplementation();
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token' });
            stubs.repReady = jest.spyOn(dash, 'isRepresentationReady').mockReturnValue(true);
        });

        test('should prefetch static assets assets if assets are true', () => {
            dash.prefetch({ assets: true, content: false });
            expect(stubs.prefetchAssets).toBeCalled();
        });

        test('should not prefetch rep content if content is false', () => {
            sandbox.mock(stubs.api).expects('get').never();
            dash.prefetch({ assets: false, content: false });
            expect(stubs.prefetchAssets).not.toBeCalled();
        });

        test('should not prefetch rep content if representation is not ready', () => {
            stubs.repReady.mockReturnValue(false);
            sandbox.mock(stubs.api).expects('get').never();

            dash.prefetch({ assets: false, content: true });
            expect(stubs.prefetchAssets).not.toBeCalled();
        });

        test('should prefetch rep content if representation is ready', () => {
            const contentUrl = 'someUrl';
            stubs.createUrl.mockReturnValue(contentUrl);
            sandbox
                .mock(stubs.api)
                .expects('get')
                .withArgs(contentUrl, { type: 'document', headers: { Authorization: 'Bearer token' } });

            dash.prefetch({ assets: false, content: true });
            expect(stubs.prefetchAssets).not.toBeCalled();
        });

        test('should fetch JPG preload image when preload is true and file has ready jpg rep', () => {
            const jpgUrlWithAuth = 'https://example.com/preview.jpg?auth=token';
            dash.options.file.representations = {
                entries: [
                    {
                        representation: PRELOAD_REP_NAME,
                        content: { url_template: 'https://example.com/preview.jpg' },
                        status: { state: 'success' },
                    },
                ],
            };
            stubs.createUrl.mockReturnValue(jpgUrlWithAuth);
            jest.spyOn(stubs.api, 'get').mockResolvedValue();

            dash.prefetch({ assets: false, content: false, preload: true });

            expect(stubs.api.get).toHaveBeenCalledWith(jpgUrlWithAuth, {
                type: 'blob',
                headers: { Authorization: 'Bearer token' },
            });
        });
    });

    describe('getJSAssets()', () => {
        test('should return shaka player assets', () => {
            const assets = [`third-party/media/${MEDIA_STATIC_ASSETS_VERSION}/shaka-player.compiled.js`];
            const returnedAssets = dash.getJSAssets();
            expect(returnedAssets).toEqual(assets);
        });
    });

    describe('isSeekPreviewEnabled()', () => {
        test.each([
            [true, true, true, true],
            [false, true, true, false],
            [true, false, true, false],
            [true, true, false, false],
        ])('with React controls %s, V2 controls %s, and the flag %s should return %s', (react, v2, flag, expected) => {
            jest.spyOn(dash, 'useReactControls').mockReturnValue(react);
            jest.spyOn(dash, 'isVideoControlsV2Enabled').mockReturnValue(v2);
            jest.spyOn(dash, 'featureEnabled').mockImplementation(
                feature => flag && feature === 'videoSeekImprovements.enabled',
            );

            expect(dash.isSeekPreviewEnabled()).toBe(expected);
        });
    });

    describe('loadDashPlayer()', () => {
        test('should create a new shaka player', () => {
            dash.mediaUrl = 'url';
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('addEventListener').withArgs('adaptation', sinon.match.func);
            stubs.mockPlayer.expects('addEventListener').withArgs('error', sinon.match.func);
            stubs.mockPlayer.expects('addEventListener').withArgs('buffering', sinon.match.func);
            stubs.mockPlayer.expects('configure');
            stubs.mockPlayer.expects('load').withArgs('url').returns(Promise.resolve());

            dash.loadDashPlayer();

            expect(stubs.mockPlayer).not.toBeNull();
        });

        test.each([
            [true, { bufferBehind: 60, segmentPrefetchLimit: 2 }],
            [false, { bufferBehind: undefined, segmentPrefetchLimit: undefined }],
        ])('should set the seek buffer settings only when seek improvements are %s', (enabled, streaming) => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(enabled);
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('configure').withArgs(sinon.match({ streaming: sinon.match(streaming) }));
            stubs.mockPlayer.expects('load').returns(new Promise(() => {}));

            dash.loadDashPlayer();

            stubs.mockPlayer.verify();
        });

        test.each([
            [true, true, 1],
            [true, false, 0],
            [false, true, 0],
        ])(
            'should create the frame video when seek improvements are %s and MediaSource support is %s',
            (enabled, supported, instances) => {
                jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(enabled);
                PrefetchedFrameVideo.isSupported.mockReturnValue(supported);
                jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
                stubs.mockPlayer.expects('load').returns(new Promise(() => {}));

                dash.loadDashPlayer();

                expect(PrefetchedFrameVideo).toHaveBeenCalledTimes(instances);
            },
        );

        test('should redraw the seek preview once a real frame may be ready', () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            PrefetchedFrameVideo.isSupported.mockReturnValue(true);
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('load').returns(new Promise(() => {}));
            dash.seekPreview = { destroy: jest.fn(), redraw: jest.fn() };

            dash.loadDashPlayer();
            const [[{ networkingEngine, onFrameReady }]] = PrefetchedFrameVideo.mock.calls;
            onFrameReady();

            expect(networkingEngine).toBe(stubs.networkEngine);
            expect(dash.seekPreview.redraw).toHaveBeenCalled();
        });

        test('should invoke startLoadTimer()', () => {
            jest.spyOn(dash, 'startLoadTimer').mockImplementation();
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('load').returns(new Promise(() => {}));

            dash.loadDashPlayer();

            expect(dash.startLoadTimer).toBeCalled();
        });

        test('should load the player with the start time and explicit DASH MIME type', () => {
            const START_TIME_IN_SECONDS = 3;
            dash.mediaUrl = 'url';
            dash.startTimeInSeconds = START_TIME_IN_SECONDS;
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer
                .expects('load')
                .withArgs('url', START_TIME_IN_SECONDS, 'application/dash+xml')
                .returns(Promise.resolve());

            dash.loadDashPlayer();
        });

        test('should configure iOS-safe ABR and buffer goals when running on iOS', () => {
            jest.spyOn(Browser, 'isIOS').mockReturnValue(true);
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('configure').withArgs(
                sinon.match({
                    abr: { enabled: true },
                    streaming: sinon.match({
                        bufferBehind: 20,
                        bufferingGoal: 20,
                        segmentPrefetchLimit: 2,
                    }),
                }),
            );
            stubs.mockPlayer.expects('load').returns(new Promise(() => {}));

            dash.loadDashPlayer();

            stubs.mockPlayer.verify();
            Browser.isIOS.mockRestore();
        });

        test('should still apply iOS bufferBehind limit when seek preview is disabled', () => {
            jest.spyOn(Browser, 'isIOS').mockReturnValue(true);
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(false);
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('configure').withArgs(
                sinon.match({
                    abr: { enabled: true },
                    streaming: sinon.match({
                        bufferBehind: 20,
                        bufferingGoal: 20,
                        segmentPrefetchLimit: undefined,
                    }),
                }),
            );
            stubs.mockPlayer.expects('load').returns(new Promise(() => {}));

            dash.loadDashPlayer();

            stubs.mockPlayer.verify();
            Browser.isIOS.mockRestore();
        });

        test('should apply iOS ABR and buffer settings on desktop-mode iPads', () => {
            const origPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
            const origTouchPoints = Object.getOwnPropertyDescriptor(window.navigator, 'maxTouchPoints');
            Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
            Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
            jest.spyOn(Browser, 'isIOS').mockReturnValue(false);
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(false);
            jest.spyOn(shaka, 'Player').mockReturnValue(dash.player);
            stubs.mockPlayer.expects('configure').withArgs(
                sinon.match({
                    abr: { enabled: true },
                    streaming: sinon.match({
                        bufferBehind: 20,
                        bufferingGoal: 20,
                        segmentPrefetchLimit: undefined,
                    }),
                }),
            );
            stubs.mockPlayer.expects('load').returns(new Promise(() => {}));

            try {
                dash.loadDashPlayer();
                stubs.mockPlayer.verify();
            } finally {
                Browser.isIOS.mockRestore();
                if (origPlatform) {
                    Object.defineProperty(window.navigator, 'platform', origPlatform);
                } else {
                    delete window.navigator.platform;
                }
                if (origTouchPoints) {
                    Object.defineProperty(window.navigator, 'maxTouchPoints', origTouchPoints);
                } else {
                    delete window.navigator.maxTouchPoints;
                }
            }
        });
    });

    describe('requestFilter()', () => {
        test('should rewrite representation URIs and attach auth headers', () => {
            stubs.createUrl = jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('auth_url');
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token' });
            stubs.req = { uris: ['uri'], headers: {} };
            dash.options = {
                file: {
                    watermark_info: {
                        is_watermarked: false,
                    },
                    representations: {
                        entries: [{ representation: 'dash' }],
                    },
                },
            };

            dash.requestFilter('', stubs.req);

            expect(stubs.createUrl).toBeCalledTimes(1);
            expect(stubs.req.uris).toEqual(['auth_url']);
        });

        test('should append watermark cache-busting query params if file is watermarked', () => {
            stubs.createUrl = jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('www.authed.com/?foo=bar');
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token' });
            stubs.req = { uris: ['uri'], headers: {} };
            dash.watermarkCacheBust = '123';
            dash.options = {
                file: {
                    watermark_info: {
                        is_watermarked: true,
                    },
                    representations: {
                        entries: [{ representation: 'dash' }],
                    },
                },
            };

            dash.requestFilter('', stubs.req);

            expect(stubs.createUrl).toBeCalledTimes(1);
            expect(stubs.req.uris).toEqual(['www.authed.com/?foo=bar&watermark_content=123']);
        });
    });

    describe('getActiveTrack()', () => {
        test('should get active track', () => {
            stubs.inactive = { active: false };
            stubs.active = { active: true };
            stubs.mockPlayer.expects('getVariantTracks').returns([stubs.inactive, stubs.active]);
            expect(dash.getActiveTrack()).toBe(stubs.active);
        });
    });

    describe('showLoadingIcon()', () => {
        afterEach(() => {
            VideoBaseViewer.prototype.showLoadingIcon.restore();
        });

        test('should show the loading indicator if active track does not equal the rep id', () => {
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue({ id: 1 });
            sinon.stub(VideoBaseViewer.prototype, 'showLoadingIcon');
            dash.showLoadingIcon(2);
        });
    });

    describe('enableVideoId()', () => {
        test('should enable videoId while maintaining the same audio', () => {
            const variant1 = { id: 1, videoId: 1, audioId: 5, active: false };
            const variant2 = { id: 2, videoId: 2, audioId: 5, active: false };
            const variant3 = { id: 3, videoId: 1, audioId: 6, active: false };
            const variant4 = { id: 4, videoId: 2, audioId: 6, active: true };
            const variant5 = { id: 5, videoId: 1, audioId: 7, active: false };
            const variant6 = { id: 6, videoId: 2, audioId: 7, active: false };
            stubs.mockPlayer
                .expects('getVariantTracks')
                .returns([variant1, variant2, variant3, variant4, variant5, variant6]);
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue(variant4);
            jest.spyOn(dash, 'showLoadingIcon');
            stubs.mockPlayer.expects('selectVariantTrack').withArgs(variant3, true);

            dash.enableVideoId(1);

            expect(dash.showLoadingIcon).toBeCalledWith(3);
        });

        test('should do nothing if enabling a videoId which is already active', () => {
            const variant1 = { id: 1, videoId: 1, audioId: 5, active: false };
            const variant2 = { id: 2, videoId: 2, audioId: 5, active: true };
            stubs.mockPlayer.expects('getVariantTracks').returns([variant1, variant2]);
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue(variant2);
            jest.spyOn(dash, 'showLoadingIcon');
            stubs.mockPlayer.expects('selectVariantTrack').never();

            dash.enableVideoId(2);

            expect(dash.showLoadingIcon).not.toBeCalled();
        });

        test('should do nothing if enabling an invalid videoId', () => {
            const variant1 = { id: 1, videoId: 1, audioId: 5, active: false };
            const variant2 = { id: 2, videoId: 2, audioId: 5, active: true };
            stubs.mockPlayer.expects('getVariantTracks').returns([variant1, variant2]);
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue(variant2);
            jest.spyOn(dash, 'showLoadingIcon');
            stubs.mockPlayer.expects('selectVariantTrack').never();

            dash.enableVideoId(-1);

            expect(dash.showLoadingIcon).not.toBeCalled();
        });
    });

    describe('enableAudioId()', () => {
        test('should enable audioId while maintaining the same video ID', () => {
            const variant1 = { id: 1, videoId: 1, audioId: 5, active: false, roles: ['1'] };
            const variant2 = { id: 2, videoId: 2, audioId: 5, active: false, roles: ['1'] };
            const variant3 = { id: 3, videoId: 1, audioId: 6, active: false, roles: ['2'] };
            const variant4 = { id: 4, videoId: 2, audioId: 6, active: true, roles: ['2'] };
            const variant5 = { id: 5, videoId: 1, audioId: 7, active: false, roles: ['3'] };
            const variant6 = { id: 6, videoId: 2, audioId: 7, active: false, roles: ['3'] };
            stubs.mockPlayer
                .expects('getVariantTracks')
                .returns([variant1, variant2, variant3, variant4, variant5, variant6]);
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue(variant4);
            jest.spyOn(dash, 'showLoadingIcon');
            stubs.mockPlayer.expects('selectVariantTrack').withArgs(variant6, true);

            dash.enableAudioId('3');

            expect(dash.showLoadingIcon).toBeCalledWith(6);
        });

        test('should do nothing if enabling a audioId which is already active', () => {
            const variant1 = { id: 1, videoId: 1, audioId: 5, active: false, roles: ['1'] };
            const variant2 = { id: 2, videoId: 2, audioId: 6, active: true, roles: ['2'] };
            stubs.mockPlayer.expects('getVariantTracks').returns([variant1, variant2]);
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue(variant2);
            jest.spyOn(dash, 'showLoadingIcon');
            stubs.mockPlayer.expects('selectVariantTrack').never();

            dash.enableAudioId('2');

            expect(dash.showLoadingIcon).not.toBeCalled();
        });

        test('should do nothing if enabling an invalid audioId', () => {
            const variant1 = { id: 1, videoId: 1, audioId: 5, active: false, roles: ['1'] };
            const variant2 = { id: 2, videoId: 2, audioId: 6, active: true, roles: ['2'] };
            stubs.mockPlayer.expects('getVariantTracks').returns([variant1, variant2]);
            jest.spyOn(dash, 'getActiveTrack').mockReturnValue(variant2);
            jest.spyOn(dash, 'showLoadingIcon');
            stubs.mockPlayer.expects('selectVariantTrack').never();

            dash.enableAudioId(-1);

            expect(dash.showLoadingIcon).not.toBeCalled();
        });
    });

    describe('enableAdaptation()', () => {
        test('should configure player to enable adaptation by default', () => {
            stubs.mockPlayer.expects('configure').withArgs({ abr: { enabled: true } });
            dash.enableAdaptation(true);
        });

        test('should configure player to disable adaptation', () => {
            stubs.mockPlayer.expects('configure').withArgs({ abr: { enabled: false } });
            dash.enableAdaptation(false);
        });
    });

    describe('handleQuality()', () => {
        beforeEach(() => {
            dash.hdVideoId = 1;
            dash.sdVideoId = -1;
            stubs.enableVideoId = jest.spyOn(dash, 'enableVideoId').mockImplementation();
            stubs.adapt = jest.spyOn(dash, 'enableAdaptation').mockImplementation();
            stubs.showGearHdIcon = jest.spyOn(dash, 'showGearHdIcon').mockImplementation();
            stubs.getActiveTrack = jest.spyOn(dash, 'getActiveTrack').mockImplementation();
        });

        test('should enforce SD if there is no HD video ID', () => {
            dash.hdVideoId = -1;
            jest.spyOn(dash.cache, 'get').mockReturnValue('hd');
            dash.handleQuality();

            expect(stubs.enableVideoId).toBeCalledWith(dash.sdVideoId);
            expect(dash.emit).toBeCalledWith('qualitychange', 'sd');
        });

        test('should enable HD video', () => {
            jest.spyOn(dash.cache, 'get').mockReturnValue('hd');
            dash.handleQuality();
            expect(stubs.adapt).toBeCalledWith(false);
            expect(stubs.enableVideoId).toBeCalledWith(dash.hdVideoId);
            expect(dash.emit).toBeCalledWith('qualitychange', 'hd');
        });

        test('should enable SD video', () => {
            jest.spyOn(dash.cache, 'get').mockReturnValue('sd');
            dash.handleQuality();
            expect(stubs.adapt).toBeCalledWith(false);
            expect(stubs.enableVideoId).toBeCalledWith(dash.sdVideoId);
            expect(dash.emit).toBeCalledWith('qualitychange', 'sd');
        });

        test('should enable auto video', () => {
            jest.spyOn(dash.cache, 'get').mockReturnValue('auto');
            dash.handleQuality();
            expect(stubs.adapt).toBeCalledWith(true);
            expect(dash.emit).toBeCalledWith('qualitychange', 'auto');
        });

        test('should not emit "qualitychange" event if no quality was cached', () => {
            jest.spyOn(dash.cache, 'get');
            dash.handleQuality();
            expect(stubs.adapt).toBeCalledWith(true); // default to adapt=true
            expect(dash.emit).not.toBeCalled();
        });

        test('should enable SD if there is no HD rep available', () => {
            dash.hdVideoId = -1;
            jest.spyOn(dash.cache, 'get').mockReturnValue('hd');
            dash.handleQuality();
            expect(stubs.adapt).toBeCalledWith(false);
            expect(dash.emit).toBeCalledWith('qualitychange', 'sd');
        });

        describe('With React controls', () => {
            test('should not call showGearHdIcon', () => {
                jest.spyOn(dash, 'getViewerOption').mockImplementation(() => true);

                dash.handleQuality();

                expect(dash.showGearHdIcon).not.toBeCalled();
            });
        });
    });

    describe('adaptationHandler()', () => {
        beforeEach(() => {
            stubs.active = { id: 1, bandwidth: 'bandwidth', videoId: 1 };
            stubs.getActive = jest.spyOn(dash, 'getActiveTrack').mockReturnValue(stubs.active);
            stubs.loaded = jest.spyOn(dash, 'isLoaded').mockReturnValue(true);
            stubs.hide = jest.spyOn(dash, 'hideLoadingIcon');
            dash.hdVideoId = 1;
            dash.adapting = false;
        });

        test('should handle change to HD resolution', () => {
            dash.adaptationHandler();
            expect(dash.wrapperEl).toHaveClass(CSS_CLASS_HD);
            expect(stubs.hide).toBeCalled();
        });

        test('should handle change from HD resolution', () => {
            stubs.getActive.mockReturnValue({ id: 2, videoId: 2 });
            dash.wrapperEl.classList.add(CSS_CLASS_HD);
            dash.adaptationHandler();
            expect(dash.wrapperEl).not.toHaveClass(CSS_CLASS_HD);
            expect(stubs.hide).toBeCalled();
        });

        test('should not hide loading indicator if video is still loading', () => {
            stubs.loaded.mockReturnValue(false);
            dash.adaptationHandler();
            expect(stubs.hide).not.toBeCalled();
        });

        test('should emit bandwidth if video resolution is adapting', () => {
            dash.adapting = true;
            dash.adaptationHandler();
            expect(dash.emit).toBeCalledWith('adaptation', stubs.active.bandwidth);
            expect(stubs.hide).toBeCalled();
        });

        test('should not emit bandwidth if video resolution is not adapting', () => {
            dash.adapting = false;
            dash.adaptationHandler();
            expect(dash.emit).not.toBeCalled();
            expect(stubs.hide).toBeCalled();
        });

        describe('With React controls', () => {
            test('should call renderUI', () => {
                jest.spyOn(dash, 'getViewerOption').mockImplementation(() => true);
                jest.spyOn(dash, 'renderUI').mockImplementation();
                dash.adaptationHandler();
                expect(dash.renderUI).toBeCalled();
            });
        });
    });

    describe('shakaErrorHandler()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'triggerError').mockImplementation();
        });

        test('should emit error on critical shaka errors', () => {
            const shakaError = {
                detail: {
                    severity: 2, // critical severity
                    category: 1,
                    code: 1100,
                    data: ['foobar'],
                },
            };

            dash.shakaErrorHandler(shakaError);

            const [error] = dash.triggerError.mock.calls[0];
            expect(error).toBeInstanceOf(PreviewError);
            expect(error.details.code).toBe(shakaError.detail.code);
            expect(error.details.severity).toBe(shakaError.detail.severity);
            expect(error.code).toBe('error_shaka');
        });

        test('should not emit error on recoverable shaka errors', () => {
            const shakaError = {
                detail: {
                    severity: 1, // recoverable severity
                    category: 1,
                    code: 1100,
                    data: ['foobar'],
                },
            };

            dash.shakaErrorHandler(shakaError);

            expect(dash.emit).not.toBeCalled();
        });

        test('should work when the error does not contain a details object', () => {
            const shakaError = {
                severity: 2, // critical severity
                category: 1,
                code: 1100, // HTTP Error code
                data: ['foobar'],
            };
            dash.shakaErrorHandler(shakaError);

            const [error] = dash.triggerError.mock.calls[0];
            expect(error).toBeInstanceOf(PreviewError);
            expect(error.code).toBe('error_shaka');
        });

        test('should handle the download error if an HTTP shaka error is thrown', () => {
            const shakaError = {
                severity: 2, // critical severity
                category: 1,
                code: 1002, // hTTP Error code
                data: ['foobar'],
            };
            jest.spyOn(dash, 'handleDownloadError');
            dash.shakaErrorHandler(shakaError);

            expect(dash.handleDownloadError).toBeCalled();
        });
    });

    describe('handleMediaError()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'triggerError').mockImplementation();
        });

        test('should trigger a LOAD_MEDIA PreviewError for fatal HTMLMediaElement errors', () => {
            dash.handleMediaError({
                target: {
                    error: {
                        code: 3,
                        message: 'PIPELINE_ERROR_DECODE',
                    },
                },
            });

            expect(dash.triggerError).toHaveBeenCalledTimes(1);
            const [error] = dash.triggerError.mock.calls[0];
            expect(error).toBeInstanceOf(PreviewError);
            expect(error.code).toBe('error_load_media');
            expect(error.details).toEqual({
                error_code: 3,
                error_message: 'PIPELINE_ERROR_DECODE',
            });
        });

        test('should ignore MEDIA_ERR_ABORTED, missing errors, and calls after destroy', () => {
            dash.handleMediaError({ target: { error: { code: 1, message: 'aborted' } } });
            dash.handleMediaError({ target: {} });

            jest.spyOn(dash, 'isDestroyed').mockReturnValue(true);
            dash.handleMediaError({ target: { error: { code: 4, message: 'unsupported' } } });

            expect(dash.triggerError).not.toHaveBeenCalled();
        });
    });

    describe('addEventListenersForMediaControls()', () => {
        const listenerFunc = DashViewer.prototype.addEventListenersForMediaControls;

        afterEach(() => {
            Object.defineProperty(VideoBaseViewer.prototype, 'addEventListenersForMediaControls', {
                value: listenerFunc,
            });
        });

        test('should add event listeners to the media controls', () => {
            Object.defineProperty(VideoBaseViewer.prototype, 'addEventListenersForMediaControls', {
                value: sandbox.mock(),
            });
            stubs.mockControls.expects('addListener').withArgs('qualitychange', sinon.match.func);
            stubs.mockControls.expects('addListener').withArgs('subtitlechange', sinon.match.func);
            stubs.mockControls.expects('addListener').withArgs('audiochange', sinon.match.func);
            dash.addEventListenersForMediaControls();
        });
    });

    describe('loadeddataHandler()', () => {
        test('should do nothing if the player is destroyed', () => {
            jest.spyOn(dash, 'isDestroyed').mockReturnValue(true);
            jest.spyOn(dash, 'showMedia');
            dash.loadeddataHandler();
            expect(dash.showMedia).not.toBeCalled();
        });

        test('should load the metadata for the media element, show the media/play button, load subs, check for autoplay, and set focus', () => {
            jest.spyOn(dash, 'isDestroyed').mockReturnValue(false);
            jest.spyOn(dash, 'showMedia').mockImplementation();
            jest.spyOn(dash, 'isAutoplayEnabled').mockReturnValue(true);
            jest.spyOn(dash, 'autoplay').mockImplementation();
            jest.spyOn(dash, 'loadFilmStrip').mockImplementation();
            jest.spyOn(dash, 'resize').mockImplementation();
            jest.spyOn(dash, 'handleVolume').mockImplementation();
            jest.spyOn(dash, 'startBandwidthTracking').mockImplementation();
            jest.spyOn(dash, 'handleQuality').mockImplementation();
            jest.spyOn(dash, 'showPlayButton').mockImplementation();
            jest.spyOn(dash, 'calculateVideoDimensions').mockImplementation();
            jest.spyOn(dash, 'loadSubtitles').mockImplementation();
            jest.spyOn(dash, 'loadTranscription').mockImplementation();
            jest.spyOn(dash, 'loadAlternateAudio').mockImplementation();
            jest.spyOn(dash, 'loadUI').mockImplementation();
            jest.spyOn(dash, 'syncInstantPreviewWithLoadedVideo').mockImplementation();

            dash.options.autoFocus = true;
            dash.loadeddataHandler();
            expect(dash.syncInstantPreviewWithLoadedVideo).toBeCalled();
            expect(dash.autoplay).toBeCalled();
            expect(dash.showMedia).toBeCalled();
            expect(dash.showPlayButton).toBeCalled();
            expect(dash.calculateVideoDimensions).toBeCalled();
            expect(dash.loadSubtitles).toBeCalled();
            expect(dash.loadTranscription).toBeCalled();
            expect(dash.loadAlternateAudio).toBeCalled();
            expect(dash.emit).toBeCalledWith(VIEWER_EVENT.load);
            expect(dash.loaded).toBe(true);
            expect(document.activeElement).toBe(dash.mediaContainerEl);
            expect(dash.mediaControls.show).toBeCalled();
            expect(dash.loadUI).toBeCalled();
        });

        test('should call emitFirstRenderMetric', () => {
            jest.spyOn(dash, 'isDestroyed').mockReturnValue(false);
            jest.spyOn(dash, 'showMedia').mockImplementation();
            jest.spyOn(dash, 'isAutoplayEnabled').mockReturnValue(false);
            jest.spyOn(dash, 'resize').mockImplementation();
            jest.spyOn(dash, 'handleVolume').mockImplementation();
            jest.spyOn(dash, 'startBandwidthTracking').mockImplementation();
            jest.spyOn(dash, 'showPlayButton').mockImplementation();
            jest.spyOn(dash, 'calculateVideoDimensions').mockImplementation();
            jest.spyOn(dash, 'loadSubtitles').mockImplementation();
            jest.spyOn(dash, 'loadTranscription').mockImplementation();
            jest.spyOn(dash, 'loadAlternateAudio').mockImplementation();
            jest.spyOn(dash, 'loadFilmStrip').mockImplementation();
            jest.spyOn(dash, 'loadUI').mockImplementation();
            jest.spyOn(dash, 'emitFirstRenderMetric').mockImplementation();

            dash.loadeddataHandler();

            expect(dash.emitFirstRenderMetric).toBeCalled();
        });

        test.each`
            startTimeInSeconds | expectedCalls
            ${0}               | ${0}
            ${30}              | ${1}
        `(
            'should seek to the start time before load only when it is $startTimeInSeconds > 0',
            ({ startTimeInSeconds, expectedCalls }) => {
                jest.spyOn(dash, 'isDestroyed').mockReturnValue(false);
                jest.spyOn(dash, 'showMedia').mockImplementation();
                jest.spyOn(dash, 'isAutoplayEnabled').mockReturnValue(false);
                jest.spyOn(dash, 'resize').mockImplementation();
                jest.spyOn(dash, 'handleVolume').mockImplementation();
                jest.spyOn(dash, 'startBandwidthTracking').mockImplementation();
                jest.spyOn(dash, 'showPlayButton').mockImplementation();
                jest.spyOn(dash, 'calculateVideoDimensions').mockImplementation();
                jest.spyOn(dash, 'loadSubtitles').mockImplementation();
                jest.spyOn(dash, 'loadTranscription').mockImplementation();
                jest.spyOn(dash, 'loadAlternateAudio').mockImplementation();
                jest.spyOn(dash, 'loadFilmStrip').mockImplementation();
                jest.spyOn(dash, 'loadUI').mockImplementation();
                jest.spyOn(dash, 'setMediaTime').mockImplementation(() => {
                    expect(dash.loaded).toBeFalsy();
                });
                dash.startTimeInSeconds = startTimeInSeconds;

                dash.loadeddataHandler();

                expect(dash.setMediaTime).toHaveBeenCalledTimes(expectedCalls);
                if (expectedCalls) {
                    expect(dash.setMediaTime).toHaveBeenCalledWith(startTimeInSeconds);
                }
            },
        );

        test('should recover the preloader when queued userRequestedPlay rejects on loadedmetadata', async () => {
            jest.spyOn(dash, 'isDestroyed').mockReturnValue(false);
            jest.spyOn(dash, 'showMedia').mockImplementation();
            jest.spyOn(dash, 'isAutoplayEnabled').mockReturnValue(false);
            jest.spyOn(dash, 'resize').mockImplementation();
            jest.spyOn(dash, 'handleVolume').mockImplementation();
            jest.spyOn(dash, 'startBandwidthTracking').mockImplementation();
            jest.spyOn(dash, 'showPlayButton').mockImplementation();
            jest.spyOn(dash, 'calculateVideoDimensions').mockImplementation();
            jest.spyOn(dash, 'loadSubtitles').mockImplementation();
            jest.spyOn(dash, 'loadTranscription').mockImplementation();
            jest.spyOn(dash, 'loadAlternateAudio').mockImplementation();
            jest.spyOn(dash, 'loadFilmStrip').mockImplementation();
            jest.spyOn(dash, 'loadUI').mockImplementation();
            jest.spyOn(dash, 'play').mockRejectedValue(new DOMException('NotAllowedError'));
            dash.preloader = { hideLoading: jest.fn(), blockFuturePosterPaint: jest.fn() };
            dash.userRequestedPlay = true;

            dash.loadeddataHandler();
            await flushPromises();

            expect(dash.userRequestedPlay).toBe(false);
            expect(dash.preloader.hideLoading).toHaveBeenCalledWith({ restorePlayOverlay: true });
        });

        describe('With react controls', () => {
            beforeEach(() => {
                jest.spyOn(dash, 'calculateVideoDimensions').mockImplementation();
                jest.spyOn(dash, 'getViewerOption').mockImplementation(() => true);
                jest.spyOn(dash, 'loadAlternateAudio').mockImplementation();
                jest.spyOn(dash, 'loadFilmStrip').mockImplementation();
                jest.spyOn(dash, 'loadSubtitles').mockImplementation();
                jest.spyOn(dash, 'loadTranscription').mockImplementation();
                jest.spyOn(dash, 'loadUIReact').mockImplementation();
                jest.spyOn(dash, 'loadUI').mockImplementation();
                jest.spyOn(dash, 'resize').mockImplementation();
                jest.spyOn(dash, 'startBandwidthTracking').mockImplementation();
            });

            test('should call loadUIReact', () => {
                dash.loadeddataHandler();

                expect(dash.loadUIReact).toBeCalled();
                expect(dash.loadUI).not.toBeCalled();
                expect(dash.loadFilmStrip).toBeCalled();
                expect(dash.loadSubtitles).toBeCalled();
                expect(dash.loadAlternateAudio).toBeCalled();
            });

            test('should retry showAndHideReactControls 10 times if show === noop', () => {
                jest.spyOn(dash, 'showAndHideReactControls');

                jest.useFakeTimers();

                dash.controls = {
                    controlsLayer: {
                        hide: jest.fn(),
                        show: noop,
                    },
                };

                dash.loadeddataHandler();

                jest.runAllTimers();

                expect(dash.showAndHideReactControls).toHaveBeenCalledTimes(11);
                jest.useRealTimers();
            });
        });
    });

    describe('loadUI()', () => {
        beforeEach(() => {
            stubs.loadUI = DashViewer.prototype.loadUI;
            dash.mediaControls = {
                enableHDSettings: jest.fn(),
                removeListener: jest.fn(),
                removeAllListeners: jest.fn(),
                destroy: jest.fn(),
            };

            Object.defineProperty(VideoBaseViewer.prototype, 'loadUI', { value: sandbox.mock() });
        });

        afterEach(() => {
            Object.defineProperty(VideoBaseViewer.prototype, 'loadUI', { value: stubs.loadUI });
        });

        test('should enable HD settings if an HD rep exists', () => {
            dash.hdVideoId = 3;
            dash.loadUI();
            expect(dash.mediaControls.enableHDSettings).toBeCalled();
        });

        test('should do nothing if there is no HD rep', () => {
            dash.hdVideoId = -1;
            dash.loadUI();
            expect(dash.mediaControls.enableHDSettings).not.toBeCalled();
        });
    });

    describe('loadUIReact()', () => {
        beforeEach(() => {
            dash.hdVideoId = 123;
            jest.spyOn(dash, 'setQuality').mockImplementation();
            jest.spyOn(VideoBaseViewer.prototype, 'loadUIReact').mockImplementation();
            dash.videoAnnotationsEnabled = false;
        });

        test('should set quality to sd if HD is not supported', () => {
            dash.hdVideoId = -1;

            dash.loadUIReact();

            expect(dash.selectedQuality).toBe('sd');
            expect(dash.setQuality).toBeCalledWith('sd', false);
        });

        test('should set quality to auto if HD is supported and cache has no entry', () => {
            dash.loadUIReact();

            expect(dash.selectedQuality).toBe('auto');
            expect(dash.setQuality).toBeCalledWith('auto', false);
        });

        test('should set quality to cache value if HD is supported and cache has an entry', () => {
            jest.spyOn(dash.cache, 'get').mockReturnValue('hd');

            dash.loadUIReact();

            expect(dash.selectedQuality).toBe('hd');
            expect(dash.setQuality).toBeCalledWith('hd', false);
        });
    });

    describe('loadFilmStrip()', () => {
        beforeEach(() => {
            dash.options = {
                file: {
                    representations: {
                        entries: [
                            { representation: 'dash' },
                            {
                                representation: 'filmstrip',
                                content: { url_template: '' },
                                metadata: { interval: 1 },
                            },
                        ],
                    },
                },
            };
            stubs.createUrl = jest.spyOn(dash, 'createContentUrlV2');
            stubs.renderUI = jest.spyOn(dash, 'renderUI');
            jest.spyOn(dash, 'getRepStatus');
        });

        test('should do nothing if the filmstrip does not exist', () => {
            dash.options.file.representations.entries = [];
            dash.loadFilmStrip();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the filmstrip metadata field does not exist', () => {
            dash.options.file.representations.entries[1] = {
                representation: 'filmstrip',
                content: { url_template: '' },
                // Missing metadata field
            };
            dash.loadFilmStrip();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the filmstrip interval does not exist', () => {
            dash.options.file.representations.entries[1].metadata = {};
            dash.loadFilmStrip();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the filmstrip interval is 0', () => {
            dash.options.file.representations.entries[1].metadata.interval = 0;
            dash.loadFilmStrip();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the filmstrip interval is negative', () => {
            dash.options.file.representations.entries[1].metadata.interval = -2;
            dash.loadFilmStrip();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should load the film strip', () => {
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({
                getPromise: () => Promise.resolve(),
                destroy: jest.fn(),
                removeListener: jest.fn(),
            });
            jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue('blob:filmstrip');
            dash.loadFilmStrip();
            expect(stubs.createUrl).toBeCalled();
        });

        test('should only start loading the film strip once', () => {
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({
                getPromise: () => Promise.resolve(),
                destroy: jest.fn(),
                removeListener: jest.fn(),
            });
            jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue('blob:filmstrip');
            dash.loadFilmStrip();
            dash.loadFilmStrip();
            expect(stubs.createUrl).toBeCalledTimes(1);
        });

        test('should not let a pending filmstrip conversion hold off the viewer load timeout', () => {
            const removeListener = jest.fn();
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({
                destroy: jest.fn(),
                getPromise: () => new Promise(() => {}),
                removeListener,
            });

            dash.loadFilmStrip();

            expect(removeListener).toBeCalledWith('conversionpending', dash.resetLoadTimeout);
        });

        test('should render the controls again after the filmstrip is ready', async () => {
            jest.spyOn(dash, 'getViewerOption').mockReturnValueOnce(true);
            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => Promise.resolve(),
                removeListener: jest.fn(),
            });

            dash.options.file.representations.entries[1] = {
                representation: 'filmstrip',
                content: { url_template: 'https://api.box.com' },
                metadata: { interval: 1 },
                status: { state: 'ready' },
            };
            jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue('blob:filmstrip');
            dash.loadFilmStrip();
            await flushPromises();

            expect(stubs.renderUI).toBeCalled();
        });
    });

    describe('loadFilmStrip() with filmstrip v2', () => {
        const manifest = {
            columns: 8,
            duration: 100,
            frame_height: 90,
            frames_per_sheet: 64,
            interval: 1,
            rows: 8,
            sheet_duration: 64,
            sheets: 2,
            version: 2,
        };
        const filmstripV2 = {
            representation: 'filmstrip_v2',
            content: { url_template: 'https://api.box.com/filmstrip_v2/{+asset_path}' },
            info: { url: 'https://api.box.com/info/filmstrip_v2' },
            status: { state: 'success' },
        };
        const legacyFilmstrip = {
            representation: 'filmstrip',
            content: { url_template: 'https://api.box.com/filmstrip' },
            metadata: { interval: 1 },
            status: { state: 'success' },
        };

        beforeEach(() => {
            dash.options.file = {
                id: 0,
                representations: { entries: [{ representation: 'dash' }, legacyFilmstrip, filmstripV2] },
            };
            stubs.status = {
                destroy: jest.fn(),
                getPromise: jest.fn(() => Promise.resolve()),
                removeListener: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockImplementation(
                feature =>
                    feature === 'useFilmstripV2.enabled' || feature === 'blueprintMigrationMediaControls.enabled',
            );
            jest.spyOn(dash, 'useReactControls').mockReturnValue(true);
            jest.spyOn(dash, 'isVideoControlsV2Enabled').mockReturnValue(true);
            jest.spyOn(dash, 'getRepStatus').mockReturnValue(stubs.status);
            jest.spyOn(dash, 'createContentUrlV2').mockImplementation((template, asset) => `https://dl/${asset}`);
            jest.spyOn(dash, 'emitMetric').mockImplementation();
            stubs.fetchBlobUrl = jest.spyOn(dash, 'fetchContentAsBlobUrl').mockReturnValue(new Promise(() => {}));
            stubs.apiGet = jest.spyOn(stubs.api, 'get').mockResolvedValue(manifest);
            stubs.renderUI = jest.spyOn(dash, 'renderUI').mockImplementation();
        });

        test('should load the manifest and the sheet at the playhead instead of the legacy filmstrip', async () => {
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.getRepStatus).toBeCalledTimes(1);
            expect(dash.getRepStatus).toBeCalledWith(filmstripV2);
            expect(stubs.status.removeListener).toBeCalledWith('conversionpending', dash.resetLoadTimeout);
            expect(stubs.apiGet).toBeCalledWith(
                'https://dl/manifest.json',
                expect.objectContaining({ signal: expect.any(AbortSignal), type: 'json' }),
            );
            expect(stubs.fetchBlobUrl).toBeCalledTimes(1);
            expect(stubs.fetchBlobUrl).toBeCalledWith('https://dl/1.webp', { signal: expect.any(AbortSignal) });
            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
            expect(dash.filmstripUrl).toBeUndefined();
            expect(dash.filmstripInterval).toBeUndefined();
            expect(stubs.renderUI).toBeCalled();
        });

        test('should only start loading once', () => {
            dash.loadFilmStrip();
            dash.loadFilmStrip();

            expect(dash.getRepStatus).toBeCalledTimes(1);
        });

        test('should load the legacy filmstrip when the Blueprint media controls are off', () => {
            dash.featureEnabled.mockImplementation(feature => feature === 'useFilmstripV2.enabled');

            dash.loadFilmStrip();

            expect(dash.getRepStatus).toBeCalledWith(legacyFilmstrip);
            expect(dash.filmstripV2Loader).toBeUndefined();
            expect(stubs.apiGet).not.toBeCalled();
        });

        test('should start loading when a file info refresh adds the rep after a first call without it', async () => {
            dash.options.file.representations.entries = [{ representation: 'dash' }];
            dash.loadFilmStrip();

            dash.options.file.representations.entries = [{ representation: 'dash' }, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
        });

        const setLegacyState = state => {
            dash.options.file.representations.entries = dash.options.file.representations.entries.map(entry =>
                entry === legacyFilmstrip ? { ...legacyFilmstrip, status: { state } } : entry,
            );
        };
        const setV2State = state => {
            dash.options.file.representations.entries = dash.options.file.representations.entries.map(entry =>
                entry === filmstripV2 ? { ...filmstripV2, status: { state } } : entry,
            );
        };
        const unavailableSetups = {
            conversion_error: () => stubs.status.getPromise.mockReturnValueOnce(Promise.reject(new Error('error'))),
            invalid_manifest: () => stubs.apiGet.mockResolvedValue({ ...manifest, version: 1 }),
            load_failed: () =>
                stubs.apiGet.mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } })),
            missing: () => {
                dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            },
        };

        test.each(Object.keys(unavailableSetups))(
            'should show no thumbnail when %s and the legacy filmstrip has not converted',
            async reason => {
                unavailableSetups[reason]();
                setLegacyState('pending');
                dash.controls = { destroy: jest.fn(), render: jest.fn() };
                stubs.renderUI.mockRestore();

                dash.loadFilmStrip();
                await flushPromises();
                dash.renderUI();

                expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_unavailable', expect.objectContaining({ reason }));
                expect(dash.emitMetric).not.toBeCalledWith('filmstrip_v2_legacy_fallback', expect.anything());
                expect(dash.getRepStatus).not.toBeCalledWith(expect.objectContaining({ representation: 'filmstrip' }));
                expect(stubs.fetchBlobUrl).not.toBeCalled();
                const { props } = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0];
                expect(props).toMatchObject({
                    filmstripInterval: undefined,
                    filmstripSheets: undefined,
                    filmstripUrl: undefined,
                });
            },
        );

        test.each(Object.keys(unavailableSetups))(
            'should fall back to the converted legacy filmstrip when %s',
            async reason => {
                unavailableSetups[reason]();
                stubs.fetchBlobUrl.mockResolvedValue('blob:legacy');
                dash.controls = { destroy: jest.fn(), render: jest.fn() };
                stubs.renderUI.mockRestore();

                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_legacy_fallback', { reason });
                expect(dash.getRepStatus).toBeCalledWith(legacyFilmstrip);
                expect(stubs.fetchBlobUrl).toBeCalledTimes(1);
                expect(dash.createContentUrlV2).toBeCalledWith(legacyFilmstrip.content.url_template);
                expect(dash.filmstripV2Loader).toBeUndefined();
                const { props } = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0];
                expect(props).toMatchObject({
                    filmstripInterval: 1,
                    filmstripSheets: undefined,
                    filmstripUrl: 'blob:legacy',
                });
            },
        );

        test.each`
            state        | statusRequests
            ${'none'}    | ${1}
            ${'pending'} | ${0}
        `(
            'should show the converted legacy filmstrip when filmstrip_v2 is $state',
            async ({ state, statusRequests }) => {
                setV2State(state);
                stubs.fetchBlobUrl.mockResolvedValue('blob:legacy');

                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_legacy_fallback', { reason: state });
                expect(dash.getRepStatus).toBeCalledTimes(1);
                expect(dash.getRepStatus).toBeCalledWith(legacyFilmstrip);
                expect(stubs.apiGet).toBeCalledTimes(statusRequests);
                expect(dash.filmstripV2Loader).toBeUndefined();
                expect(dash.filmstripUrl).toBe('blob:legacy');
            },
        );

        test('should request the status of a filmstrip_v2 that has not started converting with auth', async () => {
            setV2State('none');
            dash.options.sharedLink = 'https://app.box.com/s/abc';
            dash.options.token = 'token';

            dash.loadFilmStrip();
            await flushPromises();

            expect(stubs.apiGet).toBeCalledWith(
                expect.stringMatching(/^https:\/\/api\.box\.com\/info\/filmstrip_v2\?shared_link=https/),
                { headers: expect.objectContaining({ Authorization: 'Bearer token' }) },
            );
        });

        test('should read filmstrip states reported in temp_status', async () => {
            dash.options.file.representations.entries = [
                { representation: 'dash' },
                { ...legacyFilmstrip, status: undefined, temp_status: { state: 'success' } },
                { ...filmstripV2, status: undefined, temp_status: { state: 'pending' } },
            ];

            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_legacy_fallback', { reason: 'pending' });
            expect(dash.filmstripV2Loader).toBeUndefined();
        });

        test('should wait for filmstrip_v2 when neither filmstrip has converted', async () => {
            setV2State('pending');
            setLegacyState('pending');

            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.getRepStatus).toBeCalledTimes(1);
            expect(dash.getRepStatus).toBeCalledWith(expect.objectContaining({ representation: 'filmstrip_v2' }));
            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
            expect(dash.emitMetric).not.toBeCalledWith('filmstrip_v2_legacy_fallback', expect.anything());
        });

        test('should keep the legacy filmstrip when a file info refresh shows filmstrip_v2 converted', async () => {
            setV2State('pending');
            stubs.fetchBlobUrl.mockResolvedValue('blob:legacy');
            dash.loadFilmStrip();
            await flushPromises();

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.getRepStatus).toBeCalledTimes(1);
            expect(dash.filmstripV2Loader).toBeUndefined();
            expect(stubs.apiGet).not.toBeCalled();
            expect(dash.filmstripUrl).toBe('blob:legacy');
        });

        test('should upgrade to filmstrip_v2 when a file info refresh adds it after a missing fallback', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            const revokeSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValueOnce('blob:legacy');

            dash.loadFilmStrip();
            await flushPromises();

            const legacyPreviewDestroy = jest.spyOn(dash.seekPreview, 'destroy');
            expect(dash.filmstripUrl).toBe('blob:legacy');

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
            expect(dash.filmstripUrl).toBeUndefined();
            expect(dash.filmstripInterval).toBeUndefined();
            expect(revokeSpy).toBeCalledWith('blob:legacy');
            expect(legacyPreviewDestroy).toBeCalledTimes(1);
            expect(dash.seekPreview.sheets).toBe(dash.filmstripV2Loader);
            revokeSpy.mockRestore();
        });

        test('should cancel the legacy seek preview spinner timeout when replacing it after a seek completes', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            const revokeSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            const showSpinnerSpy = jest.spyOn(VideoBaseViewer.prototype, 'showBufferingSpinner').mockImplementation();
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValueOnce('blob:legacy');

            dash.loadFilmStrip();
            await flushPromises();

            jest.useFakeTimers();
            // Simulate legacy preview becoming visible during a seek, then the seek completing before V2 replaces it
            jest.spyOn(dash.seekPreview, 'isVisible').mockReturnValue(true);
            dash.handleSeekPreviewShow();
            jest.spyOn(dash, 'isSeekFrameReady').mockReturnValue(true);
            Object.defineProperty(dash.mediaEl, 'seeking', { configurable: true, value: false });

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await dash.filmstripPromise;

            jest.advanceTimersByTime(2000);

            expect(dash.seekPreview.sheets).toBe(dash.filmstripV2Loader);
            expect(showSpinnerSpy).not.toBeCalled();
            revokeSpy.mockRestore();
            showSpinnerSpy.mockRestore();
            jest.useRealTimers();
        });

        test('should restore the buffering spinner when replacing a visible legacy seek preview mid-seek', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            const revokeSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            const showSpinnerSpy = jest.spyOn(VideoBaseViewer.prototype, 'showBufferingSpinner').mockImplementation();
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValueOnce('blob:legacy');

            dash.loadFilmStrip();
            await flushPromises();

            jest.spyOn(dash.seekPreview, 'isVisible').mockReturnValue(true);
            Object.defineProperty(dash.mediaEl, 'seeking', { configurable: true, value: true });

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            expect(showSpinnerSpy).toBeCalledTimes(1);
            revokeSpy.mockRestore();
            showSpinnerSpy.mockRestore();
        });

        test('should keep the legacy seek preview frame during a drag and upgrade to filmstrip_v2 once it hides', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            const revokeSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValueOnce('blob:legacy');

            dash.loadFilmStrip();
            await flushPromises();

            const legacyPreview = dash.seekPreview;
            const legacyPreviewDestroy = jest.spyOn(legacyPreview, 'destroy');
            jest.spyOn(legacyPreview, 'isVisible').mockReturnValue(true);
            dash.isScrubbing = true;
            dash.scrubTime = 70;

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            // Still holding the legacy frame while dragging
            expect(dash.seekPreview).toBe(legacyPreview);
            expect(legacyPreviewDestroy).not.toBeCalled();
            expect(revokeSpy).not.toBeCalled();
            expect(dash.filmstripUrl).toBe('blob:legacy');
            expect(stubs.fetchBlobUrl).toBeCalledWith('https://dl/2.webp', { signal: expect.any(AbortSignal) });

            // Release the drag while the legacy preview stays up waiting for the seeked frame
            dash.handleScrubEnd(70);
            expect(dash.seekPreview).toBe(legacyPreview);
            expect(legacyPreviewDestroy).not.toBeCalled();

            // Once the seeked frame paints and hides the legacy preview, V2 takes over
            dash.handleSeekPreviewHide();
            expect(legacyPreviewDestroy).toBeCalledTimes(1);
            expect(revokeSpy).toBeCalledWith('blob:legacy');
            expect(dash.filmstripUrl).toBeUndefined();
            expect(dash.filmstripInterval).toBeUndefined();
            expect(dash.seekPreview.sheets).toBe(dash.filmstripV2Loader);
            revokeSpy.mockRestore();
        });

        test.each(['none', 'pending'])(
            'should resume waiting on filmstrip_v2 when the legacy fallback fails for %s',
            async state => {
                const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
                setV2State(state);
                stubs.fetchBlobUrl.mockRejectedValueOnce(new Error('network error'));

                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.filmstripUrl).toBeUndefined();
                expect(dash.filmstripInterval).toBeUndefined();
                expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
                expect(dash.getRepStatus).toBeCalledWith(expect.objectContaining({ representation: 'filmstrip_v2' }));
                warnSpy.mockRestore();
            },
        );

        test('should resume waiting on filmstrip_v2 if a refresh supplies pending v2 before an in-flight legacy load fails', async () => {
            const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
            let rejectLegacy;
            stubs.fetchBlobUrl.mockReturnValueOnce(
                new Promise((_, reject) => {
                    rejectLegacy = reject;
                }),
            );
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];

            dash.loadFilmStrip();
            await flushPromises();

            dash.options.file.representations.entries = [
                { representation: 'dash' },
                legacyFilmstrip,
                { ...filmstripV2, status: { state: 'pending' } },
            ];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader).toBeUndefined();

            rejectLegacy(new Error('network error'));
            await flushPromises();

            expect(dash.filmstripUrl).toBeUndefined();
            expect(dash.filmstripInterval).toBeUndefined();
            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
            warnSpy.mockRestore();
        });

        test('should not retry a failed legacy filmstrip if resumed filmstrip_v2 also fails', async () => {
            const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
            setV2State('pending');
            stubs.fetchBlobUrl.mockRejectedValueOnce(new Error('network error'));
            stubs.apiGet.mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }));

            dash.loadFilmStrip();
            await flushPromises();

            expect(stubs.fetchBlobUrl).toBeCalledTimes(1);
            expect(dash.filmstripUrl).toBeUndefined();
            expect(dash.filmstripInterval).toBeUndefined();
            warnSpy.mockRestore();
        });

        test('should discard a legacy blob fetch that finishes after upgrading to filmstrip_v2', async () => {
            const revokeSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            let resolveLegacy;
            stubs.fetchBlobUrl.mockReturnValueOnce(
                new Promise(resolve => {
                    resolveLegacy = resolve;
                }),
            );
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];

            dash.loadFilmStrip();
            await flushPromises();

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            resolveLegacy('blob:late-legacy');
            await flushPromises();

            expect(revokeSpy).toBeCalledWith('blob:late-legacy');
            expect(dash.filmstripUrl).toBeUndefined();
            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
            revokeSpy.mockRestore();
        });

        test('should keep the legacy filmstrip and kick off v2 conversion when refresh adds a none filmstrip_v2', async () => {
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValue('blob:legacy');

            dash.loadFilmStrip();
            await flushPromises();

            dash.options.file.representations.entries = [
                { representation: 'dash' },
                legacyFilmstrip,
                { ...filmstripV2, status: { state: 'none' } },
            ];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader).toBeUndefined();
            expect(dash.filmstripUrl).toBe('blob:legacy');
            expect(stubs.fetchBlobUrl).toBeCalledTimes(1);
            expect(stubs.apiGet).toBeCalledTimes(1);
            expect(stubs.apiGet).toBeCalledWith(
                expect.stringMatching(/^https:\/\/api\.box\.com\/info\/filmstrip_v2/),
                expect.any(Object),
            );

            // Now sticky: a later refresh with success stays on legacy
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader).toBeUndefined();
            expect(dash.filmstripUrl).toBe('blob:legacy');
        });

        test('should keep the legacy filmstrip when refresh adds a filmstrip_v2 whose manifest fails', async () => {
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValue('blob:legacy');
            stubs.apiGet.mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }));

            dash.loadFilmStrip();
            await flushPromises();

            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader).toBeUndefined();
            expect(dash.filmstripUrl).toBe('blob:legacy');
            expect(stubs.fetchBlobUrl).toBeCalledTimes(1);
        });

        test('should pass the loader to the controls once the manifest loads', async () => {
            dash.controls = { destroy: jest.fn(), render: jest.fn() };
            stubs.renderUI.mockRestore();
            dash.isVideoPlayerV2 = true;

            dash.loadFilmStrip();
            await flushPromises();

            const { props } = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0];
            expect(props.filmstripSheets).toBe(dash.filmstripV2Loader);
            expect(props.onScrubberResize).toBe(dash.handleScrubberResize);
        });

        test.each(['none', 'pending'])(
            'should pass the loader to the controls while filmstrip_v2 is %s and no legacy filmstrip has converted',
            async state => {
                setV2State(state);
                setLegacyState('pending');
                let resolveReady;
                stubs.status.getPromise.mockReturnValueOnce(
                    new Promise(resolve => {
                        resolveReady = resolve;
                    }),
                );
                dash.controls = { destroy: jest.fn(), render: jest.fn() };
                stubs.renderUI.mockRestore();

                dash.loadFilmStrip();

                expect(dash.filmstripV2Loader.manifest).toBeUndefined();
                expect(dash.controls.render).toHaveBeenCalledTimes(1);
                expect(dash.controls.render.mock.calls[0][0].props.filmstripSheets).toBe(dash.filmstripV2Loader);

                resolveReady();
                await flushPromises();

                const { props } = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0];
                expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
                expect(props.filmstripSheets).toBe(dash.filmstripV2Loader);
            },
        );

        test('should clear the loading card when a pending filmstrip_v2 fails without a converted legacy filmstrip', async () => {
            setV2State('pending');
            setLegacyState('pending');
            let rejectReady;
            stubs.status.getPromise.mockReturnValueOnce(
                new Promise((_, reject) => {
                    rejectReady = reject;
                }),
            );
            dash.controls = { destroy: jest.fn(), render: jest.fn() };
            stubs.renderUI.mockRestore();

            dash.loadFilmStrip();
            expect(dash.controls.render.mock.calls[0][0].props.filmstripSheets).toBe(dash.filmstripV2Loader);

            rejectReady(new Error('conversion failed'));
            await flushPromises();

            const { props } = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0];
            expect(props).toMatchObject({
                filmstripInterval: undefined,
                filmstripSheets: undefined,
                filmstripUrl: undefined,
            });
        });

        test('should keep the legacy filmstrip visible while an upgrading filmstrip_v2 manifest is still loading', async () => {
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip];
            stubs.fetchBlobUrl.mockResolvedValue('blob:legacy');
            dash.controls = { destroy: jest.fn(), render: jest.fn() };
            stubs.renderUI.mockRestore();

            dash.loadFilmStrip();
            await flushPromises();

            let resolveManifest;
            stubs.apiGet.mockReturnValueOnce(
                new Promise(resolve => {
                    resolveManifest = resolve;
                }),
            );
            dash.options.file.representations.entries = [{ representation: 'dash' }, legacyFilmstrip, filmstripV2];

            dash.loadFilmStrip();
            dash.renderUI();

            const duringLoad = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0].props;
            expect(duringLoad).toMatchObject({
                filmstripInterval: 1,
                filmstripSheets: undefined,
                filmstripUrl: 'blob:legacy',
            });

            resolveManifest(manifest);
            await flushPromises();

            const afterLoad = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0].props;
            expect(afterLoad.filmstripSheets).toBe(dash.filmstripV2Loader);
            expect(afterLoad).toMatchObject({
                filmstripInterval: undefined,
                filmstripUrl: undefined,
            });
        });

        test('should not render a loading card synchronously when filmstrip_v2 is already in error', async () => {
            setV2State('error');
            setLegacyState('pending');
            stubs.status.getPromise.mockReturnValueOnce(Promise.reject(new Error('error')));
            dash.controls = { destroy: jest.fn(), render: jest.fn() };
            stubs.renderUI.mockRestore();

            dash.loadFilmStrip();
            expect(dash.controls.render).not.toHaveBeenCalled();

            await flushPromises();
            const { props } = dash.controls.render.mock.calls[dash.controls.render.mock.calls.length - 1][0];
            expect(props.filmstripSheets).toBeUndefined();
        });

        test('should render again when a sheet is ready', async () => {
            stubs.fetchBlobUrl.mockResolvedValue('blob:1');

            dash.loadFilmStrip();
            dash.filmstripV2Loader.loadImage = () => Promise.resolve({ naturalHeight: 720, naturalWidth: 1280 });
            await flushPromises();

            expect(dash.filmstripV2Loader.sheets.has(1)).toBe(true);
            expect(stubs.renderUI).toBeCalledTimes(3);
        });

        test('should render again when a sheet fails too often to be requested again', async () => {
            stubs.fetchBlobUrl.mockRejectedValue(new Error('500'));

            dash.loadFilmStrip();
            await flushPromises();
            dash.filmstripV2Loader.requestSheetAt(0, { immediate: true });
            await flushPromises();
            expect(stubs.renderUI).toBeCalledTimes(2);

            dash.filmstripV2Loader.requestSheetAt(0, { immediate: true });
            await flushPromises();

            expect(dash.filmstripV2Loader.isSheetUnavailableAt(0)).toBe(true);
            expect(stubs.renderUI).toBeCalledTimes(3);
        });

        test('should create the seek preview from the sheets once the manifest loads', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);

            dash.loadFilmStrip();
            expect(dash.seekPreview).toBeUndefined();
            await flushPromises();

            expect(dash.seekPreview.sheets).toBe(dash.filmstripV2Loader);
            expect(dash.seekPreview.imageEl).toBeUndefined();
            expect(dash.mediaEl.nextElementSibling).toBe(dash.seekPreview.el);
        });

        test('should hand an active drag to the seek preview', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            dash.isScrubbing = true;

            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.seekPreview.isScrubbing).toBe(true);
        });

        test('should tell the seek preview when a sheet is ready', async () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
            const handleSheetReady = jest.spyOn(VideoSeekPreview.prototype, 'handleSheetReady');
            stubs.fetchBlobUrl.mockResolvedValue('blob:1');

            dash.loadFilmStrip();
            dash.filmstripV2Loader.loadImage = () => Promise.resolve({ naturalHeight: 720, naturalWidth: 1280 });
            await flushPromises();

            expect(handleSheetReady).toBeCalledTimes(1);
        });

        test('should not create the seek preview when the feature is off', async () => {
            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.filmstripV2Loader.manifest).toEqual(manifest);
            expect(dash.seekPreview).toBeUndefined();
        });

        test('should record the scrubber width and pixel ratio on the manifest and hover metrics', async () => {
            dash.handleScrubberResize(800);

            dash.loadFilmStrip();
            await flushPromises();
            dash.filmstripV2Loader.requestSheetAt(70);

            const size = { device_pixel_ratio: window.devicePixelRatio, scrubber_width: 800 };
            expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_manifest_loaded', expect.objectContaining(size));
            expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_hovered', expect.objectContaining(size));
        });

        test.each`
            name                     | setup
            ${'the V2 controls off'} | ${() => dash.isVideoControlsV2Enabled.mockReturnValue(false)}
            ${'React controls off'}  | ${() => dash.useReactControls.mockReturnValue(false)}
            ${'the feature off'}     | ${() => dash.featureEnabled.mockReturnValue(false)}
        `('should use the legacy filmstrip with $name', ({ setup }) => {
            setup();

            dash.loadFilmStrip();

            expect(dash.filmstripV2Loader).toBeUndefined();
            expect(dash.getRepStatus).toBeCalledWith(legacyFilmstrip);
        });

        describe('when Preview asked for filmstrip_v2 but the viewer reads the legacy filmstrip, as for 360 video', () => {
            beforeEach(() => {
                dash.featureEnabled.mockImplementation(feature =>
                    [
                        'blueprintMigrationMediaControls.enabled',
                        'useFilmstripV2.enabled',
                        'videoPlayerV2.enabled',
                    ].includes(feature),
                );
                dash.options.viewers = { Dash: { useReactControls: true } };
                dash.isVideoControlsV2Enabled.mockReturnValue(false);
            });

            test('should load a legacy filmstrip that has converted', () => {
                dash.loadFilmStrip();

                expect(dash.getRepStatus).toBeCalledWith(legacyFilmstrip);
                expect(dash.filmstripV2Loader).toBeUndefined();
            });

            test.each(['none', 'pending'])('should not start or wait on a legacy filmstrip that is %s', state => {
                setLegacyState(state);

                dash.loadFilmStrip();

                expect(dash.getRepStatus).not.toBeCalled();
                expect(stubs.fetchBlobUrl).not.toBeCalled();
                expect(dash.filmstripInterval).toBeUndefined();
            });
        });

        test('should still convert the legacy filmstrip when Preview did not ask for filmstrip_v2', () => {
            dash.featureEnabled.mockReturnValue(false);
            setLegacyState('none');

            dash.loadFilmStrip();

            expect(dash.getRepStatus).toBeCalledWith(expect.objectContaining({ representation: 'filmstrip' }));
        });

        test('should destroy the loader with the viewer', async () => {
            dash.loadFilmStrip();
            await flushPromises();
            const destroy = jest.spyOn(dash.filmstripV2Loader, 'destroy');

            dash.destroy();

            expect(destroy).toBeCalled();
            expect(dash.filmstripV2Loader).toBeUndefined();
            dash = null;
        });

        describe('preload during playback', () => {
            const preloadEvents = ['progress', 'seeked', 'seeking', 'timeupdate', 'waiting'];
            const sheet2Url = 'https://dl/2.webp';

            const setMedia = ({ bufferedEnd = 30, currentTime = 0, seeking = false } = {}) => {
                const values = {
                    buffered: { end: () => bufferedEnd, length: 1, start: () => 0 },
                    currentTime,
                    duration: 100,
                    seeking,
                };
                Object.entries(values).forEach(([name, value]) =>
                    Object.defineProperty(dash.mediaEl, name, { configurable: true, value }),
                );
            };

            const setConnection = value =>
                Object.defineProperty(navigator, 'connection', { configurable: true, value });

            const load = async () => {
                dash.loadFilmStrip();
                dash.filmstripV2Loader.loadImage = () => Promise.resolve({ naturalHeight: 720, naturalWidth: 1280 });
                await flushPromises();
            };

            beforeEach(() => {
                // The second sheet stays downloading, so the preload is still running when a test checks it
                stubs.fetchBlobUrl.mockImplementation(url =>
                    url === sheet2Url ? new Promise(() => {}) : Promise.resolve(`blob:${url}`),
                );
                setMedia();
            });

            afterEach(() => {
                delete navigator.connection;
            });

            test('should preload the other sheets once the sheet at the playhead is ready', async () => {
                await load();

                expect(stubs.fetchBlobUrl).toBeCalledWith(sheet2Url, { signal: expect.any(AbortSignal) });
            });

            test('should wait until 10 seconds are buffered ahead, then start on a playback event', async () => {
                setMedia({ bufferedEnd: 9.9 });
                await load();

                expect(stubs.fetchBlobUrl).not.toBeCalledWith(sheet2Url, expect.anything());

                setMedia({ bufferedEnd: 10 });
                dash.mediaEl.dispatchEvent(new Event('progress'));

                expect(stubs.fetchBlobUrl).toBeCalledWith(sheet2Url, { signal: expect.any(AbortSignal) });
            });

            test.each`
                state                                         | media
                ${'seeking'}                                  | ${{ seeking: true }}
                ${'buffered less than 10 seconds ahead'}      | ${{ bufferedEnd: 5 }}
                ${'on a sheet that is not downloaded'}        | ${{ currentTime: 70 }}
                ${'outside the buffered range, as rebuffers'} | ${{ bufferedEnd: 30, currentTime: 31 }}
            `('should pause the preload while $state', async ({ media }) => {
                await load();
                const pausePreload = jest.spyOn(dash.filmstripV2Loader, 'pausePreload');
                const startPreload = jest.spyOn(dash.filmstripV2Loader, 'startPreload');

                setMedia(media);
                dash.mediaEl.dispatchEvent(new Event('timeupdate'));

                expect(pausePreload).toBeCalledTimes(1);
                expect(startPreload).not.toBeCalled();
            });

            test('should preload the other sheets once the sheet at the playhead fails too often, without a playback event', async () => {
                stubs.fetchBlobUrl.mockImplementation(url =>
                    url === sheet2Url ? new Promise(() => {}) : Promise.reject(new Error('500')),
                );
                await load();
                dash.filmstripV2Loader.requestSheetAt(0, { immediate: true });
                await flushPromises();
                dash.filmstripV2Loader.requestSheetAt(0, { immediate: true });
                await flushPromises();

                expect(dash.filmstripV2Loader.isSheetUnavailableAt(0)).toBe(true);
                expect(stubs.fetchBlobUrl).toBeCalledWith(sheet2Url, { signal: expect.any(AbortSignal) });
            });

            test('should pause the preload when the connection turns constrained during playback', async () => {
                await load();
                const pausePreload = jest.spyOn(dash.filmstripV2Loader, 'pausePreload');
                const startPreload = jest.spyOn(dash.filmstripV2Loader, 'startPreload');

                setConnection({ saveData: true });
                dash.mediaEl.dispatchEvent(new Event('timeupdate'));

                expect(pausePreload).toBeCalledTimes(1);
                expect(startPreload).not.toBeCalled();
            });

            test('should remove the playback listeners once the preload is done', async () => {
                stubs.fetchBlobUrl.mockImplementation(url => Promise.resolve(`blob:${url}`));
                const removeEventListener = jest.spyOn(dash.mediaEl, 'removeEventListener');

                await load();

                expect(dash.emitMetric).toBeCalledWith('filmstrip_v2_preload_done', expect.any(Object));
                preloadEvents.forEach(event =>
                    expect(removeEventListener).toBeCalledWith(event, dash.updateFilmstripV2Preload),
                );
            });

            test('should remove the playback listeners with the viewer', async () => {
                await load();
                const { mediaEl } = dash;
                const removeEventListener = jest.spyOn(mediaEl, 'removeEventListener');

                dash.destroy();

                preloadEvents.forEach(event =>
                    expect(removeEventListener).toBeCalledWith(event, dash.updateFilmstripV2Preload),
                );
                dash = null;
            });

            const setPreloadMaxSheets = preloadMaxSheets => {
                dash.options.features = { useFilmstripV2: { enabled: true, preloadMaxSheets } };
            };
            const constrainedSetups = {
                'Data Saver': () => setConnection({ saveData: true }),
                'a 3g connection': () => setConnection({ effectiveType: '3g' }),
                'preloadMaxSheets at 0': () => setPreloadMaxSheets(0),
                'more sheets than preloadMaxSheets': () => setPreloadMaxSheets(1),
            };

            test.each(Object.keys(constrainedSetups))('should not preload with %s', async name => {
                constrainedSetups[name]();
                const addEventListener = jest.spyOn(dash.mediaEl, 'addEventListener');

                await load();

                expect(stubs.fetchBlobUrl).not.toBeCalledWith(sheet2Url, expect.anything());
                expect(addEventListener).not.toBeCalledWith('timeupdate', dash.updateFilmstripV2Preload);
            });

            test.each`
                estimatedBandwidth | streamBandwidth | concurrency | where
                ${4000}            | ${1000}         | ${2}        | ${'at 4 times the bitrate'}
                ${3999}            | ${1000}         | ${1}        | ${'below 4 times the bitrate'}
                ${undefined}       | ${1000}         | ${1}        | ${'without a bandwidth estimate'}
                ${4000}            | ${undefined}    | ${1}        | ${'without a stream bitrate'}
            `('should preload $concurrency at a time $where', ({ concurrency, ...stats }) => {
                dash.player.getStats = () => stats;

                expect(dash.getFilmstripV2PreloadConcurrency()).toBe(concurrency);
            });

            test('should apply the concurrency when the preload starts', async () => {
                dash.player.getStats = () => ({ estimatedBandwidth: 4000, streamBandwidth: 1000 });
                const setPreloadConcurrency = jest.spyOn(FilmstripV2Loader.prototype, 'setPreloadConcurrency');

                await load();

                expect(setPreloadConcurrency).toBeCalledWith(2);
            });

            test('should use the configured concurrency and loader limits over the defaults', async () => {
                dash.options.features = {
                    useFilmstripV2: {
                        enabled: true,
                        maxDecodedBytes: 1024,
                        preloadConcurrency: 3,
                        preloadMaxSheets: 5,
                    },
                };
                dash.player.getStats = () => ({ estimatedBandwidth: 4000, streamBandwidth: 1000 });
                const setPreloadConcurrency = jest.spyOn(FilmstripV2Loader.prototype, 'setPreloadConcurrency');

                await load();

                expect(dash.filmstripV2Loader).toMatchObject({ maxDecodedBytes: 1024, preloadMaxSheets: 5 });
                expect(setPreloadConcurrency).toBeCalledWith(3);
            });
        });
    });

    describe('loadTranscription()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'featureEnabled').mockImplementation(
                feature => feature === 'aiTranscriptionForVideoSubtitles',
            );
            dash.options = {
                file: {
                    representations: {
                        entries: [
                            { representation: 'dash' },
                            {
                                representation: 'extracted_text',
                                content: { url_template: 'https://api.box.com/transcription.vtt' },
                                status: { state: 'success' },
                            },
                        ],
                    },
                },
            };
            stubs.createUrl = jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('authed-url');
            stubs.loadSubtitles = jest.spyOn(dash, 'loadSubtitles').mockImplementation();
            jest.spyOn(dash, 'isDestroyed').mockReturnValue(false);
        });

        test('should do nothing when ai transcription for video subtitles feature is disabled', () => {
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(false);
            dash.loadTranscription();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the extracted_text representation does not exist', () => {
            dash.options.file.representations.entries = [];
            dash.loadTranscription();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the extracted_text content is missing', () => {
            dash.options.file.representations.entries[1] = {
                representation: 'extracted_text',
            };
            dash.loadTranscription();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should do nothing if the extracted_text url_template is missing', () => {
            dash.options.file.representations.entries[1] = {
                representation: 'extracted_text',
                content: {},
            };
            dash.loadTranscription();
            expect(stubs.createUrl).not.toBeCalled();
        });

        test('should create a RepStatus and add transcription as text track when ready', done => {
            const mockRepStatusPromise = Promise.resolve();
            const mockAddTrackPromise = Promise.resolve();

            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => mockRepStatusPromise,
            });

            dash.player.addTextTrackAsync = jest.fn().mockReturnValue(mockAddTrackPromise);
            dash.player.getTextTracks = jest.fn().mockReturnValue([]);

            dash.loadTranscription();

            mockRepStatusPromise
                .then(() => mockAddTrackPromise)
                .then(() => {
                    expect(dash.player.addTextTrackAsync).toBeCalledWith(
                        'authed-url',
                        'und',
                        'subtitles',
                        'text/vtt',
                        undefined,
                        expect.any(String),
                    );
                    expect(stubs.loadSubtitles).toBeCalled();
                    done();
                });
        });

        test('should re-render UI without resetting selection when React controls and tracks already exist', done => {
            const mockRepStatusPromise = Promise.resolve();
            const mockAddTrackPromise = Promise.resolve();
            const transcriptionTrack = { id: 99, language: 'und', label: 'Transcription' };

            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => mockRepStatusPromise,
            });
            jest.spyOn(dash, 'getViewerOption').mockReturnValue(true);
            jest.spyOn(dash, 'renderUI').mockImplementation();

            dash.player.addTextTrackAsync = jest.fn().mockReturnValue(mockAddTrackPromise);
            dash.player.getTextTracks = jest.fn().mockReturnValue([{ id: 1, language: 'eng' }, transcriptionTrack]);
            dash.textTracks = [{ id: 1, language: 'eng' }];

            dash.loadTranscription();

            mockRepStatusPromise
                .then(() => mockAddTrackPromise)
                .then(() => {
                    expect(stubs.loadSubtitles).not.toBeCalled();
                    expect(dash.renderUI).toBeCalled();
                    expect(dash.textTracks).toEqual([
                        { id: 1, language: 'eng', displayLanguage: 'English' },
                        { id: 99, language: 'und', label: 'Transcription', displayLanguage: __('auto_generated') },
                    ]);
                    done();
                });
        });

        test('should preserve Auto-Generated label for existing und tracks in React controls', done => {
            const mockRepStatusPromise = Promise.resolve();
            const mockAddTrackPromise = Promise.resolve();
            const transcriptionTrack = { id: 99, language: 'und', label: 'Transcription' };

            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => mockRepStatusPromise,
            });
            jest.spyOn(dash, 'getViewerOption').mockReturnValue(true);
            jest.spyOn(dash, 'renderUI').mockImplementation();

            dash.player.addTextTrackAsync = jest.fn().mockReturnValue(mockAddTrackPromise);
            dash.player.getTextTracks = jest
                .fn()
                .mockReturnValue([{ id: 1, language: 'und' }, { id: 2, language: 'eng' }, transcriptionTrack]);
            dash.textTracks = [
                { id: 1, language: 'und' },
                { id: 2, language: 'eng' },
            ];

            dash.loadTranscription();

            mockRepStatusPromise
                .then(() => mockAddTrackPromise)
                .then(() => {
                    expect(dash.textTracks).toEqual([
                        { id: 1, language: 'und', displayLanguage: __('auto_generated') },
                        { id: 2, language: 'eng', displayLanguage: 'English' },
                        { id: 99, language: 'und', label: 'Transcription', displayLanguage: __('auto_generated') },
                    ]);
                    done();
                });
        });

        test('should append only new tracks to settings when non-React controls and tracks already exist', done => {
            const mockRepStatusPromise = Promise.resolve();
            const mockAddTrackPromise = Promise.resolve();
            const addSubtitle = jest.fn();

            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => mockRepStatusPromise,
            });

            // New track's ID would sort it between existing tracks, but we must NOT
            // re-sort this.textTracks: the non-React menu uses array index as data-value
            // and the user's cached selection is an index into this.textTracks.
            dash.player.addTextTrackAsync = jest.fn().mockReturnValue(mockAddTrackPromise);
            dash.player.getTextTracks = jest.fn().mockReturnValue([
                { id: 1, language: 'eng' },
                { id: 5, language: 'und', label: 'Transcription' },
                { id: 10, language: 'spa' },
            ]);
            dash.textTracks = [
                { id: 1, language: 'eng' },
                { id: 10, language: 'spa' },
            ];
            dash.mediaControls.settings = { addSubtitle };

            dash.loadTranscription();

            mockRepStatusPromise
                .then(() => mockAddTrackPromise)
                .then(() => {
                    expect(stubs.loadSubtitles).not.toBeCalled();
                    expect(addSubtitle).toHaveBeenCalledTimes(1);
                    // New track is appended at the end (idx 2), preserving the existing
                    // index → track mapping so the user's cached selection still resolves
                    // to the originally-selected track.
                    expect(addSubtitle).toBeCalledWith(__('auto_generated'), 2);
                    expect(dash.textTracks).toEqual([
                        { id: 1, language: 'eng' },
                        { id: 10, language: 'spa' },
                        { id: 5, language: 'und', label: 'Transcription' },
                    ]);
                    done();
                });
        });

        test('should not add track if player is destroyed before rep is ready', done => {
            const mockRepStatusPromise = Promise.resolve();

            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => mockRepStatusPromise,
            });
            jest.spyOn(dash, 'isDestroyed').mockReturnValue(true);

            dash.player.addTextTrackAsync = jest.fn();

            dash.loadTranscription();

            mockRepStatusPromise.then(() => {
                expect(dash.player.addTextTrackAsync).not.toBeCalled();
                done();
            });
        });

        test('should handle transcription load failure gracefully', async () => {
            const mockRepStatusPromise = Promise.reject(new Error('conversion failed'));

            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => mockRepStatusPromise,
            });

            dash.loadTranscription();

            // Let the rejected getPromise() settle into loadTranscription's catch
            await flushPromises();

            expect(stubs.loadSubtitles).not.toBeCalled();
        });

        test('should use createContentUrlV2 for the transcription URL', () => {
            const createUrlV2 = jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('v2-url');
            jest.spyOn(dash, 'getRepStatus').mockReturnValueOnce({
                destroy: jest.fn(),
                getPromise: () => Promise.resolve(),
            });

            dash.loadTranscription();

            expect(createUrlV2).toHaveBeenCalledWith('https://api.box.com/transcription.vtt');
        });
    });

    describe('loadSubtitles()', () => {
        test('should translate and initialize subtitles in sorted order if there are available subtitles', () => {
            const english = { language: 'eng', id: 5 };
            const spanish = { language: 'spa', id: 6 };
            const russian = { language: 'rus', id: 4 };
            const korean = { language: 'kor', id: 3 };
            const chinese = { language: 'zho', id: 7 };
            const subs = [english, russian, spanish, korean, chinese];
            stubs.mockPlayer.expects('getTextTracks').returns(subs);
            stubs.mockControls
                .expects('initSubtitles')
                .withArgs(['Korean', 'Russian', 'English', 'Spanish', 'Chinese'], 'English');

            dash.loadSubtitles();

            expect(dash.textTracks).toEqual([korean, russian, english, spanish, chinese]);
        });

        test('should be robust to capital iso639 codes', () => {
            const russian = { language: 'RUS', id: 3 };
            const spanish = { language: 'spa', id: 4 };
            const korean = { language: 'KoR', id: 5 };
            const chinese = { language: 'zHO', id: 6 };
            const subs = [russian, spanish, korean, chinese];
            stubs.mockPlayer.expects('getTextTracks').returns(subs);
            stubs.mockControls
                .expects('initSubtitles')
                .withArgs(['Russian', 'Spanish', 'Korean', 'Chinese'], 'English');

            dash.loadSubtitles();

            expect(dash.textTracks).toEqual([russian, spanish, korean, chinese]);
        });

        test('should pass through unrecognized codes', () => {
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(false);
            const russian = { language: 'rus', id: 3 };
            const foo = { language: 'foo', id: 4 };
            const und = { language: 'und', id: 5 };
            const empty = { language: '', id: 6 };
            const doesntmatter = { language: 'doesntmatter', id: 6 };
            const zero = { language: '0', id: 7 };
            const subs = [russian, foo, und, empty, doesntmatter, zero];
            stubs.mockPlayer.expects('getTextTracks').returns(subs);
            stubs.mockControls
                .expects('initSubtitles')
                .withArgs(['Russian', 'foo', 'und', '', 'doesntmatter', '0'], 'English');

            dash.loadSubtitles();

            expect(dash.textTracks).toEqual([russian, foo, und, empty, doesntmatter, zero]);
        });

        test('should map und to Auto-Generated when ai transcription for video subtitles is enabled', () => {
            jest.spyOn(dash, 'featureEnabled').mockImplementation(
                feature => feature === 'aiTranscriptionForVideoSubtitles',
            );
            const und = { language: 'und', id: 5 };
            stubs.mockPlayer.expects('getTextTracks').returns([und]);
            stubs.mockControls.expects('initSubtitles').withArgs([__('auto_generated')], 'English');

            dash.loadSubtitles();

            expect(dash.textTracks).toEqual([und]);
        });

        describe('With React controls', () => {
            beforeEach(() => {
                const english = { language: 'eng', id: 5 };
                const russian = { language: 'rus', id: 4 };
                const spanish = { language: 'spa', id: 6 };
                const korean = { language: 'kor', id: 3 };
                const chinese = { language: 'zho', id: 7 };
                const subs = [english, russian, spanish, korean, chinese];
                stubs.mockPlayer.expects('getTextTracks').returns(subs);

                jest.spyOn(dash, 'getViewerOption').mockImplementation(() => true);
                jest.spyOn(dash, 'initSubtitles').mockImplementation();
                jest.spyOn(dash.mediaControls, 'initSubtitles').mockImplementation();
            });

            test('should call initSubtitles instead', () => {
                dash.loadSubtitles();

                expect(dash.initSubtitles).toBeCalled();
                expect(dash.mediaControls.initSubtitles).not.toBeCalled();
            });
        });
    });

    describe('loadAutoGeneratedCaptions', () => {
        beforeEach(() => {
            dash.autoCaptionDisplayer = {
                append: () => {},
                setTextVisibility: () => {},
                isTextVisible: () => {},
                destroy: () => {},
            };
            dash.createTextCues = jest.fn();
            dash.setupAutoCaptionDisplayer = jest.fn();
            stubs.mockPlayer = sandbox.mock(dash.player);
            stubs.mockDisplayer = sandbox.mock(dash.autoCaptionDisplayer);
        });

        const transcript = {
            appears: [
                {
                    start: 0,
                    end: 1,
                },
            ],
            text: 'sometext',
        };

        const cues = [{ 1: 'foo' }, { 2: 'bar' }];

        test('should do nothing if the transcript has not changed', () => {
            dash.transcript = transcript;
            dash.loadAutoGeneratedCaptions(transcript);
            expect(dash.createTextCues).not.toBeCalled();
        });

        test('should do nothing if no text cues are found', () => {
            dash.createTextCues.mockReturnValue([]);
            dash.setupAutoCaptionDisplayer = jest.fn();

            dash.loadAutoGeneratedCaptions(transcript);
            expect(dash.setupAutoCaptionDisplayer).not.toBeCalled();
        });

        test('should destroy and reset an existing autoCaptionDisplayer', () => {
            stubs.mockDisplayer.expects('destroy');
            stubs.mockDisplayer.expects('setTextVisibility');
            dash.createTextCues.mockReturnValue(cues);
            dash.loadAutoGeneratedCaptions(transcript);

            expect(dash.setupAutoCaptionDisplayer).toBeCalledWith(cues);
        });

        test('should setup a new autoCaptionDisplayer if setting up for first time', () => {
            dash.autoCaptionDisplayer = null;
            dash.createTextCues.mockReturnValue(cues);
            stubs.mockControls.expects('initSubtitles').withArgs(['Auto-Generated'], 'English');
            stubs.mockControls.expects('setLabel').withArgs(sandbox.match.any, 'Auto-Generated Captions');

            dash.loadAutoGeneratedCaptions(transcript);
            expect(dash.setupAutoCaptionDisplayer).toBeCalledWith(cues);
        });

        describe('With React controls', () => {
            beforeEach(() => {
                jest.spyOn(dash, 'getViewerOption').mockImplementation(() => true);
                jest.spyOn(dash, 'initSubtitles').mockImplementation();
                jest.spyOn(dash.mediaControls, 'setLabel').mockImplementation();
                jest.spyOn(dash.mediaControls, 'initSubtitles').mockImplementation();
            });

            test('should update textTracks and call initSubtitles', () => {
                dash.autoCaptionDisplayer = null;
                dash.createTextCues.mockReturnValue(cues);
                dash.loadAutoGeneratedCaptions(transcript);

                expect(dash.initSubtitles).toBeCalled();
                expect(dash.textTracks).toEqual([{ id: 0, language: __('auto_generated') }]);
                expect(dash.mediaControls.setLabel).not.toBeCalled();
                expect(dash.mediaControls.initSubtitles).not.toBeCalled();
            });
        });
    });

    describe('createTextCues()', () => {
        test('should correctly map cues', () => {
            const transcript = { entries: [{ appears: [{ start: 1, end: 2 }], text: 'foo' }] };
            const result = dash.createTextCues(transcript)[0];
            expect(result.startTime).toBe(1);
            expect(result.endTime).toBe(2);

            expect(result.payload).toBe('foo');
        });
    });

    describe('setupAutoCaptionDisplayer()', () => {
        beforeEach(() => {
            stubs.appendStub = jest.fn();
            jest.spyOn(shaka.text, 'SimpleTextDisplayer').mockReturnValue({
                append: stubs.appendStub,
            });
        });

        test('should setup a simpleTextDisplayer and configure the player', () => {
            stubs.mockPlayer.expects('configure').withArgs({
                textDisplayFactory: sandbox.match.any,
            });

            dash.setupAutoCaptionDisplayer('foo');
            expect(stubs.appendStub).toBeCalled();
        });
    });

    describe('loadAlternateAudio()', () => {
        test('should select unique audio tracks', () => {
            const variant1 = { videoId: 0, audioId: 0, language: 'eng', roles: ['audio0'] };
            const variant2 = { videoId: 1, audioId: 0, language: 'eng', roles: ['audio0'] };
            const variant3 = { videoId: 0, audioId: 1, language: 'rus', roles: ['audio1'] };
            const variant4 = { videoId: 1, audioId: 1, language: 'rus', roles: ['audio1'] };
            const variant5 = { videoId: 2, audioId: 1, language: 'rus', roles: ['audio1'] };
            const allVariants = [variant1, variant2, variant3, variant4, variant5];
            stubs.mockPlayer.expects('getVariantTracks').returns(allVariants);
            stubs.mockControls.expects('initAlternateAudio');

            dash.loadAlternateAudio();

            expect(dash.audioTracks).toEqual([
                { id: 0, language: 'eng', role: 'audio0' },
                { id: 1, language: 'rus', role: 'audio1' },
            ]);
        });

        test('should translate and initialize audio in sorted order', () => {
            const variant1 = { videoId: 0, audioId: 0, language: 'eng', roles: ['audio0'] };
            const variant2 = { videoId: 0, audioId: 1, language: 'rus', roles: ['audio0'] };
            const variant3 = { videoId: 0, audioId: 2, language: 'spa', roles: ['audio0'] };
            const variant4 = { videoId: 0, audioId: 3, language: 'kor', roles: ['audio0'] };
            const variant5 = { videoId: 0, audioId: 4, language: 'fra', roles: ['audio0'] };
            const allVariants = [variant3, variant1, variant4, variant2, variant5];
            stubs.mockPlayer.expects('getVariantTracks').returns(allVariants);
            stubs.mockControls
                .expects('initAlternateAudio')
                .withArgs(['English', 'Russian', 'Spanish', 'Korean', 'French']);

            dash.loadAlternateAudio();
        });

        test('should not initialize alternate audio if there is none', () => {
            const variant1 = { videoId: 0, audioId: 0, language: 'eng', roles: ['audio0'] };
            const variant2 = { videoId: 1, audioId: 0, language: 'eng', roles: ['audio0'] };
            const allVariants = [variant1, variant2];
            stubs.mockPlayer.expects('getVariantTracks').returns(allVariants);
            stubs.mockControls.expects('initAlternateAudio').never();

            dash.loadAlternateAudio();

            expect(dash.audioTracks).toEqual([{ id: 0, language: 'eng', role: 'audio0' }]);
        });
    });

    describe('handleSubtitle()', () => {
        test('should select auto-generated track if auto-caption displayer exists', () => {
            stubs.mockDisplayer.expects('setTextVisibility').withArgs(true);
            jest.spyOn(dash.cache, 'get').mockReturnValue('0');

            dash.handleSubtitle();

            expect(stubs.emit).toBeCalledWith('subtitlechange', 'Auto-Generated');
        });

        test('should select track from front of text track list', () => {
            dash.autoCaptionDisplayer = undefined;

            const english = { language: 'eng', id: 3 };
            const russian = { language: 'rus', id: 4 };
            const french = { language: 'fra', id: 5 };
            const spanish = { language: 'spa', id: 6 };
            dash.textTracks = [english, russian, french, spanish];
            jest.spyOn(dash.cache, 'get').mockReturnValue('0');
            stubs.mockPlayer.expects('selectTextTrack').withArgs(english);
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(true);

            dash.handleSubtitle();

            expect(stubs.emit).toBeCalledWith('subtitlechange', 'eng');
        });

        test('should select track from end of text track list', () => {
            dash.autoCaptionDisplayer = undefined;

            const english = { language: 'eng', id: 3 };
            const russian = { language: 'rus', id: 4 };
            const french = { language: 'fre', id: 5 };
            const spanish = { language: 'spa', id: 6 };
            dash.textTracks = [english, russian, french, spanish];
            jest.spyOn(dash.cache, 'get').mockReturnValue('3');
            stubs.mockPlayer.expects('selectTextTrack').withArgs(spanish);
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(true);

            dash.handleSubtitle();

            expect(stubs.emit).toBeCalledWith('subtitlechange', 'spa');
        });

        test('should select track from middle of text track list', () => {
            dash.autoCaptionDisplayer = undefined;

            const english = { language: 'eng', id: 3 };
            const russian = { language: 'rus', id: 4 };
            const french = { language: 'fre', id: 5 };
            const spanish = { language: 'spa', id: 6 };
            dash.textTracks = [english, russian, french, spanish];
            jest.spyOn(dash.cache, 'get').mockReturnValue('1');
            stubs.mockPlayer.expects('selectTextTrack').withArgs(russian);
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(true);

            dash.handleSubtitle();

            expect(stubs.emit).toBeCalledWith('subtitlechange', 'rus');
        });

        test('should turn off subtitles when idx out of bounds', () => {
            const english = { language: 'eng', id: 3 };
            const russian = { language: 'rus', id: 4 };
            const french = { language: 'fre', id: 5 };
            const spanish = { language: 'spa', id: 6 };
            dash.textTracks = [english, russian, french, spanish];
            jest.spyOn(dash.cache, 'get').mockReturnValue('-1');
            stubs.mockPlayer.expects('selectTextTrack').never();
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(false);
            stubs.mockDisplayer.expects('setTextVisibility').withArgs(false);

            dash.handleSubtitle();

            expect(stubs.emit).toBeCalledWith('subtitlechange', null);
        });
    });

    describe('handleAudioTrack()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'enableAudioId').mockImplementation();
        });

        test('should select correct audio', () => {
            dash.audioTracks = [
                { language: 'eng', role: 'audio0' },
                { language: 'eng', role: 'audio1' },
                { language: 'eng', role: 'audio2' },
            ];
            jest.spyOn(dash.cache, 'get').mockReturnValue('1');

            dash.handleAudioTrack();
            expect(dash.enableAudioId).toBeCalledWith('audio1');
        });

        test('should not select audio if index out of bounds', () => {
            dash.audioTracks = [
                { language: 'eng', role: 'audio0' },
                { language: 'eng', role: 'audio1' },
                { language: 'eng', role: 'audio2' },
            ];
            jest.spyOn(dash.cache, 'get').mockReturnValue('3');

            dash.handleAudioTrack();
            expect(dash.enableAudioId).not.toBeCalled();
        });
    });

    describe('calculateVideoDimensions()', () => {
        test('should calculate the video dimensions based on the reps', () => {
            stubs.mockPlayer.expects('isAudioOnly').returns(false);
            stubs.mockPlayer.expects('getVariantTracks').returns([
                { width: 200, videoId: 1 },
                { width: 100, videoId: 2 },
            ]);
            dash.calculateVideoDimensions();
            expect(dash.hdVideoId).toBe(1);
            expect(dash.sdVideoId).toBe(2);
            expect(dash.videoWidth).toBe(200);
        });

        test('should use SD video dimensions if no HD', () => {
            stubs.mockPlayer.expects('isAudioOnly').returns(false);
            stubs.mockPlayer.expects('getVariantTracks').returns([
                { width: 640, videoId: 1, audioId: 2 },
                { width: 640, videoId: 1, audioId: 3 },
            ]);
            dash.calculateVideoDimensions();
            expect(dash.hdVideoId).toBe(-1);
            expect(dash.sdVideoId).toBe(1);
            expect(dash.videoWidth).toBe(640);
        });

        test('should default video dimensions when video is audio-only', () => {
            stubs.mockPlayer.expects('isAudioOnly').returns(true);
            stubs.mockPlayer.expects('getVariantTracks').returns([
                { width: null, videoId: null, audioId: 1 },
                { width: null, videoId: null, audioId: 2 },
            ]);
            dash.calculateVideoDimensions();
            expect(dash.hdVideoId).toBe(-1);
            expect(dash.sdVideoId).toBe(-1);
            expect(dash.videoWidth).toBe(854);
        });
    });

    describe('getBandwidthInterval()', () => {
        beforeEach(() => {
            stubs.destroyed = jest.spyOn(dash, 'isDestroyed').mockReturnValue(false);
            dash.mediaEl = { paused: false, ended: false };
        });

        afterEach(() => {
            dash.mediaEl = null;
        });

        test('should do nothing if the player does not exist', () => {
            stubs.destroyed.mockReturnValue(true);
            dash.getBandwidthInterval();
            expect(dash.bandwidthHistory).toEqual([]);
        });

        test('should do nothing if the player cannot get stats', () => {
            dash.player.getStats = undefined;
            dash.getBandwidthInterval();
            expect(dash.bandwidthHistory).toEqual([]);
        });

        test('should do nothing if the playback is paused', () => {
            dash.mediaEl.paused = true;
            dash.getBandwidthInterval();
            expect(dash.bandwidthHistory).toEqual([]);
        });

        test('should do nothing if the playback ended', () => {
            dash.mediaEl.ended = true;
            dash.getBandwidthInterval();
            expect(dash.bandwidthHistory).toEqual([]);
        });

        test('should get bandwidth stats at current interval', () => {
            stubs.mockPlayer.expects('getStats').returns({
                estimatedBandwidth: 2000,
                streamBandwidth: 1000,
                switchHistory: 'history',
            });
            dash.getBandwidthInterval();
            expect(dash.bandwidthHistory[0]).toEqual({ bandwidth: 2000, stream: 1000 });
            expect(dash.switchHistory[0]).toEqual({ switchHistory: 'history', stream: 1000 });
        });

        test('should display stats visually if stats element exists', () => {
            stubs.mockPlayer.expects('getStats').returns({
                estimatedBandwidth: 2000,
                streamBandwidth: 1000,
                switchHistory: 'history',
            });
            dash.statsEl = { textContent: '' };
            dash.mediaContainerEl = null;

            dash.getBandwidthInterval();
            expect(dash.statsEl.textContent).toBe('2 kbps');
        });
    });

    describe('startBandwidthTracking()', () => {
        test('should start tracking bandwidth', () => {
            dash.startBandwidthTracking();
            expect(dash.statsIntervalId).not.toBeNull();
        });
    });

    describe('removeStats()', () => {
        beforeEach(() => {
            dash.mediaContainerEl = {
                removeChild: () => {},
            };
            stubs.mock = sandbox.mock(dash.mediaContainerEl);
        });

        test('should remove the stats element if it exists', () => {
            dash.statsEl = {};
            stubs.mock.expects('removeChild');
            dash.removeStats();
            expect(dash.statsEl).toBeUndefined();
        });

        test('should do nothing if the stats element does not exist already', () => {
            stubs.mock.expects('removeChild').never();
            dash.removeStats();
            expect(dash.statsEl).toBeUndefined();
        });
    });

    describe('toggleStats()', () => {
        beforeEach(() => {
            stubs.mock = sandbox.mock(dash.mediaContainerEl);
            stubs.removeStats = jest.spyOn(dash, 'removeStats').mockImplementation();
        });

        test('should hide the stats if they were being shown', () => {
            dash.statsEl = { className: '' };
            dash.toggleStats();
            expect(dash.removeStats).toBeCalled();
            expect(dash.statsEl.className).toBe('');
            dash.statsEl = null;
        });

        test('should show the stats if they were being hidden', () => {
            dash.toggleStats();
            expect(dash.removeStats).not.toBeCalled();
            expect(dash.statsEl).toHaveClass('bp-media-dash-stats');
        });
    });

    describe('onKeydown()', () => {
        beforeEach(() => {
            sinon.stub(VideoBaseViewer.prototype, 'onKeydown');
        });

        afterEach(() => {
            VideoBaseViewer.prototype.onKeydown.restore();
        });

        test('should toggle the stats on Shift+I', () => {
            jest.spyOn(dash, 'toggleStats');
            const result = dash.onKeydown('Shift+I');
            expect(dash.toggleStats).toBeCalled();
            expect(result).toBe(true);
        });

        describe('arrow keys', () => {
            beforeEach(() => {
                jest.spyOn(dash, 'frameStep').mockImplementation();
                jest.spyOn(dash, 'quickSeek').mockImplementation();
                jest.spyOn(dash, 'getFps').mockReturnValue(24);
                dash.isAdvancedVideoPlayer = true;
            });

            test.each`
                timeFormat    | key                   | direction    | frames
                ${'timecode'} | ${'ArrowLeft'}        | ${'back'}    | ${1}
                ${'timecode'} | ${'ArrowRight'}       | ${'forward'} | ${1}
                ${'frames'}   | ${'ArrowLeft'}        | ${'back'}    | ${1}
                ${'frames'}   | ${'Shift+ArrowLeft'}  | ${'back'}    | ${5}
                ${'frames'}   | ${'Shift+ArrowRight'} | ${'forward'} | ${5}
            `(
                'should step $frames frame(s) $direction on $key when the time format is $timeFormat',
                ({ direction, frames, key, timeFormat }) => {
                    jest.spyOn(dash, 'getTimeFormat').mockReturnValue(timeFormat);

                    expect(dash.onKeydown(key)).toBe(true);
                    expect(dash.frameStep).toBeCalledWith(direction, frames);
                    expect(VideoBaseViewer.prototype.onKeydown.called).toBe(false);
                },
            );

            test.each`
                key                   | seconds
                ${'Shift+ArrowLeft'}  | ${-10}
                ${'Shift+ArrowRight'} | ${10}
            `('should skip $seconds seconds on $key when the time format is standard', ({ key, seconds }) => {
                jest.spyOn(dash, 'getTimeFormat').mockReturnValue('standard');

                expect(dash.onKeydown(key)).toBe(true);
                expect(dash.quickSeek).toBeCalledWith(seconds);
                expect(dash.frameStep).not.toBeCalled();
            });

            test('should defer to the 5 second skip when the time format is standard', () => {
                jest.spyOn(dash, 'getTimeFormat').mockReturnValue('standard');

                dash.onKeydown('ArrowRight');

                expect(dash.frameStep).not.toBeCalled();
                expect(VideoBaseViewer.prototype.onKeydown.calledWith('ArrowRight')).toBe(true);
            });

            test('should skip by seconds when the frame rate is unknown', () => {
                dash.getFps.mockReturnValue(undefined);
                jest.spyOn(dash, 'getTimeFormat').mockReturnValue('frames');

                dash.onKeydown('ArrowLeft');
                dash.onKeydown('Shift+ArrowLeft');

                expect(dash.frameStep).not.toBeCalled();
                expect(VideoBaseViewer.prototype.onKeydown.calledWith('ArrowLeft')).toBe(true);
                expect(dash.quickSeek).toBeCalledWith(-10);
            });

            test('should keep the 5 second skip and ignore Shift when the advanced player flag is off', () => {
                dash.isAdvancedVideoPlayer = false;
                jest.spyOn(dash, 'getTimeFormat').mockReturnValue('frames');

                dash.onKeydown('ArrowLeft');
                dash.onKeydown('Shift+ArrowRight');

                expect(dash.frameStep).not.toBeCalled();
                expect(dash.quickSeek).not.toBeCalled();
                expect(VideoBaseViewer.prototype.onKeydown.calledWith('ArrowLeft')).toBe(true);
                expect(VideoBaseViewer.prototype.onKeydown.calledWith('Shift+ArrowRight')).toBe(true);
            });

            test.each`
                keys                     | key                     | event
                ${'Cmd + Left'}          | ${'Meta+ArrowLeft'}     | ${{ metaKey: true }}
                ${'Ctrl + Right'}        | ${'Control+ArrowRight'} | ${{ ctrlKey: true }}
                ${'Cmd + Shift + Left'}  | ${'Shift+ArrowLeft'}    | ${{ metaKey: true, shiftKey: true }}
                ${'Cmd + Shift + Right'} | ${'Shift+ArrowRight'}   | ${{ metaKey: true, shiftKey: true }}
            `('should leave $keys to the browser', ({ event, key }) => {
                VideoBaseViewer.prototype.onKeydown.returns(false);
                jest.spyOn(dash, 'getTimeFormat').mockReturnValue('frames');

                expect(dash.onKeydown(key, event)).toBe(false);
                expect(dash.frameStep).not.toBeCalled();
                expect(dash.quickSeek).not.toBeCalled();
            });
        });

        test('should call super keydown handler for all other keys', () => {
            jest.spyOn(dash, 'toggleStats');
            const result = dash.onKeydown('blah');
            expect(dash.toggleStats).not.toBeCalled();
            expect(result).not.toBe(true);
        });

        test('should frame step back on , when fps is available and feature enabled', () => {
            dash.player = {
                getVariantTracks: () => [{ frameRate: 30, active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(true);
            jest.spyOn(dash, 'frameStep').mockImplementation();

            const result = dash.onKeydown(',');

            expect(dash.frameStep).toBeCalledWith('back');
            expect(result).toBe(true);
        });

        test('should frame step forward on . when fps is available and feature enabled', () => {
            dash.player = {
                getVariantTracks: () => [{ frameRate: 30, active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(true);
            jest.spyOn(dash, 'frameStep').mockImplementation();

            const result = dash.onKeydown('.');

            expect(dash.frameStep).toBeCalledWith('forward');
            expect(result).toBe(true);
        });

        test('should not frame step on , when fps is not available', () => {
            dash.player = {
                getVariantTracks: () => [{ active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(true);
            jest.spyOn(dash, 'frameStep').mockImplementation();

            dash.onKeydown(',');

            expect(dash.frameStep).not.toBeCalled();
        });

        test('should not frame step on , when feature flag is disabled', () => {
            dash.player = {
                getVariantTracks: () => [{ frameRate: 30, active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(false);
            jest.spyOn(dash, 'frameStep').mockImplementation();

            dash.onKeydown(',');

            expect(dash.frameStep).not.toBeCalled();
        });
    });

    describe('showGearHdIcon()', () => {
        const hdTrack = {
            videoId: 1,
        };

        const sdTrack = {
            videoId: 2,
        };

        beforeEach(() => {
            dash.hdVideoId = 1;
        });

        test('should add the hd class', () => {
            expect(dash.wrapperEl).not.toHaveClass(CSS_CLASS_HD);
            dash.showGearHdIcon(hdTrack);
            expect(dash.wrapperEl).toHaveClass(CSS_CLASS_HD);
        });

        test('should remove the hd class', () => {
            expect(dash.wrapperEl).not.toHaveClass(CSS_CLASS_HD);
            dash.showGearHdIcon(hdTrack);
            expect(dash.wrapperEl).toHaveClass(CSS_CLASS_HD);
            dash.showGearHdIcon(sdTrack);
            expect(dash.wrapperEl).not.toHaveClass(CSS_CLASS_HD);
        });
    });

    describe('handleBuffering()', () => {
        beforeEach(() => {
            jest.spyOn(Timer, 'createTag').mockReturnValue('foo');
            jest.spyOn(Timer, 'get').mockReturnValue({ elapsed: 5 });
            jest.spyOn(Timer, 'reset');
            jest.spyOn(Timer, 'start');
            jest.spyOn(Timer, 'stop');
        });

        test('should start a timer if buffering is true', () => {
            dash.handleBuffering({ buffering: true });
            expect(Timer.start).toBeCalled();
            expect(Timer.stop).not.toBeCalled();
            expect(Timer.reset).not.toBeCalled();
            expect(dash.metrics.totalBufferLag).toBe(0);
        });

        test('should stop the timer if buffering is false', () => {
            dash.handleBuffering({ buffering: false });
            expect(Timer.start).not.toBeCalled();
            expect(Timer.stop).toBeCalled();
            expect(Timer.reset).toBeCalled();
            expect(dash.metrics.totalBufferLag).toBe(5);
        });
    });

    describe('processBufferFillMetric()', () => {
        beforeEach(() => {
            jest.spyOn(Timer, 'createTag').mockReturnValue('foo');
            jest.spyOn(Timer, 'get').mockReturnValue({ elapsed: 5 });
            jest.spyOn(dash, 'emitMetric');
        });

        test('should process the buffer fill metric', () => {
            dash.processBufferFillMetric();

            expect(Timer.createTag).toBeCalledWith(0, 'bufferFill');
            expect(Timer.get).toBeCalledWith('foo');
            expect(dash.emitMetric).toBeCalledWith('media_metric_buffer_fill', 5);
            expect(dash.metrics.bufferFill).toBe(5);
        });
    });

    describe('processMetrics()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'determineWatchLength').mockReturnValue(10);
            jest.spyOn(dash, 'emitMetric');
            dash.mediaEl.duration = 5;
        });

        test('should not emit an event if loaded is false', () => {
            dash.loaded = false;
            const expMetrics = {
                bufferFill: 0,
                duration: 0,
                lagRatio: 0,
                seeked: false,
                totalBufferLag: 0,
                watchLength: 0,
            };

            dash.processMetrics();

            expect(dash.emitMetric).not.toBeCalled();
            expect(dash.metrics).toEqual(expMetrics);
        });

        test('should process the current playback metrics if loaded', () => {
            dash.loaded = true;
            dash.metrics.totalBufferLag = 1000;

            const expMetrics = {
                bufferFill: 0,
                duration: 5000,
                lagRatio: 100,
                seeked: false,
                totalBufferLag: 1000,
                watchLength: 10,
            };

            dash.processMetrics();

            expect(dash.emitMetric).toBeCalledWith('media_metric_end_playback', 100);
            expect(dash.metrics).toEqual(expMetrics);
        });
    });

    describe('determineWatchLength()', () => {
        test('should return -1 if mediaEl does not exist', () => {
            dash.mediaEl = null;

            expect(dash.determineWatchLength()).toBe(-1);
        });

        test('should return -1 if mediaEl.played is falsy', () => {
            dash.mediaEl.played = false;

            expect(dash.determineWatchLength()).toBe(-1);
        });

        test('should return 0 if there are no played parts', () => {
            dash.mediaEl.played = [];

            expect(dash.determineWatchLength()).toBe(0);
        });

        test('should return the sum of all the played parts', () => {
            dash.mediaEl.played = {
                length: 2,
                start: jest.fn().mockImplementation().mockReturnValueOnce(0).mockReturnValueOnce(10),
                end: jest.fn().mockImplementation().mockReturnValueOnce(5).mockReturnValueOnce(15),
            };

            expect(dash.determineWatchLength()).toBe(10000);
        });
    });

    describe('setAudioTrack()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'enableAudioId').mockImplementation();
            jest.spyOn(dash, 'renderUI').mockImplementation();
            dash.controls = {
                destroy: jest.fn(),
                render: jest.fn(),
            };
            dash.audioTracks = [
                { id: 0, language: 'eng', role: 'audio0' },
                { id: 1, language: 'rus', role: 'audio1' },
            ];
        });

        test('should do nothing if the audioTrackId is not found', () => {
            dash.setAudioTrack(-1);

            expect(dash.enableAudioId).not.toBeCalled();
            expect(dash.renderUI).not.toBeCalled();
        });

        test('should update the UI', () => {
            dash.setAudioTrack(1);

            expect(dash.enableAudioId).toBeCalled();
            expect(dash.renderUI).toBeCalled();
            expect(dash.selectedAudioTrack).toBe(1);
        });
    });

    describe('setQuality()', () => {
        const HD_VIDEO_ID = 1;
        const SD_VIDEO_ID = -1;

        beforeEach(() => {
            dash.hdVideoId = HD_VIDEO_ID;
            dash.sdVideoId = SD_VIDEO_ID;
            jest.spyOn(dash, 'emit').mockImplementation();
            jest.spyOn(dash, 'enableVideoId').mockImplementation();
            jest.spyOn(dash, 'enableAdaptation').mockImplementation();
            jest.spyOn(dash, 'renderUI').mockImplementation();
            jest.spyOn(dash.cache, 'set').mockImplementation();
        });

        test.each`
            quality | videoId
            ${'sd'} | ${SD_VIDEO_ID}
            ${'hd'} | ${HD_VIDEO_ID}
        `('should set the quality to $quality', ({ quality, videoId }) => {
            dash.setQuality(quality);
            expect(dash.selectedQuality).toBe(quality);
            expect(dash.cache.set).toBeCalledWith('media-quality', quality, true);
            expect(dash.enableAdaptation).toBeCalledWith(false);
            expect(dash.enableVideoId).toBeCalledWith(videoId);
            expect(dash.emit).toBeCalledWith('qualitychange', quality);
            expect(dash.renderUI).toBeCalled();
        });

        test('should set the quality to auto', () => {
            dash.setQuality('auto');
            expect(dash.selectedQuality).toBe('auto');
            expect(dash.cache.set).toBeCalledWith('media-quality', 'auto', true);
            expect(dash.enableAdaptation).toBeCalledWith(true);
            expect(dash.enableVideoId).not.toBeCalled();
            expect(dash.emit).toBeCalledWith('qualitychange', 'auto');
            expect(dash.renderUI).toBeCalled();
        });

        test('should set unknown quality to auto', () => {
            dash.setQuality('unknown');
            expect(dash.selectedQuality).toBe('auto');
            expect(dash.cache.set).toBeCalledWith('media-quality', 'auto', true);
            expect(dash.enableAdaptation).toBeCalledWith(true);
            expect(dash.enableVideoId).not.toBeCalled();
            expect(dash.emit).toBeCalledWith('qualitychange', 'auto');
            expect(dash.renderUI).toBeCalled();
        });

        test('should not save to cache if saveToCache is false', () => {
            dash.setQuality('auto', false);
            expect(dash.cache.set).toBeCalledWith('media-quality', 'auto', false);
        });
    });

    describe('initSubtitles()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'getSubtitleId').mockImplementation();
            jest.spyOn(dash, 'setSubtitle').mockImplementation();
            jest.spyOn(dash.cache, 'get').mockImplementation();
            jest.spyOn(dash.cache, 'set').mockImplementation();

            const english = { language: 'eng', id: 5 };
            const russian = { language: 'rus', id: 4 };
            const spanish = { language: 'es', id: 6 };
            const korean = { language: 'kor', id: 3 };
            const chinese = { language: 'zho', id: 7 };
            const subs = [english, russian, spanish, korean, chinese];

            dash.textTracks = subs;
        });

        test('should add displayLanguage to the textTracks', () => {
            dash.initSubtitles();

            const displayLanguages = ['English', 'Russian', 'Spanish', 'Korean', 'Chinese'];
            dash.textTracks.forEach(({ displayLanguage }, index) => {
                expect(displayLanguage).toBe(displayLanguages[index]);
            });
        });

        test('should prefer the client locale language for subtitles', () => {
            dash.options.location = { locale: 'es' };

            dash.initSubtitles();

            expect(dash.selectedSubtitle).toBe(6);
        });

        test('should fall back to English for subtitles', () => {
            dash.initSubtitles();

            expect(dash.selectedSubtitle).toBe(5);
        });

        test('should fall back to the first track for subtitles', () => {
            const russian = { language: 'rus', id: 4 };
            const spanish = { language: 'es', id: 6 };
            const korean = { language: 'kor', id: 3 };
            const chinese = { language: 'zho', id: 7 };
            const subs = [russian, spanish, korean, chinese];

            dash.textTracks = subs;

            dash.initSubtitles();

            expect(dash.selectedSubtitle).toBe(4);
        });

        test('should set media-subtitles-toggle to true by default', () => {
            dash.initSubtitles();

            expect(dash.cache.set).toBeCalledWith('media-subtitles-toggle', true, true);
        });
    });

    describe('setSubtitle()', () => {
        beforeEach(() => {
            jest.spyOn(dash, 'emit').mockImplementation();
            jest.spyOn(dash, 'renderUI').mockImplementation();
            jest.spyOn(dash.cache, 'set').mockImplementation();

            const english = { language: 'eng', id: 5 };
            const russian = { language: 'rus', id: 4 };
            const spanish = { language: 'es', id: 6 };
            const korean = { language: 'kor', id: 3 };
            const chinese = { language: 'zho', id: 7 };
            const subs = [english, russian, spanish, korean, chinese];

            dash.textTracks = subs;
        });

        test('should select auto-generated track if auto-caption displayer exists', () => {
            stubs.mockDisplayer.expects('setTextVisibility').withArgs(true);

            dash.setSubtitle(5);

            expect(dash.emit).toBeCalledWith('subtitlechange', 'Auto-Generated');
            expect(dash.renderUI).toBeCalled();
        });

        test('should select track from front of text track list', () => {
            dash.autoCaptionDisplayer = undefined;

            stubs.mockPlayer.expects('selectTextTrack').withArgs({ language: 'eng', id: 5 });
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(true);

            dash.setSubtitle(5);

            expect(dash.emit).toBeCalledWith('subtitlechange', 'eng');
            expect(dash.renderUI).toBeCalled();
        });

        test('should select track from end of text track list', () => {
            dash.autoCaptionDisplayer = undefined;

            stubs.mockPlayer.expects('selectTextTrack').withArgs({ language: 'zho', id: 7 });
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(true);

            dash.setSubtitle(7);

            expect(dash.emit).toBeCalledWith('subtitlechange', 'zho');
            expect(dash.renderUI).toBeCalled();
        });

        test('should select track from middle of text track list', () => {
            dash.autoCaptionDisplayer = undefined;

            stubs.mockPlayer.expects('selectTextTrack').withArgs({ language: 'es', id: 6 });
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(true);

            dash.setSubtitle(6);

            expect(stubs.emit).toBeCalledWith('subtitlechange', 'es');
            expect(dash.renderUI).toBeCalled();
        });

        test('should turn off subtitles when idx out of bounds', () => {
            stubs.mockPlayer.expects('selectTextTrack').never();
            stubs.mockPlayer.expects('setTextTrackVisibility').withArgs(false);
            stubs.mockDisplayer.expects('setTextVisibility').withArgs(false);

            dash.setSubtitle(-1);

            expect(stubs.emit).toBeCalledWith('subtitlechange', null);
            expect(dash.renderUI).toBeCalled();
        });

        test('should not set the subtitle ID to cache when turning off', () => {
            dash.setSubtitle(-1);

            expect(dash.cache.set).toBeCalledWith('media-subtitles-toggle', false, true);
            expect(dash.cache.set).not.toBeCalledWith('media-subtitles');
        });

        test('should set the subtitle ID to cache when not turning off', () => {
            dash.setSubtitle(5);

            expect(dash.cache.set).toBeCalledWith('media-subtitles-toggle', true, true);
            expect(dash.cache.set).toBeCalledWith('media-subtitles', 5, true);
        });
    });

    describe('frameStep()', () => {
        beforeEach(() => {
            dash.player = { getVariantTracks: () => [{ frameRate: 25, active: true }], destroy: jest.fn() };
            jest.spyOn(dash, 'quickSeek').mockImplementation();
        });

        test.each`
            direction    | frames       | seconds
            ${'forward'} | ${undefined} | ${1 / 25}
            ${'back'}    | ${undefined} | ${-1 / 25}
            ${'forward'} | ${5}         | ${5 / 25}
            ${'back'}    | ${5}         | ${-5 / 25}
        `(
            'should seek $seconds seconds when stepping $frames frame(s) $direction',
            ({ direction, frames, seconds }) => {
                dash.frameStep(direction, frames);

                expect(dash.quickSeek).toBeCalledWith(seconds);
            },
        );
    });

    describe('getFps()', () => {
        test('should return manifest fps when frameStep is enabled and fps is available', () => {
            dash.player = {
                getVariantTracks: () => [{ frameRate: 30, active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockImplementation(feature => feature === 'frameStep.enabled');

            expect(dash.getFps()).toBe(30);
        });

        test('should return undefined when frameStep is enabled but fps is unavailable', () => {
            dash.player = {
                getVariantTracks: () => [{ active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockImplementation(feature => feature === 'frameStep.enabled');

            expect(dash.getFps()).toBeUndefined();
        });

        test('should return undefined when frameStep is not enabled', () => {
            dash.player = {
                getVariantTracks: () => [{ frameRate: 30, active: true }],
                destroy: jest.fn(),
            };
            jest.spyOn(dash, 'featureEnabled').mockReturnValue(false);

            expect(dash.getFps()).toBeUndefined();
        });
    });

    describe('renderUI()', () => {
        const getProps = instance => instance.controls.render.mock.calls[0][0].props;
        beforeEach(() => {
            jest.spyOn(dash, 'getViewerOption').mockImplementation(() => true);
            jest.spyOn(dash, 'isPlayingHD').mockImplementation(() => false);
            dash.controls = {
                destroy: jest.fn(),
                render: jest.fn(),
            };
        });

        test('should render react controls with the correct props', () => {
            dash.videoAnnotationsEnabled = true;
            dash.annotator = {};
            dash.renderUI();

            expect(getProps(dash)).toMatchObject({
                audioTrack: undefined,
                audioTracks: [],
                autoplay: false,
                currentTime: expect.any(Number),
                isPlaying: expect.any(Boolean),
                isPlayingHD: false,
                videoAnnotationsEnabled: true,
                onAudioTrackChange: dash.setAudioTrack,
                onAutoplayChange: dash.setAutoplay,
                onFullscreenToggle: dash.toggleFullscreen,
                onMuteChange: dash.toggleMute,
                onPlayPause: dash.handlePlayRequest,
                onQualityChange: dash.setQuality,
                onRateChange: dash.setRate,
                onTimeChange: dash.handleTimeupdateFromMediaControls,
                onVolumeChange: dash.setVolume,
                quality: 'sd',
                rate: '1.0',
                volume: expect.any(Number),
            });
            expect(getProps(dash)).not.toHaveProperty('onPlayNextChange');
            expect(getProps(dash)).not.toHaveProperty('playNext');
        });

        test('should pass play next props to VideoControlsV2', () => {
            dash.isVideoPlayerV2 = true;
            dash.renderUI();

            expect(getProps(dash)).toMatchObject({
                onPlayNextChange: dash.setPlayNext,
                playNext: false,
            });
        });

        test('should pass the remembered time format', () => {
            dash.isVideoPlayerV2 = true;
            jest.spyOn(dash, 'getFps').mockReturnValue(24);
            jest.spyOn(dash, 'getTimeFormat').mockReturnValue('timecode');
            dash.renderUI();

            expect(getProps(dash)).toMatchObject({
                onTimeFormatChange: dash.setTimeFormat,
                timeFormat: 'timecode',
            });
        });

        test('should not remember the time format for a video without a frame rate', () => {
            dash.isVideoPlayerV2 = true;
            jest.spyOn(dash, 'getFps').mockReturnValue(undefined);
            jest.spyOn(dash, 'getTimeFormat').mockReturnValue('frames');
            dash.renderUI();

            expect(getProps(dash).onTimeFormatChange).toBeUndefined();
            expect(getProps(dash).timeFormat).toBeUndefined();
        });

        test('should pass isBlueprintEnabled to VideoControlsV2 when the media Blueprint flag is on', () => {
            dash.isVideoPlayerV2 = true;
            jest.spyOn(dash, 'featureEnabled').mockImplementation(
                feature => feature === 'blueprintMigrationMediaControls.enabled',
            );
            dash.renderUI();
            expect(getProps(dash).isBlueprintEnabled).toBe(true);
        });

        test('should render VideoControlsV2 with subclass props when a subclass opts into the v2 controls', () => {
            const onVrToggle = jest.fn();
            jest.spyOn(dash, 'isVideoControlsV2Enabled').mockReturnValue(true);
            jest.spyOn(dash, 'getVideoControlsV2Props').mockReturnValue({ isVrShown: true, onVrToggle });
            dash.renderUI();

            expect(getProps(dash)).toMatchObject({
                isVrShown: true,
                onPlayNextChange: dash.setPlayNext,
                onVrToggle,
            });
        });

        test('should only pass the scrub preview handlers when the seek preview is enabled', () => {
            jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(false);
            dash.renderUI();
            expect(getProps(dash)).not.toHaveProperty('onScrub');
            expect(getProps(dash)).not.toHaveProperty('onHoverTimeChange');

            dash.controls.render.mockClear();
            dash.isSeekPreviewEnabled.mockReturnValue(true);
            dash.renderUI();
            expect(getProps(dash)).toMatchObject({
                onHoverTimeChange: dash.schedulePrefetchAt,
                onScrub: dash.handleScrub,
                onScrubEnd: dash.handleScrubEnd,
                onScrubStart: dash.handleScrubStart,
            });
        });

        test('should show the scrub time and keep the pause icon while scrubbing', () => {
            Object.defineProperty(dash.mediaEl, 'paused', { configurable: true, value: true });
            dash.scrubTime = 42;
            dash.shouldResumeAfterScrub = true;
            dash.renderUI();

            expect(getProps(dash)).toMatchObject({ currentTime: 42, isPlaying: true });
        });

        test('should not enable annotations if video annotations are disabled', () => {
            dash.videoAnnotationsEnabled = false;
            dash.annotator = {};
            dash.renderUI();
            const props = getProps(dash);
            expect(props).toHaveProperty('videoAnnotationsEnabled', false);
        });

        test('should not enable annotations if annotator does not exist', () => {
            dash.videoAnnotationsEnabled = true;
            dash.annotator = null;
            dash.renderUI();

            const props = getProps(dash);
            expect(props).toHaveProperty('videoAnnotationsEnabled', false);
        });

        test('should not enable annotations if video annotations are not enabled and no annotator exists', () => {
            dash.videoAnnotationsEnabled = false;
            dash.annotator = null;
            dash.renderUI();
            const props = getProps(dash);
            expect(props).toHaveProperty('videoAnnotationsEnabled', false);
        });
    });

    describe('requestFilter() with header auth', () => {
        beforeEach(() => {
            dash.options.file.watermark_info = { is_watermarked: false };
            dash.watermarkCacheBust = 12345;
        });

        test('should rewrite the manifest URI and attach auth headers', () => {
            const request = {
                uris: ['http://localhost/original/manifest.mpd'],
                headers: {},
            };

            jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('http://localhost/content/manifest.mpd');
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token123' });

            dash.requestFilter(shaka.net.NetworkingEngine.RequestType.MANIFEST, request);

            expect(dash.createContentUrlV2).toHaveBeenCalledWith(
                'http://localhost/original/manifest.mpd',
                'manifest.mpd',
            );
            expect(dash.appendAuthHeader).toHaveBeenCalled();
            expect(request.uris).toEqual(['http://localhost/content/manifest.mpd']);
            expect(request.headers).toEqual({ Authorization: 'Bearer token123' });
        });

        test('should rewrite segment URIs and attach auth headers', () => {
            const request = {
                uris: ['http://localhost/original/segment1.m4s'],
                headers: {},
            };

            jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('http://localhost/content/segment1.m4s');
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token123' });

            dash.requestFilter(shaka.net.NetworkingEngine.RequestType.SEGMENT, request);

            expect(dash.createContentUrlV2).toHaveBeenCalledWith('http://localhost/original/segment1.m4s', undefined);
            expect(dash.appendAuthHeader).toHaveBeenCalled();
            expect(request.uris).toEqual(['http://localhost/content/segment1.m4s']);
            expect(request.headers).toEqual({ Authorization: 'Bearer token123' });
        });

        test('should append watermark query param for segments when watermarked', () => {
            dash.options.file.watermark_info = { is_watermarked: true };
            const request = {
                uris: ['http://localhost/original/segment1.m4s'],
                headers: {},
            };

            jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('http://localhost/content/segment1.m4s');
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token123' });

            dash.requestFilter(shaka.net.NetworkingEngine.RequestType.SEGMENT, request);

            expect(request.uris[0]).toContain('watermark_content=12345');
        });
    });

    describe('prefetch() with header auth', () => {
        beforeEach(() => {
            dash.options.representation = {
                content: {
                    url_template: 'www.box.com/dash',
                },
            };
            jest.spyOn(dash, 'isRepresentationReady').mockReturnValue(true);
        });

        test('should use createContentUrlV2 with auth headers', () => {
            jest.spyOn(dash, 'createContentUrlV2').mockReturnValue('http://localhost/content/manifest.mpd');
            jest.spyOn(dash, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token123' });
            jest.spyOn(stubs.api, 'get').mockReturnValue(Promise.resolve());

            dash.prefetch({ content: true });

            expect(dash.createContentUrlV2).toHaveBeenCalledWith('www.box.com/dash', 'manifest.mpd');
            expect(dash.appendAuthHeader).toHaveBeenCalled();
            expect(stubs.api.get).toHaveBeenCalledWith('http://localhost/content/manifest.mpd', {
                type: 'document',
                headers: { Authorization: 'Bearer token123' },
            });
        });
    });

    describe('loadFilmStrip() with header auth', () => {
        const FILMSTRIP_TEMPLATE = 'www.box.com/filmstrip.jpg';
        const FILMSTRIP_URL = 'http://localhost/filmstrip.jpg';
        const FILMSTRIP_BLOB = 'blob:http://localhost/abc';
        const ASPECT = 1.78;
        const INTERVAL = 2;

        beforeEach(() => {
            dash.options.file = {
                id: 123,
                representations: {
                    entries: [
                        {
                            representation: 'filmstrip',
                            content: { url_template: FILMSTRIP_TEMPLATE },
                            metadata: { interval: INTERVAL },
                        },
                    ],
                },
            };
            dash.aspect = ASPECT;
            jest.spyOn(dash, 'getRepStatus').mockReturnValue({
                getPromise: () => Promise.resolve(),
                destroy: jest.fn(),
                removeListener: jest.fn(),
            });
            jest.spyOn(dash.mediaControls, 'initFilmstrip').mockImplementation();
        });

        describe('legacy controls', () => {
            let revokeSpy;

            beforeEach(() => {
                jest.spyOn(dash, 'createContentUrlV2').mockReturnValue(FILMSTRIP_URL);
                jest.spyOn(dash, 'useReactControls').mockReturnValue(false);
                revokeSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            });

            afterEach(() => {
                revokeSpy.mockRestore();
            });

            test('should fetch the filmstrip as a blob URL via headers', async () => {
                jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue(FILMSTRIP_BLOB);

                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.createContentUrlV2).toHaveBeenCalledWith(FILMSTRIP_TEMPLATE);
                expect(dash.fetchContentAsBlobUrl).toHaveBeenCalledWith(FILMSTRIP_URL);
                expect(dash.filmstripUrl).toBe(FILMSTRIP_BLOB);
                expect(dash.mediaControls.initFilmstrip).toHaveBeenCalledWith(
                    FILMSTRIP_BLOB,
                    expect.any(Object),
                    ASPECT,
                    INTERVAL,
                );
            });

            test('should revoke the blob URL on destroy', async () => {
                jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue(FILMSTRIP_BLOB);

                dash.loadFilmStrip();
                await flushPromises();
                expect(dash.filmstripUrl).toBe(FILMSTRIP_BLOB);

                dash.destroy();

                expect(revokeSpy).toHaveBeenCalledWith(FILMSTRIP_BLOB);
            });

            test('should release the blob URL if the viewer is destroyed mid-fetch', async () => {
                let resolveFetch;
                jest.spyOn(dash, 'fetchContentAsBlobUrl').mockReturnValue(
                    new Promise(resolve => {
                        resolveFetch = resolve;
                    }),
                );

                dash.loadFilmStrip();
                await flushPromises(); // getPromise().then resolved; fetch is pending

                dash.destroy();
                resolveFetch('blob:http://localhost/late');
                await flushPromises();

                expect(revokeSpy).toHaveBeenCalledWith('blob:http://localhost/late');
            });

            test('should swallow a fetchContentAsBlobUrl rejection without breaking the viewer', async () => {
                jest.spyOn(dash, 'fetchContentAsBlobUrl').mockRejectedValue(new Error('boom'));
                const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.filmstripUrl).toBeNull();
                expect(dash.mediaControls.initFilmstrip).not.toHaveBeenCalled();
                expect(warnSpy).toHaveBeenCalledWith('Filmstrip load failed', expect.any(Error));
                warnSpy.mockRestore();
            });
        });

        test('should fetch as blob and re-render with React controls', async () => {
            jest.spyOn(dash, 'createContentUrlV2').mockReturnValue(FILMSTRIP_URL);
            jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue(FILMSTRIP_BLOB);
            jest.spyOn(dash, 'useReactControls').mockReturnValue(true);
            jest.spyOn(dash, 'renderUI').mockImplementation();

            dash.loadFilmStrip();
            await flushPromises();

            expect(dash.fetchContentAsBlobUrl).toHaveBeenCalledWith(FILMSTRIP_URL);
            expect(dash.filmstripUrl).toBe(FILMSTRIP_BLOB);
            expect(dash.renderUI).toHaveBeenCalled();
        });

        describe('seek preview', () => {
            const isHidden = () => dash.bufferingSpinnerEl.classList.contains('bp-is-hidden');
            const setMedia = props =>
                Object.entries(props).forEach(([name, value]) =>
                    Object.defineProperty(dash.mediaEl, name, { configurable: true, value }),
                );
            const mockPreview = () => ({
                destroy: jest.fn(),
                endScrub: jest.fn(),
                hide: jest.fn(),
                isTimeBuffered: jest.fn(() => false),
                isVisible: jest.fn(() => true),
                showFrame: jest.fn(() => true),
                showVideo: jest.fn(),
                startScrub: jest.fn(),
            });

            beforeEach(() => {
                jest.spyOn(dash, 'createContentUrlV2').mockReturnValue(FILMSTRIP_URL);
                jest.spyOn(dash, 'fetchContentAsBlobUrl').mockResolvedValue(FILMSTRIP_BLOB);
                jest.spyOn(dash, 'useReactControls').mockReturnValue(true);
                jest.spyOn(dash, 'renderUI').mockImplementation();
                jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            });

            afterEach(() => {
                jest.useRealTimers();
            });

            test('should not create the seek preview when the feature is off', async () => {
                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.seekPreview).toBeUndefined();
            });

            test('should create the seek preview from the filmstrip and remove it on destroy', async () => {
                jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
                dash.loadFilmStrip();
                await flushPromises();
                const { el } = dash.seekPreview;

                expect(dash.seekPreview.interval).toBe(INTERVAL);
                expect(dash.mediaEl.nextElementSibling).toBe(el);

                dash.destroy();
                expect(el.isConnected).toBe(false);
                dash = null;
            });

            test('should hand an active drag to a seek preview created mid-drag', async () => {
                jest.spyOn(dash, 'isSeekPreviewEnabled').mockReturnValue(true);
                dash.isScrubbing = true;

                dash.loadFilmStrip();
                await flushPromises();

                expect(dash.seekPreview.isScrubbing).toBe(true);
            });

            test('should reposition only a visible seek preview on resize', () => {
                jest.spyOn(VideoBaseViewer.prototype, 'resize').mockImplementation();
                dash.seekPreview = { ...mockPreview(), position: jest.fn() };

                dash.resize();
                expect(dash.seekPreview.position).toHaveBeenCalledTimes(1);

                dash.seekPreview.isVisible.mockReturnValue(false);
                dash.resize();
                expect(dash.seekPreview.position).toHaveBeenCalledTimes(1);
            });

            describe('spinner', () => {
                beforeEach(() => {
                    jest.useFakeTimers();
                    dash.seekPreview = mockPreview();
                });

                test('should suppress the spinner while the preview is visible and bring it back if the segment is slow', () => {
                    dash.bufferingSpinnerEl.classList.remove('bp-is-hidden');

                    dash.handleSeekPreviewShow();
                    dash.showBufferingSpinner();
                    jest.advanceTimersByTime(999);
                    expect(isHidden()).toBe(true);

                    jest.advanceTimersByTime(1);
                    expect(isHidden()).toBe(false);
                });

                test('should not start the delayed spinner while scrubbing', () => {
                    dash.isScrubbing = true;

                    dash.handleSeekPreviewShow();
                    jest.advanceTimersByTime(1000);

                    expect(isHidden()).toBe(true);
                });

                test('should cancel the delayed spinner on hide and only show it if the frame is still loading outside a seek', () => {
                    setMedia({ paused: false, readyState: HTMLMediaElement.HAVE_ENOUGH_DATA, seeking: false });
                    dash.handleSeekPreviewShow();
                    dash.seekPreview.isVisible.mockReturnValue(false);
                    dash.handleSeekPreviewHide();
                    jest.advanceTimersByTime(1000);
                    expect(isHidden()).toBe(true);

                    setMedia({ readyState: HTMLMediaElement.HAVE_METADATA, seeking: true });
                    dash.handleSeekPreviewHide();
                    expect(isHidden()).toBe(true);

                    setMedia({ seeking: false });
                    dash.handleSeekPreviewHide();
                    expect(isHidden()).toBe(false);

                    dash.hideBufferingSpinner();
                    setMedia({ paused: true });
                    dash.handleSeekPreviewHide();
                    expect(isHidden()).toBe(false);
                });
            });

            describe('scrubbing', () => {
                beforeEach(() => {
                    jest.spyOn(dash.mediaEl, 'pause').mockImplementation();
                    jest.spyOn(dash, 'handleTimeupdateFromMediaControls').mockImplementation();
                    jest.spyOn(dash, 'play').mockResolvedValue();
                    dash.seekPreview = mockPreview();
                });

                test('should pause for the drag, preview frames without seeking, then seek and resume on release', () => {
                    setMedia({ paused: false });

                    dash.handleScrubStart();
                    expect(dash.mediaEl.pause).toHaveBeenCalled();
                    expect(dash.seekPreview.startScrub).toHaveBeenCalled();

                    dash.handleScrub(30);
                    expect(dash.seekPreview.showFrame).toHaveBeenCalledWith(30);
                    expect(dash.scrubTime).toBe(30);
                    expect(dash.handleTimeupdateFromMediaControls).not.toHaveBeenCalled();

                    dash.handleScrubEnd(30);
                    expect(dash.isScrubbing).toBe(false);
                    expect(dash.scrubTime).toBeUndefined();
                    expect(dash.handleTimeupdateFromMediaControls).toHaveBeenCalledWith(30);
                    expect(dash.seekPreview.endScrub).toHaveBeenCalled();
                    expect(dash.seekPreviewSpinnerTimeoutId).toBeDefined();
                    expect(dash.play).toHaveBeenCalled();
                });

                test('should not pause or resume a video that was already paused', () => {
                    setMedia({ paused: true });

                    dash.handleScrubStart();
                    dash.handleScrubEnd(30);

                    expect(dash.mediaEl.pause).not.toHaveBeenCalled();
                    expect(dash.play).not.toHaveBeenCalled();
                });

                test('should seek during the drag when the target is buffered or has no frame', () => {
                    dash.seekPreview.isTimeBuffered.mockReturnValueOnce(true);
                    dash.handleScrub(30);
                    expect(dash.seekPreview.showVideo).toHaveBeenCalled();

                    dash.seekPreview.showFrame.mockReturnValueOnce(false);
                    dash.handleScrub(40);

                    expect(dash.handleTimeupdateFromMediaControls.mock.calls).toEqual([[30], [40]]);
                    expect(dash.scrubTime).toBeUndefined();
                });

                test('should suppress the spinner during the drag and cancel the seek spinner timer on release', () => {
                    jest.useFakeTimers();
                    dash.seekPreview.isVisible.mockReturnValue(false);
                    dash.bufferingSpinnerEl.classList.remove('bp-is-hidden');

                    dash.handleScrubStart();
                    expect(isHidden()).toBe(true);

                    setMedia({ seeking: true });
                    dash.seekingHandler();
                    dash.handleScrubEnd(30);
                    jest.advanceTimersByTime(1000);
                    expect(isHidden()).toBe(true);
                });

                test('should prefetch the segment under a drag that rests on an unbuffered frame', () => {
                    jest.useFakeTimers();
                    Object.defineProperty(dash.mediaEl, 'buffered', { configurable: true, value: { length: 0 } });

                    dash.handleScrub(30);
                    jest.advanceTimersByTime(100);

                    expect(prefetchSegmentsAt).toHaveBeenCalledWith(dash.player, 30, undefined);
                });

                test('should cancel a pending prefetch on release', () => {
                    jest.useFakeTimers();

                    dash.handleScrub(30);
                    dash.handleScrubEnd(30);
                    jest.advanceTimersByTime(100);

                    expect(prefetchSegmentsAt).not.toHaveBeenCalled();
                });

                test('should cancel a pending prefetch when the drag moves onto buffered time or a missing frame', () => {
                    jest.useFakeTimers();

                    dash.handleScrub(30);
                    dash.seekPreview.isTimeBuffered.mockReturnValueOnce(true);
                    dash.handleScrub(10);
                    jest.advanceTimersByTime(100);

                    dash.handleScrub(30);
                    dash.seekPreview.showFrame.mockReturnValueOnce(false);
                    dash.handleScrub(40);
                    jest.advanceTimersByTime(100);

                    expect(prefetchSegmentsAt).not.toHaveBeenCalled();
                });

                test('should keep the drag prefetch when the pointer leaves the scrubber', () => {
                    jest.useFakeTimers();
                    Object.defineProperty(dash.mediaEl, 'buffered', { configurable: true, value: { length: 0 } });

                    dash.handleScrubStart();
                    dash.handleScrub(30);
                    dash.schedulePrefetchAt(null);
                    jest.advanceTimersByTime(100);

                    expect(prefetchSegmentsAt).toHaveBeenCalledWith(dash.player, 30, undefined);
                });
            });
        });
    });

    describe('schedulePrefetchAt()', () => {
        const setBuffered = ranges =>
            Object.defineProperty(dash.mediaEl, 'buffered', {
                configurable: true,
                value: {
                    end: i => ranges[i][1],
                    length: ranges.length,
                    start: i => ranges[i][0],
                },
            });

        beforeEach(() => {
            jest.useFakeTimers();
            setBuffered([[0, 20]]);
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        test('should prefetch the segment under a pointer that rests over unbuffered time', () => {
            dash.schedulePrefetchAt(30);
            jest.advanceTimersByTime(99);
            expect(prefetchSegmentsAt).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);
            expect(prefetchSegmentsAt).toHaveBeenCalledWith(dash.player, 30, undefined);
        });

        test('should hand prefetched video segments to the frame video and prepare its frame', () => {
            dash.frameVideo = { addSegment: jest.fn(), destroy: jest.fn(), prepareFrame: jest.fn() };

            dash.schedulePrefetchAt(30);
            jest.advanceTimersByTime(100);

            expect(dash.frameVideo.prepareFrame).toHaveBeenCalledWith(30);
            expect(prefetchSegmentsAt).toHaveBeenCalledWith(dash.player, 30, dash.frameVideo.addSegment);
        });

        test('should only prefetch where the pointer stops', () => {
            dash.schedulePrefetchAt(30);
            jest.advanceTimersByTime(50);
            dash.schedulePrefetchAt(40);
            jest.advanceTimersByTime(100);

            expect(prefetchSegmentsAt.mock.calls).toEqual([[dash.player, 40]]);
        });

        test('should not prefetch buffered time or after the pointer leaves', () => {
            dash.schedulePrefetchAt(10);
            jest.advanceTimersByTime(100);

            dash.schedulePrefetchAt(30);
            dash.schedulePrefetchAt(null);
            jest.advanceTimersByTime(100);

            expect(prefetchSegmentsAt).not.toHaveBeenCalled();
        });

        test('should cancel a pending prefetch and clear prefetched segments on destroy', () => {
            dash.schedulePrefetchAt(30);
            dash.destroy();
            jest.advanceTimersByTime(100);

            expect(prefetchSegmentsAt).not.toHaveBeenCalled();
            expect(clearPrefetchedSegments).toHaveBeenCalled();
            dash = null;
        });
    });
});
