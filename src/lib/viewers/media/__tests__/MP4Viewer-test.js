import MP4Viewer from '../MP4Viewer';
import VideoControls from '../VideoControls';
import VideoControlsV2 from '../VideoControlsV2';
import BaseViewer from '../../BaseViewer';
import { VIEWER_EVENT } from '../../../events';
import { PRELOAD_REP_NAME } from '../../../constants';

const sandbox = sinon.createSandbox();
let mp4;

describe('lib/viewers/media/MP4Viewer', () => {
    const setupFunc = BaseViewer.prototype.setup;

    beforeEach(() => {
        fixture.load('viewers/media/__tests__/MP4Viewer-test.html');
        const containerEl = document.querySelector('.container');
        mp4 = new MP4Viewer({
            container: containerEl,
            file: {
                id: 1,
            },
            cache: {
                has: jest.fn(),
                get: jest.fn(),
                set: jest.fn(),
                unset: jest.fn(),
            },
        });

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
        mp4.containerEl = containerEl;
        mp4.mediaControls = {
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

        mp4.mediaEl = {
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
            classList: { add: jest.fn(), remove: jest.fn() },
            paused: false,
            volume: 1,
            buffered: {},
            currentTime: 0,
            duration: 0,
        };
        mp4.mediaContainerEl = {
            clientWidth: 100,
            clientHeight: 100,
            focus: jest.fn(),
        };
        mp4.annotationControlsFSM = {
            subscribe: jest.fn(),
            getMode: jest.fn(() => 'none'),
        };
    });

    afterEach(() => {
        sandbox.verifyAndRestore();
        fixture.cleanup();

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (mp4 && typeof mp4.destroy === 'function') {
            mp4.destroy();
        }

        mp4 = null;
    });

    describe('setup()', () => {
        test('should have proper class added to wrapper', () => {
            mp4.setup();
            expect(mp4.wrapperEl).toHaveClass('bp-media-mp4');
        });
    });

    describe('loadeddataHandler()', () => {
        beforeEach(() => {
            jest.spyOn(mp4, 'isDestroyed').mockReturnValue(false);
            jest.spyOn(mp4, 'showMedia').mockImplementation();
            jest.spyOn(mp4, 'isAutoplayEnabled').mockReturnValue(true);
            jest.spyOn(mp4, 'autoplay').mockImplementation();
            jest.spyOn(mp4, 'resize').mockImplementation();
            jest.spyOn(mp4, 'handleVolume').mockImplementation();
            jest.spyOn(mp4, 'showPlayButton').mockImplementation();
            jest.spyOn(mp4, 'calculateVideoDimensions').mockImplementation();
            jest.spyOn(mp4, 'addEventListenersForMediaElement').mockImplementation();
            jest.spyOn(mp4, 'loadUI').mockImplementation();
            jest.spyOn(mp4, 'loadUIReact').mockImplementation();
            jest.spyOn(mp4, 'emit').mockImplementation();
            jest.spyOn(mp4, 'showAndHideReactControls').mockImplementation();
            jest.spyOn(mp4, 'setMediaTime').mockImplementation();
            jest.spyOn(mp4, 'syncInstantPreviewWithLoadedVideo').mockImplementation();
        });

        test('should do nothing if the player is destroyed', () => {
            jest.spyOn(mp4, 'isDestroyed').mockReturnValue(true);
            jest.spyOn(mp4, 'showMedia');
            mp4.loadeddataHandler();
            expect(mp4.showMedia).not.toHaveBeenCalled();
            expect(mp4.syncInstantPreviewWithLoadedVideo).not.toHaveBeenCalled();
        });

        test('should load the metadata for the media element, show the media/play button, load subs, check for autoplay, and set focus without react controls', () => {
            mp4.options.autoFocus = true;
            mp4.startTimeInSeconds = 10;
            mp4.loadeddataHandler();
            expect(mp4.syncInstantPreviewWithLoadedVideo).toHaveBeenCalled();
            expect(mp4.autoplay).toHaveBeenCalled();
            expect(mp4.showMedia).toHaveBeenCalled();
            expect(mp4.showPlayButton).toHaveBeenCalled();
            expect(mp4.calculateVideoDimensions).toHaveBeenCalled();
            expect(mp4.emit).toHaveBeenCalledWith(VIEWER_EVENT.load);
            expect(mp4.loaded).toBe(true);
            expect(mp4.mediaContainerEl.focus).toHaveBeenCalled();
            expect(mp4.loadUI).toHaveBeenCalled();
            expect(mp4.showAndHideReactControls).not.toHaveBeenCalled();
            expect(mp4.mediaControls.show).toHaveBeenCalled();
            expect(mp4.setMediaTime).toHaveBeenCalledWith(10);
        });

        test('should load the metadata for the media element, show the media/play button, load subs, check for autoplay, and set focus with react controls', () => {
            jest.spyOn(mp4, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            mp4.options.autoFocus = true;
            mp4.startTimeInSeconds = 10;
            mp4.loadeddataHandler();
            expect(mp4.autoplay).toHaveBeenCalled();
            expect(mp4.showMedia).toHaveBeenCalled();
            expect(mp4.showPlayButton).toHaveBeenCalled();
            expect(mp4.calculateVideoDimensions).toHaveBeenCalled();
            expect(mp4.emit).toHaveBeenCalledWith(VIEWER_EVENT.load);
            expect(mp4.loaded).toBe(true);
            expect(mp4.mediaContainerEl.focus).toHaveBeenCalled();
            expect(mp4.showAndHideReactControls).not.toHaveBeenCalled();
            expect(mp4.mediaControls.show).toHaveBeenCalled();
            expect(mp4.loadUIReact).toHaveBeenCalled();
            expect(mp4.loadUI).not.toHaveBeenCalled();
            expect(mp4.showAndHideReactControls).not.toHaveBeenCalled();
            expect(mp4.setMediaTime).toHaveBeenCalledWith(10);
        });

        test('should call emitFirstRenderMetric', () => {
            jest.spyOn(mp4, 'emitFirstRenderMetric').mockImplementation();

            mp4.loadeddataHandler();

            expect(mp4.emitFirstRenderMetric).toHaveBeenCalled();
        });

        test('should resume user-requested play via resumeUserRequestedPlay so rejected play recovers', () => {
            jest.spyOn(mp4, 'resumeUserRequestedPlay').mockImplementation();
            mp4.userRequestedPlay = true;

            mp4.loadeddataHandler();

            expect(mp4.resumeUserRequestedPlay).toHaveBeenCalled();
        });
    });

    describe('load()', () => {
        test('should not emit VIEWER_EVENT.load when representation is PRELOAD_REP_NAME (JPG-only)', () => {
            mp4.options.representation = { representation: PRELOAD_REP_NAME };
            jest.spyOn(mp4, 'showPreload').mockImplementation();
            jest.spyOn(mp4, 'emit').mockImplementation();

            mp4.load();

            expect(mp4.showPreload).toHaveBeenCalled();
            expect(mp4.emit).not.toHaveBeenCalledWith(VIEWER_EVENT.load);
        });
    });

    describe('renderUI()', () => {
        const getProps = instance => instance.controls.render.mock.calls[0][0].props;

        beforeEach(() => {
            mp4.controls = { render: jest.fn() };
            mp4.annotationModule = { getColor: jest.fn() };
            mp4.options = { showAnnotationsDrawingCreate: false };
            mp4.aspect = 1.78;
            jest.spyOn(mp4, 'areNewAnnotationsEnabled').mockReturnValue(false);
            jest.spyOn(mp4, 'hasAnnotationCreatePermission').mockReturnValue(false);
            jest.spyOn(mp4, 'isAutoplayEnabled').mockReturnValue(false);
            jest.spyOn(mp4, 'isPlayNextEnabled').mockReturnValue(false);
            jest.spyOn(mp4, 'featureEnabled').mockReturnValue(false);
            jest.spyOn(mp4, 'getRate').mockReturnValue(1);
        });

        test('should render VideoControlsV2 when isVideoPlayerV2 is true', () => {
            mp4.isVideoPlayerV2 = true;
            mp4.renderUI();
            expect(mp4.controls.render).toHaveBeenCalledWith(expect.objectContaining({ type: VideoControlsV2 }));
            expect(getProps(mp4)).toMatchObject({
                onPlayNextChange: mp4.setPlayNext,
                playNext: false,
            });
        });

        test('should render VideoControls when isVideoPlayerV2 is false', () => {
            mp4.isVideoPlayerV2 = false;
            mp4.renderUI();
            expect(mp4.controls.render).toHaveBeenCalledWith(expect.objectContaining({ type: VideoControls }));
            expect(getProps(mp4)).not.toHaveProperty('onPlayNextChange');
            expect(getProps(mp4)).not.toHaveProperty('playNext');
        });

        test('should wire the settings menu handlers into the controls', () => {
            mp4.renderUI();

            expect(getProps(mp4)).toMatchObject({
                autoplay: false,
                onAutoplayChange: mp4.setAutoplay,
                onRateChange: mp4.setRate,
                rate: 1,
            });
        });

        test.each`
            videoAnnotationsEnabled | annotator | expected
            ${true}                 | ${{}}     | ${true}
            ${true}                 | ${null}   | ${false}
            ${false}                | ${{}}     | ${false}
        `(
            'should set videoAnnotationsEnabled to $expected when the flag is $videoAnnotationsEnabled and annotator is $annotator',
            ({ videoAnnotationsEnabled, annotator, expected }) => {
                mp4.videoAnnotationsEnabled = videoAnnotationsEnabled;
                mp4.annotator = annotator;

                mp4.renderUI();

                expect(getProps(mp4).videoAnnotationsEnabled).toBe(expected);
            },
        );

        test('should pass isBlueprintEnabled to VideoControlsV2 when the media Blueprint flag is on', () => {
            mp4.isVideoPlayerV2 = true;
            mp4.featureEnabled.mockImplementation(feature => feature === 'blueprintMigrationMediaControls.enabled');
            mp4.renderUI();
            expect(getProps(mp4).isBlueprintEnabled).toBe(true);
        });
    });

    describe('calculateVideoDimensions()', () => {
        test('should calculate video dimensions', () => {
            mp4.mediaContainerEl = {
                clientWidth: 100,
                clientHeight: 100,
            };
            mp4.calculateVideoDimensions();
            expect(mp4.videoWidth).toBe(100);
            expect(mp4.videoHeight).toBe(100);
            expect(mp4.aspect).toBe(1);
        });

        test('should calculate video dimensions when video is stretched horizontally', () => {
            mp4.mediaContainerEl = {
                clientWidth: 200,
                clientHeight: 100,
            };
            mp4.calculateVideoDimensions();
            expect(mp4.videoWidth).toBe(200);
            expect(mp4.videoHeight).toBe(100);
            expect(mp4.aspect).toBe(2);
        });

        test('should calculate video dimensions when video is stretched vertically', () => {
            mp4.mediaContainerEl = {
                clientWidth: 100,
                clientHeight: 200,
            };
            mp4.calculateVideoDimensions();
            expect(mp4.videoWidth).toBe(100);
            expect(mp4.videoHeight).toBe(200);
            expect(mp4.aspect).toBe(0.5);
        });
    });
});
