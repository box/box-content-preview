/* eslint-disable no-unused-expressions */
import { act } from 'react';
import { within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import noop from 'lodash/noop';
import BaseViewer from '../../BaseViewer';
import ControlsRoot from '../../controls';
import MediaBaseViewer from '../MediaBaseViewer';
import VideoBaseViewer from '../VideoBaseViewer';
import VideoPreloader from '../VideoPreloader';
import { CLASS_HIDDEN, CLASS_INVISIBLE, CLASS_IS_TRANSPARENT } from '../../../constants';
import * as fileUtil from '../../../file';

let containerEl;
let rootEl;
let videoBase;

describe('lib/viewers/media/VideoBaseViewer', () => {
    const setupFunc = BaseViewer.prototype.setup;

    beforeEach(() => {
        fixture.load('viewers/media/__tests__/VideoBaseViewer-test.html');
        containerEl = document.querySelector('.container');
        rootEl = document.querySelector('.bp');

        videoBase = new VideoBaseViewer({
            cache: {
                set: () => {},
                has: () => {},
                get: () => {},
                unset: () => {},
            },
            file: {
                id: 1,
            },
            container: containerEl,
            content: {
                url_template: 'www.netflix.com',
            },
        });
        videoBase.mediaControls = {
            on: jest.fn(),
            addListener: jest.fn(),
            removeAllListeners: jest.fn(),
            destroy: jest.fn(),
            show: jest.fn(),
            toggle: jest.fn(),
            resizeTimeScrubber: jest.fn(),
        };

        videoBase.useReactControls = jest.fn().mockReturnValue(false);

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
        videoBase.containerEl = containerEl;
        videoBase.rootEl = rootEl;
        videoBase.setup();
        // build/jest/envWindow.js replaces `paused` with a writable property that has no value.
        Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: true });
    });

    afterEach(() => {
        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (videoBase && typeof videoBase.destroy === 'function') {
            videoBase.destroy();
        }
        videoBase = null;
    });

    describe('setup()', () => {
        test('should set up media element, play button, and lower lights', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });

            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBase.useReactControls = jest.fn().mockReturnValue(false);
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.mediaEl.getAttribute('preload')).toBe('auto');
            expect(videoBase.mediaEl.getAttribute('playsinline')).toBe('');
            expect(videoBase.playButtonEl.className).toBe('bp-media-play-button bp-is-hidden');
            expect(videoBase.playButtonEl).toContainHTML('<path d="M0 0h24v24H0z" fill="none"');
            expect(VideoBaseViewer.prototype.lowerLights).toBeCalled();

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should not build play button with seek buttons if useReactControls is true', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            jest.spyOn(videoBase, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            videoBase.containerEl = containerEl;
            videoBase.setup();
            expect(videoBase.playButtonEl).toBeUndefined();
            expect(videoBase.seekForwardButtonEl).toBeUndefined();
            expect(videoBase.seekBackwardButtonEl).toBeUndefined();
            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should add V2 classes when videoPlayerV2 feature is enabled', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBase.useReactControls = jest.fn().mockReturnValue(false);
            jest.spyOn(videoBase, 'featureEnabled').mockImplementation(flag => flag === 'videoPlayerV2.enabled');
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.wrapperEl.classList.contains('bp-media--v2')).toBe(true);
            expect(videoBase.mediaStageEl).toBeUndefined();
            expect(videoBase.mediaContainerEl.parentNode).toBe(videoBase.wrapperEl);
            expect(videoBase.mediaContainerEl.classList.contains('bp-media-container--v2')).toBe(true);
            expect(videoBase.isVideoPosterEarlyPaint).toBe(false);

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should add V2 stage when videoPosterEarlyPaint is enabled', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBase.useReactControls = jest.fn().mockReturnValue(false);
            jest.spyOn(videoBase, 'featureEnabled').mockImplementation(
                flag => flag === 'videoPlayerV2.enabled' || flag === 'videoPosterEarlyPaint.enabled',
            );
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.isVideoPosterEarlyPaint).toBe(true);
            expect(videoBase.mediaStageEl.classList.contains('bp-media-stage--v2')).toBe(true);
            expect(videoBase.mediaStageEl.parentNode).toBe(videoBase.wrapperEl);
            expect(videoBase.mediaContainerEl.parentNode).toBe(videoBase.mediaStageEl);

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test.each`
            flags                                                           | expected
            ${['videoPlayerV2.enabled', 'fullscreenInControlsBar.enabled']} | ${true}
            ${['videoPlayerV2.enabled']}                                    | ${false}
            ${['videoPlayerV2.enabled', 'advancedVideoPlayer.enabled']}     | ${false}
            ${['fullscreenInControlsBar.enabled']}                          | ${false}
        `('should set isFullscreenInControlsBar to $expected when $flags are on', ({ flags, expected }) => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBase.useReactControls = jest.fn().mockReturnValue(false);
            jest.spyOn(videoBase, 'featureEnabled').mockImplementation(flag => flags.includes(flag));
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.isFullscreenInControlsBar).toBe(expected);

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test.each`
            flags                                                       | expected
            ${['videoPlayerV2.enabled', 'advancedVideoPlayer.enabled']} | ${true}
            ${['videoPlayerV2.enabled']}                                | ${false}
            ${['advancedVideoPlayer.enabled']}                          | ${false}
        `('should set isAdvancedVideoPlayer to $expected when $flags are on', ({ flags, expected }) => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBase.useReactControls = jest.fn().mockReturnValue(false);
            jest.spyOn(videoBase, 'featureEnabled').mockImplementation(flag => flags.includes(flag));
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.isAdvancedVideoPlayer).toBe(expected);

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should not add V2 classes when videoPlayerV2 feature is disabled', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBase.useReactControls = jest.fn().mockReturnValue(false);
            jest.spyOn(videoBase, 'featureEnabled').mockReturnValue(false);
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.wrapperEl.classList.contains('bp-media--v2')).toBe(false);
            expect(videoBase.mediaStageEl).toBeUndefined();
            expect(videoBase.mediaContainerEl.parentNode).toBe(videoBase.wrapperEl);
            expect(videoBase.mediaContainerEl.classList.contains('bp-media-container--v2')).toBe(false);

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should not shift buffering spinner when videoPlayerV2 is enabled', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            jest.spyOn(videoBase, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            jest.spyOn(videoBase, 'featureEnabled').mockImplementation(flag => flag === 'videoPlayerV2.enabled');
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.bufferingSpinnerEl.style.marginTop).toBe('');
            expect(videoBase.bufferingSpinnerEl).toHaveClass('bp-media-buffering-spinner');
            expect(videoBase.bufferingSpinnerEl).not.toHaveClass('bp-MediaLoadingIndicator');

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should render the Blueprint loading indicator as the buffering spinner when the flag is on', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            jest.spyOn(videoBase, 'isBlueprintMediaControlsEnabled').mockReturnValue(true);
            videoBase.containerEl = containerEl;
            act(() => videoBase.setup());

            const { bufferingSpinnerEl } = videoBase;
            const indicator = bufferingSpinnerEl.querySelector('.bp-MediaLoadingIndicator');
            expect(bufferingSpinnerEl).toHaveClass('bp-is-hidden');
            expect(bufferingSpinnerEl).not.toHaveClass('bp-media-buffering-spinner');
            expect(indicator.style.marginTop).toBe('');
            expect(indicator.querySelector('[role="status"]')).toHaveAttribute('aria-label', 'Loading');

            act(() => videoBase.destroy());
            expect(videoBase.bufferingSpinnerRoot).toBeUndefined();
            expect(bufferingSpinnerEl.childElementCount).toBe(0);

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should shift buffering spinner when useReactControls is true but videoPlayerV2 is disabled', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            jest.spyOn(videoBase, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            jest.spyOn(videoBase, 'featureEnabled').mockReturnValue(false);
            videoBase.containerEl = containerEl;
            videoBase.setup();

            expect(videoBase.bufferingSpinnerEl.style.marginTop).toBe('-100px');

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });

        test('should shift the Blueprint loading indicator when useReactControls is true but videoPlayerV2 is disabled', () => {
            const { lowerLights } = VideoBaseViewer.prototype;

            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: jest.fn(),
            });
            Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
            videoBase = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            jest.spyOn(videoBase, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            jest.spyOn(videoBase, 'featureEnabled').mockReturnValue(false);
            jest.spyOn(videoBase, 'isBlueprintMediaControlsEnabled').mockReturnValue(true);
            videoBase.containerEl = containerEl;
            act(() => videoBase.setup());

            expect(videoBase.bufferingSpinnerEl.style.marginTop).toBe('');
            expect(videoBase.bufferingSpinnerEl.querySelector('.bp-MediaLoadingIndicator').style.marginTop).toBe(
                '-100px',
            );

            act(() => videoBase.destroy());
            Object.defineProperty(VideoBaseViewer.prototype, 'lowerLights', {
                value: lowerLights,
            });
        });
    });

    describe('destroy()', () => {
        test('should remove event listeners on the media and play button', () => {
            jest.spyOn(videoBase.mediaEl, 'removeEventListener');
            jest.spyOn(videoBase.playButtonEl, 'removeEventListener');

            videoBase.destroy();

            expect(videoBase.mediaEl.removeEventListener).toBeCalledWith('mousemove', videoBase.mousemoveHandler);
            expect(videoBase.mediaEl.removeEventListener).toBeCalledWith('click', videoBase.pointerHandler);
            expect(videoBase.mediaEl.removeEventListener).toBeCalledWith('touchstart', videoBase.pointerHandler);
            expect(videoBase.mediaEl.removeEventListener).toBeCalledWith('seeking', videoBase.seekingHandler);
            expect(videoBase.mediaEl.removeEventListener).toBeCalledWith('waiting', videoBase.waitingHandler);
            expect(videoBase.playButtonEl.removeEventListener).toBeCalledWith('click', videoBase.handlePlayRequest);
        });

        test('should block late Instant Preview paint and clean up the preloader', () => {
            videoBase.preloader = {
                blockFuturePosterPaint: jest.fn(),
                cleanupPreload: jest.fn(),
            };

            videoBase.destroy();

            expect(videoBase.preloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(videoBase.preloader.cleanupPreload).toHaveBeenCalled();
        });
    });

    describe('loadeddataHandler()', () => {
        const loadeddataHandlerFunc = MediaBaseViewer.prototype.loadeddataHandler;

        beforeEach(() => {
            Object.defineProperty(MediaBaseViewer.prototype, 'loadeddataHandler', { value: jest.fn() });
        });

        afterEach(() => {
            Object.defineProperty(MediaBaseViewer.prototype, 'loadeddataHandler', { value: loadeddataHandlerFunc });
        });

        test('should show the play button', () => {
            jest.spyOn(videoBase, 'showPlayButton');
            videoBase.loadeddataHandler();
            expect(videoBase.showPlayButton).toBeCalled();
        });

        test('should show the controls briefly', () => {
            videoBase.controls = {
                controlsLayer: {
                    hide: jest.fn(),
                    show: jest.fn(),
                },
            };
            videoBase.mediaControls = null;
            videoBase.loadeddataHandler();

            expect(videoBase.controls.controlsLayer.show).toBeCalled();
            expect(videoBase.controls.controlsLayer.hide).toBeCalled();
        });

        test('should retry showAndHideReactControls 10 times if show == noop', () => {
            jest.spyOn(videoBase, 'showAndHideReactControls');

            jest.useFakeTimers();

            videoBase.controls = {
                controlsLayer: {
                    hide: jest.fn(),
                    show: noop,
                },
            };
            videoBase.mediaControls = null;
            videoBase.loadeddataHandler();

            jest.runAllTimers();

            expect(videoBase.showAndHideReactControls).toBeCalledTimes(11);
        });
    });

    describe('showAndHideReactControls()', () => {
        test('should retry function 10 times if show === noop', () => {
            jest.spyOn(videoBase, 'showAndHideReactControls');

            jest.useFakeTimers();

            videoBase.controls = {
                controlsLayer: {
                    hide: jest.fn(),
                    show: noop,
                },
            };
            videoBase.mediaControls = null;
            videoBase.showAndHideReactControls();

            jest.runAllTimers();

            expect(videoBase.showAndHideReactControls).toBeCalledTimes(11);
        });
    });

    describe('loadUIReact()', () => {
        beforeEach(() => {
            Object.defineProperty(MediaBaseViewer.prototype, 'loadUIReact', { value: jest.fn() });
            jest.spyOn(videoBase, 'renderUI').mockImplementation();
        });

        test('should create the controls root and render the controls', () => {
            videoBase.mediaContainerEl = document.createElement('div');
            videoBase.loadUIReact();

            expect(videoBase.controls).toBeInstanceOf(ControlsRoot);
            expect(videoBase.controls.handleHide).toEqual(videoBase.handleControlsHide);
            expect(videoBase.controls.handleShow).toEqual(videoBase.handleControlsShow);
            expect(videoBase.renderUI).toBeCalled();
        });

        test('should mount controls on wrapperEl when videoPlayerV2 is enabled', () => {
            videoBase.mediaContainerEl = document.createElement('div');
            videoBase.wrapperEl = document.createElement('div');
            videoBase.isVideoPlayerV2 = true;
            videoBase.loadUIReact();

            expect(videoBase.controls).toBeInstanceOf(ControlsRoot);
            expect(videoBase.controls.containerEl).toEqual(videoBase.wrapperEl);
        });

        test('should mount controls on mediaContainerEl when videoPlayerV2 is disabled', () => {
            videoBase.mediaContainerEl = document.createElement('div');
            videoBase.wrapperEl = document.createElement('div');
            videoBase.isVideoPlayerV2 = false;
            videoBase.loadUIReact();

            expect(videoBase.controls).toBeInstanceOf(ControlsRoot);
            expect(videoBase.controls.containerEl).toEqual(videoBase.mediaContainerEl);
        });
    });

    describe('pointerHandler()', () => {
        test('should prevent default, stop propagation, and toggle the controls on touchstart', () => {
            const event = {
                type: 'touchstart',
                preventDefault: jest.fn(),
                stopPropagation: jest.fn(),
            };

            videoBase.pointerHandler(event);
            expect(event.stopPropagation).toBeCalled();
            expect(event.preventDefault).toBeCalled();
            expect(videoBase.mediaControls.toggle).toBeCalled();
        });

        test('should wake the react controls on touchstart when there are no legacy controls', () => {
            const event = {
                type: 'touchstart',
                preventDefault: jest.fn(),
                stopPropagation: jest.fn(),
            };
            videoBase.mediaControls = undefined;
            videoBase.controls = { handleTouchStart: jest.fn() };

            videoBase.pointerHandler(event);

            expect(event.preventDefault).toBeCalled();
            expect(event.stopPropagation).toBeCalled();
            expect(videoBase.controls.handleTouchStart).toBeCalledTimes(1);
        });

        test('should only toggle the legacy controls on touchstart when both control types exist', () => {
            const event = {
                type: 'touchstart',
                preventDefault: jest.fn(),
                stopPropagation: jest.fn(),
            };
            videoBase.controls = { handleTouchStart: jest.fn() };

            videoBase.pointerHandler(event);

            expect(videoBase.mediaControls.toggle).toBeCalled();
            expect(videoBase.controls.handleTouchStart).not.toBeCalled();
        });

        test('should call handlePlayRequest on click', () => {
            jest.spyOn(videoBase, 'handlePlayRequest').mockImplementation();

            videoBase.pointerHandler({ type: 'click' });
            expect(videoBase.handlePlayRequest).toBeCalled();
        });
    });

    describe('handlePlayRequest()', () => {
        beforeEach(() => {
            jest.spyOn(videoBase, 'togglePlay').mockImplementation();
        });

        test('should call preloader.showLoading() when preloader exists', () => {
            const mockPreloader = { showLoading: jest.fn() };
            videoBase.preloader = mockPreloader;

            videoBase.handlePlayRequest();

            expect(mockPreloader.showLoading).toHaveBeenCalled();
        });

        test('should not throw when no preloader is present', () => {
            videoBase.preloader = undefined;

            expect(() => videoBase.handlePlayRequest()).not.toThrow();
        });

        test('should set userRequestedPlay and call togglePlay', () => {
            videoBase.handlePlayRequest();

            expect(videoBase.userRequestedPlay).toBe(true);
            expect(videoBase.togglePlay).toHaveBeenCalled();
        });
    });

    describe('handlePlayError()', () => {
        test('should keep userRequestedPlay and spinner while initial metadata is still loading', () => {
            videoBase.loaded = false;
            videoBase.userRequestedPlay = true;
            videoBase.preloader = { hideLoading: jest.fn() };
            jest.spyOn(videoBase, 'showPlayButton').mockImplementation();

            videoBase.handlePlayError(new Error('AbortError'));

            expect(videoBase.userRequestedPlay).toBe(true);
            expect(videoBase.preloader.hideLoading).not.toHaveBeenCalled();
            expect(videoBase.showPlayButton).not.toHaveBeenCalled();
        });

        test('should restore the preload overlay and play button when play rejects after load', () => {
            videoBase.loaded = true;
            videoBase.userRequestedPlay = true;
            videoBase.preloader = { hideLoading: jest.fn() };
            jest.spyOn(videoBase, 'showPlayButton').mockImplementation();

            videoBase.handlePlayError(new Error('NotAllowedError'));

            expect(videoBase.userRequestedPlay).toBe(false);
            expect(videoBase.preloader.hideLoading).toHaveBeenCalledWith({ restorePlayOverlay: true });
            expect(videoBase.showPlayButton).toHaveBeenCalled();
        });

        test('should keep the thumbnail play overlay hidden when narrow playContainerEl exists', () => {
            videoBase.loaded = true;
            videoBase.userRequestedPlay = true;
            videoBase.playContainerEl = document.createElement('div');
            videoBase.preloader = { hideLoading: jest.fn() };
            jest.spyOn(videoBase, 'showPlayButton').mockImplementation();

            videoBase.handlePlayError(new Error('NotAllowedError'));

            expect(videoBase.preloader.hideLoading).toHaveBeenCalledWith({ restorePlayOverlay: false });
        });
    });

    describe('dismissPreload()', () => {
        test('should hide preload, remove CLASS_INVISIBLE, and resize when preload is visible', () => {
            const mockPreloader = {
                wrapperEl: document.createElement('div'),
                hidePreload: jest.fn(),
                blockFuturePosterPaint: jest.fn(),
            };
            videoBase.preloader = mockPreloader;
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);
            jest.spyOn(videoBase, 'resize').mockImplementation();

            videoBase.dismissPreload();

            expect(mockPreloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(mockPreloader.hidePreload).toHaveBeenCalled();
            expect(videoBase.mediaEl).not.toHaveClass(CLASS_INVISIBLE);
            expect(videoBase.resize).toHaveBeenCalled();
        });

        test('should not call hidePreload when no preloader is present', () => {
            videoBase.preloader = null;
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);
            jest.spyOn(videoBase, 'hidePreload').mockImplementation();
            jest.spyOn(videoBase, 'resize').mockImplementation();

            videoBase.dismissPreload();

            expect(videoBase.hidePreload).not.toBeCalled();
            expect(videoBase.mediaEl).not.toHaveClass(CLASS_INVISIBLE);
            expect(videoBase.resize).not.toHaveBeenCalled();
        });

        test('should reveal the video even when the poster wrapper was already cleaned up', () => {
            videoBase.preloader = {
                wrapperEl: undefined,
                hidePreload: jest.fn(),
                blockFuturePosterPaint: jest.fn(),
            };
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);
            jest.spyOn(videoBase, 'resize').mockImplementation();

            videoBase.dismissPreload();

            expect(videoBase.preloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(videoBase.preloader.hidePreload).not.toHaveBeenCalled();
            expect(videoBase.mediaEl).not.toHaveClass(CLASS_INVISIBLE);
            expect(videoBase.resize).not.toHaveBeenCalled();
        });

        test('should resize with video geometry after hide clears isVisible', () => {
            videoBase.isVideoPlayerV2 = true;
            videoBase.isVideoPosterEarlyPaint = true;
            videoBase.aspect = 1;
            const wrapperEl = document.createElement('div');
            const preloadEl = document.createElement('div');
            videoBase.preloader = {
                wrapperEl,
                preloadEl,
                hidePreload: jest.fn(() => {
                    wrapperEl.classList.add(CLASS_IS_TRANSPARENT);
                }),
                blockFuturePosterPaint: jest.fn(),
                isVisible() {
                    return (
                        !!this.preloadEl &&
                        !!this.wrapperEl &&
                        !this.preloadEl.classList.contains(CLASS_INVISIBLE) &&
                        !this.wrapperEl.classList.contains(CLASS_IS_TRANSPARENT)
                    );
                },
                sizeContainerToViewport: jest.fn(),
            };
            jest.spyOn(videoBase, 'getVideoViewport').mockReturnValue({ width: 600, height: 650 });
            jest.spyOn(videoBase, 'applySharedMediaFrame');

            videoBase.dismissPreload();

            expect(videoBase.preloader.hidePreload).toHaveBeenCalled();
            expect(videoBase.preloader.isVisible()).toBe(false);
            expect(videoBase.preloader.sizeContainerToViewport).not.toHaveBeenCalled();
            expect(videoBase.applySharedMediaFrame).toHaveBeenCalledWith(600, 600);
        });

        test('should not re-hide or re-resize when the poster is already fading out', () => {
            const wrapperEl = document.createElement('div');
            wrapperEl.classList.add(CLASS_IS_TRANSPARENT);
            videoBase.preloader = {
                wrapperEl,
                hidePreload: jest.fn(),
                blockFuturePosterPaint: jest.fn(),
            };
            jest.spyOn(videoBase, 'resize').mockImplementation();

            videoBase.dismissPreload();

            expect(videoBase.preloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(videoBase.preloader.hidePreload).not.toHaveBeenCalled();
            expect(videoBase.resize).not.toHaveBeenCalled();
        });
    });

    describe('seeks from the controls', () => {
        let mockPreloader;

        beforeEach(() => {
            mockPreloader = {
                wrapperEl: document.createElement('div'),
                showLoading: jest.fn(),
                hidePreload: jest.fn(),
                blockFuturePosterPaint: jest.fn(),
            };
            videoBase.preloader = mockPreloader;
            videoBase.loaded = true;
            Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 120 });
            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: 4 });
            jest.spyOn(videoBase, 'resize').mockImplementation();
        });

        test.each`
            name                 | seek
            ${'a scrubber seek'} | ${() => videoBase.handleTimeupdateFromMediaControls(25)}
            ${'a skip'}          | ${() => videoBase.quickSeek(5)}
        `('should swap the poster for a spinner and dismiss it once the frame is ready for $name', ({ seek }) => {
            seek();

            expect(mockPreloader.showLoading).toHaveBeenCalledTimes(1);
            expect(mockPreloader.hidePreload).toHaveBeenCalledTimes(1);
            expect(videoBase.pendingSeekReveal).toBe(false);
        });
    });

    describe('setMediaTime()', () => {
        beforeEach(() => {
            Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 120 });
        });

        test('should not show loading or dismiss preload during initial load at time 0', () => {
            jest.spyOn(videoBase, 'preparePreloadForSeek').mockImplementation();
            jest.spyOn(videoBase, 'completeSeekPreloadDismiss').mockImplementation();
            jest.spyOn(MediaBaseViewer.prototype, 'setMediaTime').mockImplementation();
            videoBase.loaded = false;

            videoBase.setMediaTime(0);

            expect(videoBase.preparePreloadForSeek).not.toHaveBeenCalled();
            expect(videoBase.completeSeekPreloadDismiss).not.toHaveBeenCalled();
            expect(MediaBaseViewer.prototype.setMediaTime).toHaveBeenCalledWith(0);
        });

        test('should show loading spinner when seeking to a non-zero start time during load', () => {
            jest.spyOn(videoBase, 'preparePreloadForSeek').mockImplementation();
            jest.spyOn(videoBase, 'completeSeekPreloadDismiss').mockImplementation();
            jest.spyOn(MediaBaseViewer.prototype, 'setMediaTime').mockImplementation();
            videoBase.loaded = false;

            videoBase.setMediaTime(15);

            expect(videoBase.preparePreloadForSeek).toHaveBeenCalled();
            expect(MediaBaseViewer.prototype.setMediaTime).toHaveBeenCalledWith(15);
            expect(videoBase.completeSeekPreloadDismiss).toHaveBeenCalled();
        });

        test('should show loading spinner on any valid setMediaTime call after initial load', () => {
            jest.spyOn(videoBase, 'preparePreloadForSeek').mockImplementation();
            jest.spyOn(videoBase, 'completeSeekPreloadDismiss').mockImplementation();
            jest.spyOn(MediaBaseViewer.prototype, 'setMediaTime').mockImplementation();
            videoBase.loaded = true;

            videoBase.setMediaTime(0);

            expect(videoBase.preparePreloadForSeek).toHaveBeenCalled();
            expect(MediaBaseViewer.prototype.setMediaTime).toHaveBeenCalledWith(0);
            expect(videoBase.completeSeekPreloadDismiss).toHaveBeenCalled();
        });

        test('should not touch preload when time is outside video duration', () => {
            jest.spyOn(videoBase, 'preparePreloadForSeek').mockImplementation();
            jest.spyOn(MediaBaseViewer.prototype, 'setMediaTime').mockImplementation();
            videoBase.loaded = true;

            videoBase.setMediaTime(200);

            expect(videoBase.preparePreloadForSeek).not.toHaveBeenCalled();
        });
    });

    describe('seekHandler()', () => {
        const setMediaState = ({ readyState, seeking = false }) => {
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: seeking });
            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: readyState });
        };

        beforeEach(() => {
            videoBase.preloader = {
                wrapperEl: document.createElement('div'),
                showLoading: jest.fn(),
                hidePreload: jest.fn(),
                blockFuturePosterPaint: jest.fn(),
            };
            jest.spyOn(videoBase, 'dismissPreload');
            jest.spyOn(videoBase, 'resize').mockImplementation();
            jest.spyOn(MediaBaseViewer.prototype, 'seekHandler').mockImplementation();
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        test('should ignore seeks the user did not request, such as internal player seeks', () => {
            videoBase.loaded = true;
            Object.defineProperty(videoBase.mediaEl, 'currentTime', { configurable: true, value: 12, writable: true });
            setMediaState({ readyState: 4 });

            videoBase.seekHandler();

            expect(videoBase.dismissPreload).not.toHaveBeenCalled();
            expect(videoBase.preloader.hidePreload).not.toHaveBeenCalled();
            expect(MediaBaseViewer.prototype.seekHandler).toHaveBeenCalled();
        });

        test('should dismiss the poster after a user seek once the frame is ready', () => {
            videoBase.pendingSeekReveal = true;
            setMediaState({ readyState: 2 });

            videoBase.seekHandler();

            expect(videoBase.preloader.hidePreload).toHaveBeenCalled();
            expect(videoBase.pendingSeekReveal).toBe(false);
        });

        test('should wait for canplay when seeked fires before the frame is decoded', () => {
            videoBase.pendingSeekReveal = true;
            setMediaState({ readyState: 1 });

            videoBase.seekHandler();
            expect(videoBase.dismissPreload).not.toHaveBeenCalled();

            setMediaState({ readyState: 3 });
            videoBase.mediaEl.dispatchEvent(new Event('canplay'));

            expect(videoBase.preloader.hidePreload).toHaveBeenCalled();
        });

        test('should poll readyState when no event announces the decoded frame', () => {
            jest.useFakeTimers();
            videoBase.pendingSeekReveal = true;
            setMediaState({ readyState: 1 });

            videoBase.seekHandler();
            jest.advanceTimersByTime(250);
            expect(videoBase.dismissPreload).not.toHaveBeenCalled();

            setMediaState({ readyState: 2 });
            jest.advanceTimersByTime(250);

            expect(videoBase.preloader.hidePreload).toHaveBeenCalled();
            expect(videoBase.seekFramePollId).toBeUndefined();
        });

        test('should stop waiting for the frame when destroyed', () => {
            jest.useFakeTimers();
            videoBase.pendingSeekReveal = true;
            setMediaState({ readyState: 1 });
            const { mediaEl } = videoBase;
            jest.spyOn(mediaEl, 'removeEventListener');

            videoBase.seekHandler();
            videoBase.destroy();

            expect(mediaEl.removeEventListener).toHaveBeenCalledWith('canplay', videoBase.handleSeekFrameReady);
            expect(mediaEl.removeEventListener).toHaveBeenCalledWith('loadeddata', videoBase.handleSeekFrameReady);
            expect(mediaEl.removeEventListener).toHaveBeenCalledWith('error', videoBase.stopWaitingForSeekFrame);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('should stop polling for the frame when the media errors', () => {
            jest.useFakeTimers();
            videoBase.pendingSeekReveal = true;
            setMediaState({ readyState: 1 });

            videoBase.seekHandler();
            expect(jest.getTimerCount()).toBe(1);

            videoBase.mediaEl.dispatchEvent(new Event('error'));

            expect(jest.getTimerCount()).toBe(0);
            expect(videoBase.dismissPreload).not.toHaveBeenCalled();
        });
    });

    describe('buffering spinner on seeks after the poster is gone', () => {
        const setMediaState = ({ readyState, seeking = false, paused = true }) => {
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: seeking });
            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: readyState });
            Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: paused });
        };
        const isSpinnerVisible = () => !videoBase.bufferingSpinnerEl.classList.contains(CLASS_HIDDEN);

        beforeEach(() => {
            jest.useFakeTimers();
            videoBase.preloader = undefined;
            jest.spyOn(MediaBaseViewer.prototype, 'seekHandler').mockImplementation(() => videoBase.hideLoadingIcon());
            jest.spyOn(MediaBaseViewer.prototype, 'pauseHandler').mockImplementation();
            jest.spyOn(videoBase, 'showPlayButton');
            jest.spyOn(videoBase, 'hidePlayButton');
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        test('should show the spinner for a slow paused seek and hide it once the frame is decoded', () => {
            setMediaState({ readyState: 1, seeking: true });

            videoBase.seekingHandler();
            jest.advanceTimersByTime(200);
            expect(isSpinnerVisible()).toBe(true);
            expect(videoBase.hidePlayButton).toHaveBeenCalled();

            setMediaState({ readyState: 1 });
            videoBase.seekHandler();
            expect(isSpinnerVisible()).toBe(true);

            setMediaState({ readyState: 2 });
            jest.advanceTimersByTime(250);

            expect(isSpinnerVisible()).toBe(false);
            expect(videoBase.showPlayButton).toHaveBeenCalled();
            expect(jest.getTimerCount()).toBe(0);
        });

        test('should not flash the spinner when a seek lands in buffered media', () => {
            setMediaState({ readyState: 1, seeking: true });

            videoBase.seekingHandler();
            setMediaState({ readyState: 2 });
            videoBase.seekHandler();
            jest.advanceTimersByTime(500);

            expect(isSpinnerVisible()).toBe(false);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('should keep the spinner after seeked while playing until playback can continue', () => {
            setMediaState({ readyState: 2, paused: false });
            videoBase.waitingHandler();

            videoBase.seekHandler();
            expect(isSpinnerVisible()).toBe(true);

            setMediaState({ readyState: 3, paused: false });
            videoBase.mediaEl.dispatchEvent(new Event('canplay'));

            expect(isSpinnerVisible()).toBe(false);
            expect(videoBase.showPlayButton).not.toHaveBeenCalled();
        });

        test('should keep the spinner when paused while a seek is still loading', () => {
            setMediaState({ readyState: 1 });
            videoBase.seekHandler();

            videoBase.pauseHandler();

            expect(isSpinnerVisible()).toBe(true);
        });

        test('should leave seeks before playback to the poster spinner', () => {
            videoBase.preloader = { wrapperEl: document.createElement('div') };
            setMediaState({ readyState: 1, seeking: true });

            videoBase.seekingHandler();
            jest.advanceTimersByTime(200);
            setMediaState({ readyState: 1 });
            videoBase.seekHandler();

            expect(isSpinnerVisible()).toBe(false);
        });
    });

    describe('seeking before playback with a real poster', () => {
        let preloader;

        beforeEach(() => {
            preloader = new VideoPreloader();
            preloader.containerEl = videoBase.mediaContainerEl;
            preloader.wrapperEl = videoBase.mediaContainerEl.appendChild(document.createElement('div'));
            preloader.placeholderEl = preloader.wrapperEl.appendChild(document.createElement('div'));
            videoBase.preloader = preloader;
            videoBase.loaded = true;
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);
            jest.spyOn(videoBase, 'resize').mockImplementation();
            Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 120 });
        });

        test('should keep the poster with a spinner until the seeked frame decodes, then reveal the video', () => {
            jest.spyOn(MediaBaseViewer.prototype, 'setMediaTime').mockImplementation(() => {
                Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });
                Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: 1 });
            });

            videoBase.setMediaTime(30);

            expect(preloader.placeholderEl.querySelector('.bp-media-buffering-spinner')).not.toBeNull();
            expect(preloader.wrapperEl.classList.contains(CLASS_IS_TRANSPARENT)).toBe(false);
            expect(videoBase.mediaEl.classList.contains(CLASS_INVISIBLE)).toBe(true);

            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: false });
            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: 2 });
            videoBase.seekHandler();

            expect(preloader.wrapperEl.classList.contains(CLASS_IS_TRANSPARENT)).toBe(true);
            expect(videoBase.mediaEl.classList.contains(CLASS_INVISIBLE)).toBe(false);
        });

        test('should keep the poster through a playing event mid-seek and reveal the video once the seek finishes', () => {
            jest.useFakeTimers();
            jest.spyOn(MediaBaseViewer.prototype, 'setMediaTime').mockImplementation(() => {
                Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });
            });
            jest.spyOn(MediaBaseViewer.prototype, 'playingHandler').mockImplementation();

            videoBase.setMediaTime(30);
            videoBase.playingHandler();

            expect(preloader.wrapperEl.classList.contains(CLASS_IS_TRANSPARENT)).toBe(false);
            expect(videoBase.pendingSeekReveal).toBe(true);

            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: false });
            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: 3 });
            videoBase.seekHandler();

            expect(preloader.wrapperEl.classList.contains(CLASS_IS_TRANSPARENT)).toBe(true);
            expect(videoBase.pendingSeekReveal).toBe(false);
            expect(videoBase.seekFramePollId).toBeUndefined();
            jest.useRealTimers();
        });
    });

    describe('playingHandler()', () => {
        test('should hide the play button', () => {
            jest.spyOn(videoBase, 'handleRate').mockImplementation();
            jest.spyOn(videoBase, 'hidePlayButton').mockImplementation();

            videoBase.loadUI(); // load media controls UI
            videoBase.playingHandler();

            expect(videoBase.hidePlayButton).toBeCalled();
        });

        test('should call dismissPreload', () => {
            jest.spyOn(videoBase, 'handleRate').mockImplementation();
            jest.spyOn(videoBase, 'hidePlayButton').mockImplementation();
            jest.spyOn(videoBase, 'dismissPreload').mockImplementation();
            videoBase.mediaControls.showPauseIcon = jest.fn();

            videoBase.playingHandler();

            expect(videoBase.dismissPreload).toHaveBeenCalled();
        });

        test('should leave the poster and seek wait alone while a seek is in progress', () => {
            jest.spyOn(videoBase, 'handleRate').mockImplementation();
            jest.spyOn(videoBase, 'dismissPreload').mockImplementation();
            jest.spyOn(videoBase, 'stopWaitingForSeekFrame');
            videoBase.mediaControls.showPauseIcon = jest.fn();
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });

            videoBase.playingHandler();

            expect(videoBase.stopWaitingForSeekFrame).not.toHaveBeenCalled();
            expect(videoBase.dismissPreload).not.toHaveBeenCalled();
        });

        test('should leave the poster to the seek wait when the seek has ended but its frame has not loaded', () => {
            jest.useFakeTimers();
            jest.spyOn(videoBase, 'handleRate').mockImplementation();
            jest.spyOn(videoBase, 'dismissPreload').mockImplementation();
            videoBase.mediaControls.showPauseIcon = jest.fn();
            videoBase.pendingSeekReveal = true;
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: false });
            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: 1 });
            videoBase.waitForSeekFrame();

            videoBase.playingHandler();

            expect(videoBase.dismissPreload).not.toHaveBeenCalled();
            expect(videoBase.seekFramePollId).toBeDefined();

            Object.defineProperty(videoBase.mediaEl, 'readyState', { configurable: true, value: 4 });
            jest.advanceTimersByTime(250);

            expect(videoBase.dismissPreload).toHaveBeenCalled();
            expect(videoBase.seekFramePollId).toBeUndefined();
            jest.useRealTimers();
        });
    });

    describe('pauseHandler()', () => {
        test('should keep the spinner instead of the play button while still seeking', () => {
            jest.spyOn(videoBase, 'showPlayButton');
            jest.spyOn(videoBase, 'hideBufferingSpinner');
            videoBase.loadUI(); // load media controls UI
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });

            videoBase.pauseHandler();

            expect(videoBase.showPlayButton).not.toHaveBeenCalled();
            expect(videoBase.hideBufferingSpinner).not.toHaveBeenCalled();
        });

        test('should show the play button', () => {
            jest.spyOn(videoBase, 'showPlayButton');
            videoBase.loadUI(); // load media controls UI

            videoBase.pauseHandler();

            expect(videoBase.showPlayButton).toBeCalled();
        });

        test('should hide the loading icon', () => {
            jest.spyOn(videoBase, 'hideLoadingIcon');
            videoBase.loadUI(); // load media controls UI

            videoBase.pauseHandler();

            expect(videoBase.hideLoadingIcon).toBeCalled();
        });
    });

    describe('J/L shuttle', () => {
        beforeEach(() => {
            jest.useFakeTimers();
            videoBase.isAdvancedVideoPlayer = true;
            videoBase.mediaControls = null;
            videoBase.mediaEl.playbackRate = 1;
            Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 100 });
            videoBase.mediaEl.currentTime = 50;
            jest.spyOn(videoBase, 'play').mockImplementation(() => {
                Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: false });
                videoBase.handleRate();
                return Promise.resolve();
            });
            jest.spyOn(videoBase, 'pause').mockImplementation(() => {
                Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: true });
            });
            jest.spyOn(videoBase.cache, 'get').mockReturnValue('1.0');
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        test('should ramp forward through 2x, 4x, and 8x on repeated L presses', () => {
            const rates = [1, 2, 3, 4, 5].map(() => {
                videoBase.handleKeydownReact('l');
                return videoBase.mediaEl.playbackRate;
            });

            expect(rates).toEqual([2, 4, 8, 8, 8]);
            expect(videoBase.shuttleDirection).toBe('forward');
            expect(videoBase.play).toHaveBeenCalledTimes(1);
        });

        test('should ramp reverse through 2x, 4x, and 8x on repeated J presses', () => {
            const rates = [1, 2, 3, 4, 5].map(() => {
                videoBase.handleKeydownReact('j');
                return videoBase.shuttleRate;
            });

            expect(rates).toEqual([2, 4, 8, 8, 8]);
            expect(videoBase.shuttleDirection).toBe('reverse');
        });

        test('should restart at 2x when switching direction', () => {
            videoBase.handleKeydownReact('l');
            videoBase.handleKeydownReact('l');
            videoBase.handleKeydownReact('j');

            expect(videoBase.shuttleDirection).toBe('reverse');
            expect(videoBase.shuttleRate).toBe(2);
            expect(videoBase.mediaEl.playbackRate).toBe(1);
        });

        test('should seek backward at the scan rate in reverse', () => {
            videoBase.handleKeydownReact('j');
            videoBase.handleKeydownReact('j');

            jest.advanceTimersByTime(1000);

            expect(videoBase.mediaEl.currentTime).toBeCloseTo(46);
        });

        test('should keep seeking backward while J repeats faster than the tick', () => {
            videoBase.handleKeydownReact('j');
            [1, 2, 3, 4, 5].forEach(() => {
                jest.advanceTimersByTime(50);
                videoBase.handleKeydownReact('j');
            });

            jest.advanceTimersByTime(50);

            expect(videoBase.shuttleRate).toBe(8);
            expect(videoBase.mediaEl.currentTime).toBeLessThan(50);
        });

        test('should not end a reverse scan when an earlier forward play is rejected', async () => {
            let rejectPlay;
            videoBase.play.mockImplementation(() => {
                Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: false });
                return new Promise((resolve, reject) => {
                    rejectPlay = reject;
                });
            });
            Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: true });
            videoBase.handleKeydownReact('l');
            videoBase.handleKeydownReact('j');

            rejectPlay(new Error('aborted'));
            await Promise.resolve();

            expect(videoBase.shuttleDirection).toBe('reverse');
            expect(videoBase.reverseShuttleTimer).not.toBe(0);
        });

        test('should end forward scanning when its play is rejected', async () => {
            videoBase.play.mockImplementation(() => Promise.reject(new Error('blocked')));
            Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: true });
            videoBase.handleKeydownReact('l');

            await Promise.resolve();

            expect(videoBase.shuttleDirection).toBe(null);
        });

        test('should wait for a pending seek before seeking again', () => {
            jest.spyOn(videoBase, 'quickSeek');
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });
            videoBase.handleKeydownReact('j');

            jest.advanceTimersByTime(500);

            expect(videoBase.quickSeek).not.toHaveBeenCalled();
        });

        test('should stop reverse scanning at the start', () => {
            videoBase.mediaEl.currentTime = 0;
            videoBase.handleKeydownReact('j');

            jest.advanceTimersByTime(100);

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.reverseShuttleTimer).toBe(0);
        });

        test('should stop reverse scanning at the start of an open comment range', () => {
            videoBase.commentRangeReadOnly = { endMs: 60000, startMs: 48000 };
            videoBase.handleKeydownReact('j');

            jest.advanceTimersByTime(2000);

            expect(videoBase.mediaEl.currentTime).toBe(48);
            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.reverseShuttleTimer).toBe(0);
        });

        test('should keep the play button hidden while scanning in reverse', () => {
            videoBase.handleKeydownReact('j');
            const playButtonEl = videoBase.playButtonEl || videoBase.playContainerEl;

            videoBase.showPlayButton();

            expect(playButtonEl?.classList.contains(CLASS_HIDDEN) ?? true).toBe(true);
        });

        test('should stop scanning and pause on K', () => {
            videoBase.handleKeydownReact('l');

            expect(videoBase.handleKeydownReact('k')).toBe(true);
            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.mediaEl.playbackRate).toBe(1);
            expect(videoBase.pause).toHaveBeenCalledWith(undefined, true);
        });

        test('should pause rather than play on K when not scanning', () => {
            Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: true });

            expect(videoBase.handleKeydownReact('k')).toBe(true);
            expect(videoBase.play).not.toHaveBeenCalled();
            expect(videoBase.pause).toHaveBeenCalledWith(undefined, true);
        });

        test('should end forward scanning when the video pauses', () => {
            videoBase.handleKeydownReact('l');

            videoBase.pauseHandler();

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.mediaEl.playbackRate).toBe(1);
        });

        test('should end scanning on a play request', () => {
            jest.spyOn(videoBase, 'togglePlay').mockImplementation();
            videoBase.handleKeydownReact('j');

            videoBase.handlePlayRequest();

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.reverseShuttleTimer).toBe(0);
            expect(videoBase.togglePlay).toHaveBeenCalled();
        });

        test('should end scanning when the time is changed from the controls', () => {
            videoBase.handleKeydownReact('j');

            videoBase.handleTimeupdateFromMediaControls(10);

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.mediaEl.currentTime).toBe(10);
        });

        test('should keep J and L as 10 second skips without Advanced Player', () => {
            videoBase.isAdvancedVideoPlayer = false;

            videoBase.handleKeydownReact('l');

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.mediaEl.currentTime).toBe(60);
        });

        test.each(['0', 'home'])('should end scanning on %s and seek to the start', key => {
            videoBase.handleKeydownReact('l');

            expect(videoBase.handleKeydownReact(key)).toBe(true);

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.mediaEl.currentTime).toBe(0);
        });

        test('should end scanning on End and seek to the end', () => {
            videoBase.handleKeydownReact('j');

            expect(videoBase.handleKeydownReact('end')).toBe(true);

            expect(videoBase.shuttleDirection).toBe(null);
            expect(videoBase.reverseShuttleTimer).toBe(0);
            expect(videoBase.mediaEl.currentTime).toBe(100);
        });

        test('should stop the reverse interval on destroy', () => {
            videoBase.handleKeydownReact('j');

            videoBase.destroy();

            expect(videoBase.reverseShuttleTimer).toBe(0);
            videoBase = null;
        });
    });

    describe('waitingHandler()', () => {
        test('should show the buffering spinner and hide the play button', () => {
            jest.spyOn(videoBase, 'showBufferingSpinner').mockImplementation();
            jest.spyOn(videoBase, 'hidePlayButton');

            videoBase.waitingHandler();

            expect(videoBase.showBufferingSpinner).toHaveBeenCalled();
            expect(videoBase.hidePlayButton).toHaveBeenCalled();
        });

        test('should not throw if containerEl is missing', () => {
            videoBase.containerEl = null;
            expect(() => videoBase.waitingHandler()).not.toThrow();
        });

        test('should leave the spinner to the seek delay while seeking', () => {
            jest.spyOn(videoBase, 'showBufferingSpinner').mockImplementation();
            Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });

            videoBase.waitingHandler();

            expect(videoBase.showBufferingSpinner).not.toHaveBeenCalled();
        });
    });

    describe('showBufferingSpinner()', () => {
        test('should remove bp-is-hidden from the spinner element', () => {
            videoBase.bufferingSpinnerEl = document.createElement('div');
            videoBase.bufferingSpinnerEl.classList.add('bp-is-hidden');

            videoBase.showBufferingSpinner();

            expect(videoBase.bufferingSpinnerEl).not.toHaveClass('bp-is-hidden');
        });

        test('should not throw if bufferingSpinnerEl is null', () => {
            videoBase.bufferingSpinnerEl = null;
            expect(() => videoBase.showBufferingSpinner()).not.toThrow();
        });
    });

    describe('showLoadingIcon() / hideLoadingIcon()', () => {
        const setPlaying = isPlaying => {
            Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: !isPlaying });
            Object.defineProperty(videoBase.mediaEl, 'ended', { configurable: true, value: false });
        };

        beforeEach(() => {
            videoBase.mediaEl = document.createElement('video');
            videoBase.bufferingSpinnerEl = document.createElement('div');
            videoBase.bufferingSpinnerEl.classList.add('bp-is-hidden');
            jest.spyOn(videoBase, 'hidePlayButton').mockImplementation();
        });

        describe('with Blueprint media controls', () => {
            beforeEach(() => {
                jest.spyOn(videoBase, 'isBlueprintMediaControlsEnabled').mockReturnValue(true);
            });

            test('should show the buffering indicator instead of the page crawler while playing', () => {
                setPlaying(true);

                videoBase.showLoadingIcon();

                expect(videoBase.bufferingSpinnerEl).not.toHaveClass('bp-is-hidden');
                expect(videoBase.containerEl).not.toHaveClass('bp-is-buffering');
                expect(videoBase.hidePlayButton).toHaveBeenCalled();
            });

            test('should not show the buffering indicator while paused', () => {
                setPlaying(false);

                videoBase.showLoadingIcon();

                expect(videoBase.bufferingSpinnerEl).toHaveClass('bp-is-hidden');
            });

            test('should hide the buffering indicator', () => {
                setPlaying(true);
                videoBase.showLoadingIcon();

                videoBase.hideLoadingIcon();

                expect(videoBase.bufferingSpinnerEl).toHaveClass('bp-is-hidden');
            });

            test('should keep the buffering indicator through a playing event mid-seek', () => {
                videoBase.loadUI(); // load media controls UI
                videoBase.mediaControls.showPauseIcon = jest.fn();
                jest.spyOn(videoBase, 'handleRate').mockImplementation();
                jest.spyOn(videoBase, 'handleVolume').mockImplementation();
                setPlaying(true);
                videoBase.showLoadingIcon();
                Object.defineProperty(videoBase.mediaEl, 'seeking', { configurable: true, value: true });

                videoBase.playingHandler();

                expect(videoBase.bufferingSpinnerEl).not.toHaveClass('bp-is-hidden');
            });
        });

        test('should show the page crawler when Blueprint media controls are off', () => {
            jest.spyOn(videoBase, 'isBlueprintMediaControlsEnabled').mockReturnValue(false);
            setPlaying(true);

            videoBase.showLoadingIcon();

            expect(videoBase.containerEl).toHaveClass('bp-is-buffering');
            expect(videoBase.bufferingSpinnerEl).toHaveClass('bp-is-hidden');
        });
    });

    describe('hideBufferingSpinner()', () => {
        test('should add bp-is-hidden to the spinner element', () => {
            videoBase.bufferingSpinnerEl = document.createElement('div');

            videoBase.hideBufferingSpinner();

            expect(videoBase.bufferingSpinnerEl).toHaveClass('bp-is-hidden');
        });

        test('should not throw if bufferingSpinnerEl is null', () => {
            videoBase.bufferingSpinnerEl = null;
            expect(() => videoBase.hideBufferingSpinner()).not.toThrow();
        });
    });

    describe('addEventListenersForMediaControls()', () => {
        test('should add a handler for toggling fullscreen', () => {
            videoBase.addEventListenersForMediaControls();
            expect(videoBase.mediaControls.on).toBeCalledWith('togglefullscreen', expect.any(Function));
        });
    });

    describe('addEventListenersForMediaElement()', () => {
        test('should add a handler for toggling fullscreen', () => {
            jest.spyOn(videoBase.mediaEl, 'addEventListener');
            jest.spyOn(videoBase.playButtonEl, 'addEventListener');

            videoBase.hasTouch = true;
            videoBase.addEventListenersForMediaElement();

            expect(videoBase.mousemoveHandler).toBeInstanceOf(Function);
            expect(videoBase.mediaEl.addEventListener).toBeCalledWith('mousemove', videoBase.mousemoveHandler);
            expect(videoBase.mediaEl.addEventListener).toBeCalledWith('click', videoBase.pointerHandler);
            expect(videoBase.mediaEl.addEventListener).toBeCalledWith('touchstart', videoBase.pointerHandler);
            expect(videoBase.mediaEl.addEventListener).toBeCalledWith('seeking', videoBase.seekingHandler);
            expect(videoBase.mediaEl.addEventListener).toBeCalledWith('waiting', videoBase.waitingHandler);
            expect(videoBase.playButtonEl.addEventListener).toBeCalledWith('click', videoBase.handlePlayRequest);
        });
    });

    describe('resize()', () => {
        beforeEach(() => {
            jest.spyOn(videoBase, 'scaleAnnotations').mockImplementation();
            jest.spyOn(videoBase, 'handleNarrowVideoUI').mockImplementation();
            jest.spyOn(videoBase, 'setVideoDimensions').mockImplementation();
            videoBase.mediaEl = document.createElement('video');
            videoBase.mediaEl.style.width = '100px';
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        test('should call proper functions if not using react controls', () => {
            jest.spyOn(videoBase, 'useReactControls').mockReturnValue(false);
            videoBase.resize();
            expect(videoBase.setVideoDimensions).toHaveBeenCalled();
            expect(videoBase.mediaControls.resizeTimeScrubber).toHaveBeenCalled();
            expect(videoBase.setVideoDimensions).toHaveBeenCalled();
            expect(videoBase.scaleAnnotations).not.toHaveBeenCalled();
            expect(videoBase.handleNarrowVideoUI).toHaveBeenCalled();
            expect(videoBase.mediaEl.style.width).toBe('');
        });

        test('should call proper functions if using react controls', () => {
            jest.spyOn(videoBase, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            videoBase.annotator = {};
            videoBase.resize();
            expect(videoBase.mediaControls.resizeTimeScrubber).toHaveBeenCalled();
            expect(videoBase.scaleAnnotations).toHaveBeenCalled();
            expect(videoBase.handleNarrowVideoUI).toHaveBeenCalled();
            expect(videoBase.mediaEl.style.width).toBe('');
            expect(videoBase.setVideoDimensions).toHaveBeenCalled();
        });
        test('should not scale annotations if annotator does not exist', () => {
            videoBase.annotator = null;
            videoBase.resize();
            expect(videoBase.scaleAnnotations).not.toHaveBeenCalled();
        });

        test('should not resize the time scrubber if mediaControls is not present', () => {
            videoBase.mediaControls = null;
            videoBase.resize();
        });
    });

    describe('handleNarrowVideoUI()', () => {
        let mockBuildPlayButtonWithSeekButtons;
        let mockRemovePlayButtonWithSeekButtons;
        let videoBaseViewer;
        let mockRenderUI;
        beforeEach(() => {
            videoBaseViewer = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            jest.spyOn(videoBaseViewer, 'getViewerOption').mockImplementation(option => option === 'useReactControls');
            mockRenderUI = jest.spyOn(videoBaseViewer, 'renderUI').mockImplementation();
            mockBuildPlayButtonWithSeekButtons = jest
                .spyOn(videoBaseViewer, 'buildPlayButtonWithSeekButtons')
                .mockImplementation();
            mockRemovePlayButtonWithSeekButtons = jest
                .spyOn(videoBaseViewer, 'removePlayButtonWithSeekButtons')
                .mockImplementation();
            jest.spyOn(videoBaseViewer, 'renderUI').mockImplementation();
            videoBaseViewer.containerEl = containerEl;
            videoBaseViewer.mediaEl = document.createElement('video');
            videoBaseViewer.isNarrowVideo = false;
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        test('should not call any functions if useReactControls is false', () => {
            videoBaseViewer.getViewerOption = jest.fn().mockReturnValue(false);
            videoBaseViewer.useReactControls = jest.fn().mockReturnValue(false);
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockBuildPlayButtonWithSeekButtons).not.toHaveBeenCalled();
            expect(mockRemovePlayButtonWithSeekButtons).not.toHaveBeenCalled();
            expect(videoBaseViewer.renderUI).not.toHaveBeenCalled();
            expect(mockRenderUI).not.toHaveBeenCalled();
        });

        test('should add play button controls if video width is less than 580px', () => {
            videoBaseViewer.mediaEl.style.width = '579px';
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockBuildPlayButtonWithSeekButtons).toHaveBeenCalled();
            expect(mockRenderUI).toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(true);
        });

        test('should hide the preload play overlay when building the narrow cluster', () => {
            videoBaseViewer.preloader = { hidePlayOverlay: jest.fn(), showPlayOverlay: jest.fn() };
            videoBaseViewer.mediaEl.style.width = '579px';
            videoBaseViewer.handleNarrowVideoUI();
            expect(videoBaseViewer.preloader.hidePlayOverlay).toHaveBeenCalled();
            expect(videoBaseViewer.preloader.showPlayOverlay).not.toHaveBeenCalled();
        });

        test('should not add play button controls if video width is less than 580px and playContainerEl is present', () => {
            videoBaseViewer.mediaEl.style.width = '579px';
            videoBaseViewer.playContainerEl = document.createElement('div');
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockBuildPlayButtonWithSeekButtons).not.toHaveBeenCalled();
            expect(mockRenderUI).not.toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(false);
        });

        test('should remove play button with seek buttons if video width is greater than 580px and playContainerEl is present', () => {
            videoBaseViewer.mediaEl.style.width = '580px';
            videoBaseViewer.playContainerEl = document.createElement('div');
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockRemovePlayButtonWithSeekButtons).toHaveBeenCalled();
            expect(mockRenderUI).toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(false);
        });

        test('should restore the preload play overlay when removing the narrow cluster', () => {
            videoBaseViewer.preloader = { hidePlayOverlay: jest.fn(), showPlayOverlay: jest.fn() };
            videoBaseViewer.mediaEl.style.width = '580px';
            videoBaseViewer.playContainerEl = document.createElement('div');
            videoBaseViewer.handleNarrowVideoUI();
            expect(videoBaseViewer.preloader.showPlayOverlay).toHaveBeenCalled();
            expect(videoBaseViewer.preloader.hidePlayOverlay).not.toHaveBeenCalled();
        });

        test('should not call removePLayButtonWithSeekButtons if playContainerEl is not present', () => {
            videoBaseViewer.mediaEl.style.width = '580px';
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockRemovePlayButtonWithSeekButtons).not.toHaveBeenCalled();
            expect(mockRenderUI).not.toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(false);
        });

        test('should handle width not a number', () => {
            jest.spyOn(window, 'parseInt').mockReturnValue(NaN);
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockBuildPlayButtonWithSeekButtons).not.toHaveBeenCalled();
            expect(mockRemovePlayButtonWithSeekButtons).not.toHaveBeenCalled();
            expect(mockRenderUI).not.toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(false);
        });

        test('should use wrapperEl.clientWidth when videoPlayerV2 is enabled', () => {
            videoBaseViewer.isVideoPlayerV2 = true;
            videoBaseViewer.wrapperEl = document.createElement('div');
            Object.defineProperty(videoBaseViewer.wrapperEl, 'clientWidth', { value: 579 });
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockBuildPlayButtonWithSeekButtons).toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(true);
        });

        test('should use wrapperEl.clientWidth >= threshold when videoPlayerV2 is enabled', () => {
            videoBaseViewer.isVideoPlayerV2 = true;
            videoBaseViewer.wrapperEl = document.createElement('div');
            Object.defineProperty(videoBaseViewer.wrapperEl, 'clientWidth', { value: 580 });
            videoBaseViewer.playContainerEl = document.createElement('div');
            videoBaseViewer.handleNarrowVideoUI();
            expect(mockRemovePlayButtonWithSeekButtons).toHaveBeenCalled();
            expect(videoBaseViewer.isNarrowVideo).toBe(false);
        });
    });

    describe('setVideoDimensions()', () => {
        const clientHeight = {
            get() {
                return parseInt(this.style.height, 10);
            },
        };
        const clientWidth = {
            get() {
                return parseInt(this.style.width, 10);
            },
        };

        beforeEach(() => {
            videoBase.videoWidth = 500;
            videoBase.videoHeight = 500;
            videoBase.wrapperEl.style.width = '600px';
            videoBase.wrapperEl.style.height = '650px';
            Object.defineProperty(videoBase.wrapperEl, 'clientHeight', clientHeight);
            Object.defineProperty(videoBase.wrapperEl, 'clientWidth', clientWidth);
        });

        afterEach(() => {
            jest.clearAllMocks();
        });

        test('should fit video to at least 420px wide for calculation', () => {
            videoBase.aspect = 0.5;
            videoBase.videoWidth = 0;
            videoBase.setVideoDimensions();
            expect(videoBase.mediaEl.style.width).toBe('325px');
        });

        describe('Video width adjusts to account for the control bar height', () => {
            test('Video width is affected by the control bar height if using react controls', () => {
                jest.spyOn(videoBase, 'useReactControls').mockReturnValue(true);
                videoBase.videoWidth = 800;
                videoBase.videoHeight = 480;
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('600px');
            });

            test('Video width is unaffectd by the control bar height if not using react controls', () => {
                jest.spyOn(videoBase, 'useReactControls').mockReturnValue(false);
                videoBase.videoWidth = 600;
                videoBase.videoHeight = 400;
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('600px');
            });
        });

        describe('Video fits in the viewport of preview', () => {
            test('should set mediaEl width to video width if aspect ratio is >= 1', () => {
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('500px');
            });

            test('should set mediaEl width to adjusted video height if aspect ratio is < 1', () => {
                videoBase.aspect = 0.5;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('250px');
            });

            test('should not set mediaEl width to video width if fullscreen is active', () => {
                videoBase.aspect = 1;
                videoBase.containerEl.classList.add('bp-is-fullscreen');
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('600px');
            });
        });

        describe('Video overflows the viewport of preview', () => {
            test('should set mediaEl width to viewport width if video is stretched horizontally', () => {
                videoBase.videoWidth = 800;
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('600px');
            });

            test('should set mediaEl width to adjusted viewport height if video is stretched vertically', () => {
                videoBase.videoHeight = 800;
                videoBase.aspect = 0.5;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaEl.style.width).toBe('325px');
            });
        });

        describe('mediaContainerEl width sync', () => {
            test('should set mediaContainerEl width to match mediaEl width when V2 is disabled', () => {
                jest.spyOn(videoBase, 'featureEnabled').mockReturnValue(false);
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaContainerEl.style.width).toBe(videoBase.mediaEl.style.width);
            });

            test('should size mediaContainerEl as the shared frame when early paint is enabled', () => {
                videoBase.isVideoPlayerV2 = true;
                videoBase.isVideoPosterEarlyPaint = true;
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                // Contain-fit into wrapper viewport 600x650 → 600x600
                expect(videoBase.mediaContainerEl.style.width).toBe('600px');
                expect(videoBase.mediaContainerEl.style.height).toBe('600px');
                expect(videoBase.mediaEl.style.width).toBe('600px');
                expect(videoBase.mediaEl.style.height).toBe('600px');
            });

            test('should clear mediaContainerEl width for legacy V2 without early paint', () => {
                videoBase.isVideoPlayerV2 = true;
                videoBase.isVideoPosterEarlyPaint = false;
                videoBase.aspect = 1;
                videoBase.setVideoDimensions();
                expect(videoBase.mediaContainerEl.style.width).toBe('');
            });

            test('should preserve shared poster geometry after metadata when early paint is enabled', () => {
                videoBase.isVideoPlayerV2 = true;
                videoBase.isVideoPosterEarlyPaint = true;
                videoBase.aspect = 1;
                videoBase.preloader = {
                    isVisible: jest.fn().mockReturnValue(true),
                    sizeContainerToViewport: jest.fn(() => {
                        videoBase.mediaContainerEl.style.width = '480px';
                        videoBase.mediaContainerEl.style.height = '480px';
                    }),
                };

                videoBase.setVideoDimensions();

                expect(videoBase.preloader.sizeContainerToViewport).toHaveBeenCalled();
                expect(videoBase.mediaContainerEl.style.width).toBe('480px');
                expect(videoBase.mediaContainerEl.style.height).toBe('480px');
                expect(videoBase.mediaEl.style.width).toBe('480px');
                expect(videoBase.mediaEl.style.height).toBe('480px');
            });

            test('should contain-fit video to the stage when the early-paint poster is not visible', () => {
                videoBase.isVideoPlayerV2 = true;
                videoBase.isVideoPosterEarlyPaint = true;
                videoBase.aspect = 1;
                videoBase.preloader = {
                    isVisible: jest.fn().mockReturnValue(false),
                };

                videoBase.setVideoDimensions();

                expect(videoBase.mediaEl.style.width).toBe('600px');
                expect(videoBase.mediaEl.style.height).toBe('600px');
                expect(videoBase.mediaContainerEl.style.width).toBe('600px');
                expect(videoBase.mediaContainerEl.style.height).toBe('600px');
            });

            test('should keep poster geometry when metadata arrives while Instant Preview is showing', () => {
                // Simulates loadedmetadata → resize while poster is still up: must not
                // replace the poster frame with video-aspect sizing yet.
                videoBase.isVideoPlayerV2 = true;
                videoBase.isVideoPosterEarlyPaint = true;
                videoBase.videoWidth = 1920;
                videoBase.videoHeight = 1080;
                videoBase.aspect = 16 / 9;
                videoBase.preloader = {
                    isVisible: jest.fn().mockReturnValue(true),
                    sizeContainerToViewport: jest.fn(() => {
                        videoBase.mediaContainerEl.style.width = '800px';
                        videoBase.mediaContainerEl.style.height = '450px';
                    }),
                };
                jest.spyOn(videoBase, 'applySharedMediaFrame');

                videoBase.setVideoDimensions();

                expect(videoBase.preloader.sizeContainerToViewport).toHaveBeenCalled();
                expect(videoBase.applySharedMediaFrame).not.toHaveBeenCalled();
                expect(videoBase.mediaContainerEl.style.width).toBe('800px');
                expect(videoBase.mediaContainerEl.style.height).toBe('450px');
            });
        });
    });

    describe('getVideoViewport()', () => {
        test('should use the wrapper size when the V2 stage is unavailable', () => {
            Object.defineProperty(videoBase.wrapperEl, 'clientWidth', { value: 800 });
            Object.defineProperty(videoBase.wrapperEl, 'clientHeight', { value: 600 });
            videoBase.useReactControls.mockReturnValue(true);

            expect(videoBase.getVideoViewport()).toEqual({
                height: 600,
                width: 800,
            });
        });

        test('should use the V2 stage content box without reserving overlay controls', () => {
            videoBase.mediaStageEl = document.createElement('div');
            videoBase.mediaStageEl.style.padding = '48px';
            Object.defineProperty(videoBase.mediaStageEl, 'clientWidth', { value: 707 });
            Object.defineProperty(videoBase.mediaStageEl, 'clientHeight', { value: 733 });
            videoBase.useReactControls.mockReturnValue(true);

            // V2 controls are position:absolute and do not shrink the stage
            expect(videoBase.getVideoViewport()).toEqual({
                height: 637,
                width: 611,
            });
        });

        test('should keep the same stage content box after controls mount', () => {
            videoBase.mediaStageEl = document.createElement('div');
            videoBase.mediaStageEl.style.padding = '48px';
            Object.defineProperty(videoBase.mediaStageEl, 'clientWidth', { value: 707 });
            Object.defineProperty(videoBase.mediaStageEl, 'clientHeight', { value: 733 });
            videoBase.controls = { containerEl: document.createElement('div') };
            videoBase.useReactControls.mockReturnValue(true);

            expect(videoBase.getVideoViewport()).toEqual({
                height: 637,
                width: 611,
            });
        });
    });

    describe('allowNavigationArrows', () => {
        test('should return true if media controls are undefined or media controls do not have settings visible', () => {
            videoBase.mediaControls = undefined;
            expect(videoBase.allowNavigationArrows()).toBe(true);

            videoBase.mediaControls = {
                isSettingsVisible: jest.fn().mockReturnValue(false),
                removeAllListeners: jest.fn(),
                destroy: jest.fn(),
            };
            expect(videoBase.allowNavigationArrows()).toBe(true);

            videoBase.mediaControls.isSettingsVisible = jest.fn().mockReturnValue(true);
            expect(videoBase.allowNavigationArrows()).toBe(false);
        });
    });

    describe('lowerLights', () => {
        test('should add dark class to container', () => {
            videoBase.lowerLights();
            expect(videoBase.rootEl).toHaveClass('bp-dark');
        });
    });

    describe('handleAutoplayFail()', () => {
        test('should mute and play again', () => {
            jest.spyOn(videoBase, 'setVolume').mockImplementation();
            jest.spyOn(videoBase, 'play').mockResolvedValue('');

            videoBase.handleAutoplayFail();

            expect(videoBase.setVolume).toBeCalledWith(0);
            expect(videoBase.play).toBeCalled();
        });
    });

    describe('buildPlayButtonWithSeekButtons()', () => {
        let videoBaseViewer;
        beforeEach(() => {
            videoBaseViewer = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBaseViewer.mediaContainerEl = document.createElement('div');
            jest.spyOn(videoBaseViewer, 'togglePlay').mockImplementation();
            jest.spyOn(videoBaseViewer, 'movePlayback').mockImplementation();
        });

        test('should build the play button with seek buttons', () => {
            videoBaseViewer.buildPlayButtonWithSeekButtons();
            expect(videoBaseViewer.playButtonEl).toBeDefined();
            expect(videoBaseViewer.seekForwardButtonEl).toBeDefined();
            expect(videoBaseViewer.seekBackwardButtonEl).toBeDefined();
            expect(videoBaseViewer.playContainerEl).toBeDefined();
            expect(videoBaseViewer.playContainerEl.classList).toContain('bp-media-overlay-play-container');
            expect(videoBaseViewer.playButtonEl.classList).toContain('bp-media-overlay-play-button');
            expect(videoBaseViewer.seekForwardButtonEl.classList).toContain('bp-media-overlay-seek-button');
            expect(videoBaseViewer.seekBackwardButtonEl.classList).toContain('bp-media-overlay-seek-button');
            videoBaseViewer.playButtonEl.click();
            expect(videoBaseViewer.togglePlay).toHaveBeenCalled();
            videoBaseViewer.seekForwardButtonEl.click();
            expect(videoBaseViewer.movePlayback).toHaveBeenCalledWith(true, 5);
            videoBaseViewer.seekBackwardButtonEl.click();
            expect(videoBaseViewer.movePlayback).toHaveBeenCalledWith(false, 5);
        });

        describe('with Blueprint media controls', () => {
            beforeEach(() => {
                jest.spyOn(videoBaseViewer, 'isBlueprintMediaControlsEnabled').mockReturnValue(true);
                document.body.appendChild(videoBaseViewer.mediaContainerEl);
            });

            afterEach(() => {
                act(() => {
                    videoBaseViewer.removePlayButtonWithSeekButtons();
                });
                videoBaseViewer.mediaContainerEl.remove();
            });

            const build = () =>
                act(() => {
                    videoBaseViewer.buildPlayButtonWithSeekButtons();
                });

            test('should render Blueprint play and skip buttons in a hidden container', () => {
                build();

                const { playContainerEl } = videoBaseViewer;
                expect(playContainerEl.classList).toContain('bp-VideoPlaySeekOverlay');
                expect(playContainerEl.classList).toContain('bp-is-hidden');
                expect(playContainerEl.classList).not.toContain('bp-media-overlay-play-container');
                expect(videoBaseViewer.playButtonEl).toBeUndefined();

                const buttons = within(playContainerEl).getAllByRole('button', { hidden: true });
                expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
                    'Skip backward',
                    'Play',
                    'Skip forward',
                ]);
            });

            test('should play and skip from the Blueprint buttons', async () => {
                const user = userEvent.setup();
                build();
                const { playContainerEl } = videoBaseViewer;
                playContainerEl.classList.remove('bp-is-hidden');

                await user.click(within(playContainerEl).getByRole('button', { name: 'Play' }));
                expect(videoBaseViewer.togglePlay).toHaveBeenCalled();

                await user.click(within(playContainerEl).getByRole('button', { name: 'Skip forward' }));
                expect(videoBaseViewer.movePlayback).toHaveBeenCalledWith(true, 5);

                await user.click(within(playContainerEl).getByRole('button', { name: 'Skip backward' }));
                expect(videoBaseViewer.movePlayback).toHaveBeenCalledWith(false, 5);
            });

            test('should move focus to the media container when the focused play button starts playback', async () => {
                const user = userEvent.setup();
                build();
                const { mediaContainerEl, playContainerEl } = videoBaseViewer;
                mediaContainerEl.setAttribute('tabindex', '-1');
                playContainerEl.classList.remove('bp-is-hidden');

                await user.click(within(playContainerEl).getByRole('button', { name: 'Play' }));

                expect(document.activeElement).toBe(mediaContainerEl);
            });

            test('should unmount the Blueprint buttons on remove', () => {
                build();
                const { playContainerEl } = videoBaseViewer;

                act(() => {
                    videoBaseViewer.removePlayButtonWithSeekButtons();
                });

                expect(videoBaseViewer.playContainerEl).toBeNull();
                expect(videoBaseViewer.playSeekOverlayRoot).toBeUndefined();
                expect(playContainerEl.childElementCount).toBe(0);
            });
        });
    });

    describe('removePlayButtonWithSeekButtons()', () => {
        let videoBaseViewer;
        let mockRemoveListenerFromPlayButton;
        let mockRemoveListenerFromSeekForwardButton;
        let mockRemoveListenerFromSeekBackwardButton;

        beforeEach(() => {
            videoBaseViewer = new VideoBaseViewer({
                file: {
                    id: 1,
                },
                container: containerEl,
            });
            videoBaseViewer.mediaContainerEl = document.createElement('div');
            videoBaseViewer.buildPlayButtonWithSeekButtons();
            jest.spyOn(videoBaseViewer, 'togglePlay').mockImplementation();
            jest.spyOn(videoBaseViewer, 'movePlayback').mockImplementation();
            mockRemoveListenerFromPlayButton = jest
                .spyOn(videoBaseViewer.playButtonEl, 'removeEventListener')
                .mockImplementation();
            mockRemoveListenerFromSeekForwardButton = jest
                .spyOn(videoBaseViewer.seekForwardButtonEl, 'removeEventListener')
                .mockImplementation();
            mockRemoveListenerFromSeekBackwardButton = jest
                .spyOn(videoBaseViewer.seekBackwardButtonEl, 'removeEventListener')
                .mockImplementation();
        });
        test('should remove the play button with seek buttons', () => {
            videoBaseViewer.removePlayButtonWithSeekButtons();
            expect(videoBaseViewer.playContainerEl).toBeNull();
            expect(videoBaseViewer.playButtonEl).toBeNull();
            expect(videoBaseViewer.seekForwardButtonEl).toBeNull();
            expect(videoBaseViewer.seekBackwardButtonEl).toBeNull();
            expect(mockRemoveListenerFromSeekBackwardButton).toHaveBeenCalledWith('click', expect.any(Function));
            expect(mockRemoveListenerFromSeekForwardButton).toHaveBeenCalledWith('click', expect.any(Function));
            expect(mockRemoveListenerFromPlayButton).toHaveBeenCalledWith('click', videoBaseViewer.handlePlayRequest);
        });
    });

    describe('handleControlsHide()', () => {
        test('should remove a class name to the media container element', () => {
            videoBase.handleControlsShow(); // Show the controls to set up the test
            videoBase.handleControlsHide();

            expect(videoBase.mediaContainerEl.classList).not.toContain('bp-media-controls-is-visible');
        });
    });

    describe('handleControlsShow()', () => {
        test('should add a class name to the media container element', () => {
            videoBase.handleControlsShow();

            expect(videoBase.mediaContainerEl.classList).toContain('bp-media-controls-is-visible');
        });
    });

    describe('handleFullscreenEnter()', () => {
        test('should reset controls layer and trigger show-then-hide cycle', () => {
            videoBase.controls = {
                controlsLayer: {
                    reset: jest.fn(),
                    show: jest.fn(),
                    hide: jest.fn(),
                },
            };
            videoBase.showAndHideReactControls = jest.fn();
            jest.spyOn(BaseViewer.prototype, 'handleFullscreenEnter').mockImplementation(() => {});

            videoBase.handleFullscreenEnter();

            expect(videoBase.controls.controlsLayer.reset).toHaveBeenCalled();
            expect(videoBase.showAndHideReactControls).toHaveBeenCalled();
        });
    });

    describe('scaleAnnotations()', () => {
        beforeEach(() => {
            videoBase.videoWidth = 1920;
            videoBase.videoHeight = 1080;
            videoBase.rotationAngle = 0;
            jest.spyOn(videoBase, 'emit');
        });

        test('should emit scale event with width-based scale', () => {
            const width = '960';
            const height = '540';

            videoBase.scaleAnnotations(width, height);

            expect(videoBase.emit).toHaveBeenCalledWith('scale', {
                scale: 0.5,
                rotationAngle: 0,
            });
        });
    });

    describe('initAnnotations', () => {
        beforeEach(() => {
            videoBase.annotator = {
                addListener: jest.fn(),
            };
            jest.spyOn(videoBase, 'areNewAnnotationsEnabled').mockReturnValue(true);
            jest.spyOn(BaseViewer.prototype, 'initAnnotations').mockImplementation();
        });

        test('should call super initAnnotations', () => {
            videoBase.initAnnotations();

            expect(BaseViewer.prototype.initAnnotations).toHaveBeenCalled();
        });

        test('should add annotations_create listener if new annotations are enabled', () => {
            videoBase.initAnnotations();

            expect(videoBase.annotator.addListener).toBeCalledWith(
                'annotations_create',
                videoBase.handleAnnotationCreateEvent,
            );
        });

        test('should not add annotations_create listener if new annotations are disabled', () => {
            jest.spyOn(videoBase, 'areNewAnnotationsEnabled').mockReturnValue(false);

            videoBase.initAnnotations();

            expect(videoBase.annotator.addListener).not.toHaveBeenCalled();
        });

        test('should not fail if annotator is missing', () => {
            videoBase.annotator = null;
            expect(() => videoBase.initAnnotations()).not.toThrow();
        });
    });

    describe('handleAnnotationColorChange', () => {
        beforeEach(() => {
            videoBase.annotationModule = {
                setColor: jest.fn(),
            };
            videoBase.annotator = {
                emit: jest.fn(),
            };
            videoBase.renderUI = jest.fn();
        });

        test('should call setColor and renderUI, and emit color', () => {
            const color = '#fff';
            videoBase.handleAnnotationColorChange(color);

            expect(videoBase.annotationModule.setColor).toBeCalledWith(color);
            expect(videoBase.annotator.emit).toBeCalledWith('annotations_color_set', color);
            expect(videoBase.renderUI).toHaveBeenCalled();
        });

        test('should not fail if annotator is missing', () => {
            videoBase.annotator = null;
            const color = '#fff';
            expect(() => videoBase.handleAnnotationColorChange(color)).not.toThrow();
        });
    });

    describe('handleAnnotationControlsClick', () => {
        beforeEach(() => {
            videoBase.mediaEl = {
                pause: jest.fn(),
                removeEventListener: jest.fn(),
            };
            videoBase.annotationControlsFSM = {
                transition: jest.fn(),
            };
            videoBase.annotator = {
                toggleAnnotationMode: jest.fn(),
            };
            videoBase.processAnnotationModeChange = jest.fn();
        });

        test('should pause media, transition FSM, toggle annotation mode, and process mode change', () => {
            const mode = 'region';
            const nextMode = 'none';
            videoBase.annotationControlsFSM.transition.mockReturnValue(nextMode);

            videoBase.handleAnnotationControlsClick({ mode });

            expect(videoBase.mediaEl.pause).toHaveBeenCalled();
            expect(videoBase.annotationControlsFSM.transition).toHaveBeenCalledWith('click', mode);
            expect(videoBase.annotator.toggleAnnotationMode).toHaveBeenCalledWith(nextMode);
            expect(videoBase.processAnnotationModeChange).toHaveBeenCalledWith(nextMode);
        });

        test('should not fail if annotator is missing', () => {
            videoBase.annotator = null;
            const mode = 'region';
            const nextMode = 'none';
            videoBase.annotationControlsFSM.transition.mockReturnValue(nextMode);

            expect(() => videoBase.handleAnnotationControlsClick({ mode })).not.toThrow();
        });
    });

    describe('handleAnnotationCreateEvent', () => {
        beforeEach(() => {
            videoBase.annotator = {
                emit: jest.fn(),
            };
        });

        test('should not emit if status is not success', () => {
            const event = {
                annotation: { id: '123' },
                meta: { status: 'error' },
            };

            videoBase.handleAnnotationCreateEvent(event);

            expect(videoBase.annotator.emit).not.toHaveBeenCalled();
        });

        test('should not emit if status is pending', () => {
            const event = {
                annotation: { id: '123' },
                meta: { status: 'pending' },
            };

            videoBase.handleAnnotationCreateEvent(event);

            expect(videoBase.annotator.emit).not.toHaveBeenCalled();
        });

        test('should emit annotations_active_set if status is success', () => {
            const event = {
                annotation: { id: '123' },
                meta: { status: 'success' },
            };

            videoBase.handleAnnotationCreateEvent(event);

            expect(videoBase.annotator.emit).toBeCalledWith('annotations_active_set', '123');
        });

        test('should handle missing annotation or meta gracefully', () => {
            const event = {};

            videoBase.handleAnnotationCreateEvent(event);

            expect(videoBase.annotator.emit).not.toHaveBeenCalled();
        });

        test('should not fail if annoator is missing', () => {
            videoBase.annotator = null;
            const event = {
                annotation: { id: '123' },
                meta: { status: 'success' },
            };

            expect(() => videoBase.handleAnnotationCreateEvent(event)).not.toThrow();
        });
    });

    describe('applyCursorFtux', () => {
        beforeEach(() => {
            videoBase.containerEl = {
                classList: {
                    add: jest.fn(),
                    remove: jest.fn(),
                },
                removeEventListener: jest.fn(),
            };
            videoBase.cache = {
                get: jest.fn(),
                set: jest.fn(),
            };
            videoBase.annotationControlsFSM = {
                getState: jest.fn(),
            };
        });

        test('should do nothing if containerEl does not exist', () => {
            videoBase.containerEl = null;

            videoBase.applyCursorFtux();

            expect(videoBase.cache.get).not.toHaveBeenCalled();
            expect(videoBase.cache.set).not.toHaveBeenCalled();
        });

        test('should do nothing if annotation state is not REGION', () => {
            videoBase.annotationControlsFSM.getState.mockReturnValue('drawing');

            videoBase.applyCursorFtux();

            expect(videoBase.cache.get).not.toHaveBeenCalled();
            expect(videoBase.cache.set).not.toHaveBeenCalled();
        });

        test('should add cursor seen class if cache contains VIDEO_FTUX_CURSOR_SEEN_KEY', () => {
            videoBase.annotationControlsFSM.getState.mockReturnValue('region');
            videoBase.cache.get.mockReturnValue(true);

            videoBase.applyCursorFtux();

            expect(videoBase.containerEl.classList.add).toBeCalledWith('bp-annotations-ftux-video-cursor-seen');
            expect(videoBase.cache.set).not.toHaveBeenCalled();
        });

        test('should set VIDEO_FTUX_CURSOR_SEEN_KEY in cache if not present', () => {
            videoBase.annotationControlsFSM.getState.mockReturnValue('region');
            videoBase.cache.get.mockReturnValue(false);

            videoBase.applyCursorFtux();

            expect(videoBase.cache.set).toBeCalledWith('ftux-cursor-seen-video', true, true);
            expect(videoBase.containerEl.classList.add).not.toHaveBeenCalled();
        });
    });

    describe('updateDiscoverabilityResinTag', () => {
        beforeEach(() => {
            videoBase.containerEl = {
                setAttribute: jest.fn(),
                removeEventListener: jest.fn(),
                classList: {
                    add: jest.fn(),
                    remove: jest.fn(),
                },
            };
            videoBase.annotationControlsFSM = {
                getState: jest.fn(),
            };
            videoBase.options = {
                enableAnnotationsDiscoverability: false,
            };
        });

        test('should do nothing if containerEl does not exist', () => {
            videoBase.containerEl = null;

            videoBase.updateDiscoverabilityResinTag();

            expect(videoBase.annotationControlsFSM.getState).not.toHaveBeenCalled();
        });

        test('should set discoverability attribute to false if enableAnnotationsDiscoverability is false', () => {
            videoBase.annotationControlsFSM.getState.mockReturnValue('region_temp');

            videoBase.updateDiscoverabilityResinTag();

            expect(videoBase.containerEl.setAttribute).toBeCalledWith('data-resin-discoverability', false);
        });

        test('should set discoverability attribute to false if state is not discoverable', () => {
            videoBase.options.enableAnnotationsDiscoverability = true;
            videoBase.annotationControlsFSM.getState.mockReturnValue('highlight');

            videoBase.updateDiscoverabilityResinTag();

            expect(videoBase.containerEl.setAttribute).toBeCalledWith('data-resin-discoverability', false);
        });

        test('should set discoverability attribute to true if state is discoverable and enabled', () => {
            videoBase.options.enableAnnotationsDiscoverability = true;
            videoBase.annotationControlsFSM.getState.mockReturnValue('region_temp');

            videoBase.updateDiscoverabilityResinTag();

            expect(videoBase.containerEl.setAttribute).toBeCalledWith('data-resin-discoverability', true);
        });

        test('should set discoverability attribute to true for drawing state', () => {
            videoBase.options.enableAnnotationsDiscoverability = true;
            videoBase.annotationControlsFSM.getState.mockReturnValue('drawing');

            videoBase.updateDiscoverabilityResinTag();

            expect(videoBase.containerEl.setAttribute).toBeCalledWith('data-resin-discoverability', true);
        });

        test('should set discoverability attribute to true for none state', () => {
            videoBase.options.enableAnnotationsDiscoverability = true;
            videoBase.annotationControlsFSM.getState.mockReturnValue('none');

            videoBase.updateDiscoverabilityResinTag();

            expect(videoBase.containerEl.setAttribute).toBeCalledWith('data-resin-discoverability', true);
        });
    });

    describe('handleScrollToAnnotation', () => {
        beforeEach(() => {
            videoBase.annotator = {
                scrollToAnnotation: jest.fn(),
            };
        });

        test('should call scrollToAnnotation with the correct arguments', () => {
            const event = { id: '123' };
            videoBase.handleScrollToAnnotation(event);

            expect(videoBase.annotator.scrollToAnnotation).toHaveBeenCalledWith('123', undefined);
        });
        test('should call scrollToAnnotation with the correct arguments if target location is provided', () => {
            const event = { id: '123', target: { location: { value: 5 } } };
            videoBase.handleScrollToAnnotation(event);

            expect(videoBase.annotator.scrollToAnnotation).toHaveBeenCalledWith('123', 5);
        });

        test('should prepare preload for seek when scrolling to an annotation moves currentTime', () => {
            jest.spyOn(videoBase, 'preparePreloadForSeek').mockImplementation();
            jest.spyOn(videoBase, 'completeSeekPreloadDismiss').mockImplementation();
            videoBase.annotator.scrollToAnnotation.mockImplementation(() => {
                videoBase.mediaEl.currentTime = 15;
            });

            videoBase.handleScrollToAnnotation({ id: '123' });

            expect(videoBase.preparePreloadForSeek).toHaveBeenCalled();
            expect(videoBase.completeSeekPreloadDismiss).toHaveBeenCalled();
        });

        test('should not touch preload when scrolling to an annotation does not seek', () => {
            jest.spyOn(videoBase, 'preparePreloadForSeek').mockImplementation();

            videoBase.handleScrollToAnnotation({ id: 'missing' });

            expect(videoBase.preparePreloadForSeek).not.toHaveBeenCalled();
        });
    });

    describe('load()', () => {
        beforeEach(() => {
            jest.spyOn(MediaBaseViewer.prototype, 'load').mockResolvedValue();
            jest.spyOn(videoBase, 'showPreload').mockImplementation();
        });

        test('should call showPreload() before super.load()', () => {
            videoBase.load();

            expect(videoBase.showPreload).toBeCalled();
            expect(MediaBaseViewer.prototype.load).toBeCalled();
            // Verify showPreload is called (it's called at the start of load())
        });
    });

    describe('showPreload()', () => {
        beforeEach(() => {
            videoBase.mediaContainerEl = document.createElement('div');
            videoBase.options.file = {
                id: '123',
                representations: {
                    entries: [
                        {
                            representation: 'jpg',
                            content: {
                                url_template: 'https://example.com/preview.jpg',
                            },
                            status: {
                                state: 'success',
                            },
                        },
                    ],
                },
            };
            jest.spyOn(videoBase, 'getViewerOption').mockReturnValue(true);
            jest.spyOn(videoBase, 'isRepresentationReady').mockReturnValue(true);
            jest.spyOn(videoBase, 'createContentUrlV2').mockReturnValue('https://example.com/preview.jpg');
            jest.spyOn(videoBase, 'fetchContentAsBlobUrl').mockResolvedValue(
                'https://example.com/preview.jpg?auth=token',
            );
        });

        test('should not show preload if file is watermarked', () => {
            jest.spyOn(fileUtil, 'isWatermarked').mockReturnValue(true);
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockImplementation();

            videoBase.showPreload();

            expect(VideoPreloader.prototype.showPreload).not.toBeCalled();
        });

        test('should not show preload if preload option is false', () => {
            videoBase.getViewerOption.mockReturnValue(false);
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockImplementation();

            videoBase.showPreload();

            expect(VideoPreloader.prototype.showPreload).not.toBeCalled();
        });

        test('should not show preload if JPG representation does not exist', () => {
            videoBase.options.file.representations.entries = [];
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockImplementation();

            videoBase.showPreload();

            expect(VideoPreloader.prototype.showPreload).not.toBeCalled();
        });

        test('should not show preload if representation is not ready', () => {
            videoBase.isRepresentationReady.mockReturnValue(false);
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockImplementation();

            videoBase.showPreload();

            expect(VideoPreloader.prototype.showPreload).not.toBeCalled();
        });

        test('should create VideoPreloader and call showPreload() with url, container, and options', () => {
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();

            videoBase.showPreload();

            expect(videoBase.preloader).toBeInstanceOf(VideoPreloader);
            return videoBase.fetchContentAsBlobUrl.mock.results[0].value.then(() => {
                expect(VideoPreloader.prototype.showPreload).toBeCalledWith(
                    'https://example.com/preview.jpg?auth=token',
                    videoBase.mediaContainerEl,
                    expect.objectContaining({ onImageClick: expect.any(Function) }),
                );
            });
        });

        test.each([true, false])(
            'should pass isBlueprintEnabled=%s and the portal container to the preloader',
            isBlueprintEnabled => {
                jest.spyOn(videoBase, 'isBlueprintMediaControlsEnabled').mockReturnValue(isBlueprintEnabled);
                jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();

                videoBase.showPreload();

                return videoBase.fetchContentAsBlobUrl.mock.results[0].value.then(() => {
                    expect(VideoPreloader.prototype.showPreload).toBeCalledWith(
                        expect.any(String),
                        videoBase.mediaContainerEl,
                        expect.objectContaining({ isBlueprintEnabled, portalContainer: videoBase.containerEl }),
                    );
                });
            },
        );

        test('should size the shared media frame when early paint is enabled', () => {
            videoBase.isVideoPlayerV2 = true;
            videoBase.isVideoPosterEarlyPaint = true;
            videoBase.mediaStageEl = document.createElement('div');
            videoBase.mediaStageEl.style.padding = '48px';
            // Border-box stage: content 800x450 → client 896x546
            Object.defineProperty(videoBase.mediaStageEl, 'clientWidth', { value: 896 });
            Object.defineProperty(videoBase.mediaStageEl, 'clientHeight', { value: 546 });
            videoBase.useReactControls.mockReturnValue(true);
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();

            videoBase.showPreload();

            return videoBase.fetchContentAsBlobUrl.mock.results[0].value.then(() => {
                expect(VideoPreloader.prototype.showPreload).toBeCalledWith(
                    'https://example.com/preview.jpg?auth=token',
                    videoBase.mediaContainerEl,
                    expect.objectContaining({
                        onImageClick: expect.any(Function),
                        earlyPaint: true,
                        getViewport: expect.any(Function),
                    }),
                );

                const { getViewport } = VideoPreloader.prototype.showPreload.mock.calls[0][2];
                expect(getViewport()).toEqual({ height: 450, width: 800 });
            });
        });

        test('should preserve container sizing when V2 is disabled', () => {
            videoBase.isVideoPlayerV2 = false;
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();

            videoBase.showPreload();

            return videoBase.fetchContentAsBlobUrl.mock.results[0].value.then(() => {
                expect(VideoPreloader.prototype.showPreload).toBeCalledWith(
                    'https://example.com/preview.jpg?auth=token',
                    videoBase.mediaContainerEl,
                    expect.not.objectContaining({ sizeWrapperToViewport: expect.anything() }),
                );
            });
        });

        test('should reuse existing VideoPreloader instance', () => {
            const existingPreloader = new VideoPreloader();
            videoBase.preloader = existingPreloader;
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();

            videoBase.showPreload();

            return videoBase.fetchContentAsBlobUrl.mock.results[0].value.then(() => {
                expect(videoBase.preloader).toBe(existingPreloader);
                expect(VideoPreloader.prototype.showPreload).toBeCalled();
            });
        });

        test('should call emitFirstRenderMetric when preloader emits preload', () => {
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();
            jest.spyOn(videoBase, 'emitFirstRenderMetric').mockImplementation();

            videoBase.showPreload();
            return videoBase.fetchContentAsBlobUrl.mock.results[0].value.then(() => {
                videoBase.preloader.emit('preload');
                expect(videoBase.emitFirstRenderMetric).toBeCalled();
            });
        });
    });

    describe('prefetch()', () => {
        const jpgUrlWithAuth = 'https://example.com/preview.jpg?auth=token';

        beforeEach(() => {
            videoBase.api = { get: jest.fn().mockResolvedValue() };
            videoBase.options.file = {
                id: '123',
                representations: {
                    entries: [
                        {
                            representation: 'jpg',
                            content: { url_template: 'https://example.com/preview.jpg' },
                            status: { state: 'success' },
                        },
                    ],
                },
            };
            jest.spyOn(videoBase, 'createContentUrlV2').mockReturnValue(jpgUrlWithAuth);
            jest.spyOn(videoBase, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token' });
            jest.spyOn(videoBase, 'isRepresentationReady').mockReturnValue(true);
        });

        test('should fetch JPG preload image when preload is true and file has ready jpg rep', () => {
            videoBase.prefetch({ preload: true });

            expect(videoBase.api.get).toHaveBeenCalledWith(jpgUrlWithAuth, {
                type: 'blob',
                headers: { Authorization: 'Bearer token' },
            });
        });

        test('should not fetch JPG when preload is false', () => {
            videoBase.prefetch({ preload: false });

            expect(videoBase.api.get).not.toHaveBeenCalled();
        });

        test('should not fetch JPG when file is watermarked', () => {
            jest.spyOn(fileUtil, 'isWatermarked').mockReturnValue(true);

            videoBase.prefetch({ preload: true });

            expect(videoBase.api.get).not.toHaveBeenCalled();
        });

        test('should not fetch JPG when jpg representation does not exist', () => {
            videoBase.options.file.representations.entries = [];

            videoBase.prefetch({ preload: true });

            expect(videoBase.api.get).not.toHaveBeenCalled();
        });

        test('should not fetch JPG when representation is not ready', () => {
            videoBase.isRepresentationReady.mockReturnValue(false);

            videoBase.prefetch({ preload: true });

            expect(videoBase.api.get).not.toHaveBeenCalled();
        });
    });

    describe('syncInstantPreviewWithLoadedVideo()', () => {
        test('should block future poster paint and reveal the video when no poster wrapper exists', () => {
            videoBase.preloader = {
                wrapperEl: undefined,
                blockFuturePosterPaint: jest.fn(),
            };
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);

            videoBase.syncInstantPreviewWithLoadedVideo();

            expect(videoBase.preloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(videoBase.mediaEl).not.toHaveClass(CLASS_INVISIBLE);
        });

        test('should block future poster paint but keep the video invisible while a poster wrapper remains', () => {
            videoBase.preloader = {
                wrapperEl: document.createElement('div'),
                blockFuturePosterPaint: jest.fn(),
            };
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);

            videoBase.syncInstantPreviewWithLoadedVideo();

            expect(videoBase.preloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(videoBase.mediaEl).toHaveClass(CLASS_INVISIBLE);
        });
    });

    describe('hidePreload()', () => {
        test('should call preloader.hidePreload() if preloader exists', () => {
            const mockPreloader = {
                hidePreload: jest.fn(),
            };
            videoBase.preloader = mockPreloader;

            videoBase.hidePreload();

            expect(mockPreloader.hidePreload).toBeCalled();
        });

        test('should not error if preloader does not exist', () => {
            videoBase.preloader = null;

            expect(() => {
                videoBase.hidePreload();
            }).not.toThrow();
        });
    });

    describe('loadeddataHandler()', () => {
        beforeEach(() => {
            jest.spyOn(MediaBaseViewer.prototype, 'loadeddataHandler').mockImplementation();
            jest.spyOn(videoBase, 'hidePreload').mockImplementation();
        });

        test('should not call hidePreload() when video metadata loads (preload hidden on click)', () => {
            videoBase.loadeddataHandler();

            expect(MediaBaseViewer.prototype.loadeddataHandler).toBeCalled();
            expect(videoBase.hidePreload).not.toBeCalled();
        });

        test('should call play() when userRequestedPlay is true', () => {
            jest.spyOn(videoBase, 'play').mockImplementation();
            videoBase.userRequestedPlay = true;

            videoBase.loadeddataHandler();

            expect(videoBase.play).toBeCalled();
        });

        test('should not call play() when userRequestedPlay is false', () => {
            jest.spyOn(videoBase, 'play').mockImplementation();
            videoBase.userRequestedPlay = false;

            videoBase.loadeddataHandler();

            expect(videoBase.play).not.toBeCalled();
        });

        test('should not remove CLASS_INVISIBLE from mediaEl when preload is still visible', () => {
            videoBase.preloader = {
                wrapperEl: document.createElement('div'),
                blockFuturePosterPaint: jest.fn(),
            };
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);
            jest.spyOn(videoBase.mediaEl.classList, 'remove');

            videoBase.loadeddataHandler();

            expect(videoBase.preloader.blockFuturePosterPaint).toHaveBeenCalled();
            expect(videoBase.mediaEl.classList.remove).not.toHaveBeenCalledWith(CLASS_INVISIBLE);
        });

        test('should sync Instant Preview when video data loads', () => {
            jest.spyOn(videoBase, 'syncInstantPreviewWithLoadedVideo');

            videoBase.loadeddataHandler();

            expect(videoBase.syncInstantPreviewWithLoadedVideo).toHaveBeenCalled();
        });

        test('should remove CLASS_INVISIBLE from mediaEl when preload is not showing', () => {
            videoBase.preloader = null;
            videoBase.mediaEl.classList.add(CLASS_INVISIBLE);

            videoBase.loadeddataHandler();

            expect(videoBase.mediaEl).not.toHaveClass(CLASS_INVISIBLE);
        });
    });

    describe('handlePlayRequest()', () => {
        test('should call preloader.showLoading(), set userRequestedPlay, and call togglePlay', () => {
            const mockPreloader = { showLoading: jest.fn() };
            videoBase.preloader = mockPreloader;
            jest.spyOn(videoBase, 'togglePlay').mockImplementation();

            videoBase.handlePlayRequest();

            expect(mockPreloader.showLoading).toHaveBeenCalled();
            expect(videoBase.userRequestedPlay).toBe(true);
            expect(videoBase.togglePlay).toBeCalled();
        });
    });

    describe('showPreload() with header auth', () => {
        beforeEach(() => {
            videoBase.options.file = {
                id: 123,
                watermark_info: { is_watermarked: false },
                representations: {
                    entries: [
                        {
                            representation: 'jpg',
                            content: {
                                url_template: 'www.box.com/preload.jpg',
                            },
                            status: {
                                state: 'success',
                            },
                        },
                    ],
                },
            };
            videoBase.getViewerOption = jest.fn().mockReturnValue(true);
            videoBase.wrapperEl = document.createElement('div');
            videoBase.wrapperEl.style.width = '800px';
            videoBase.wrapperEl.style.height = '600px';
        });

        test('should fetch blob URL for poster image', () => {
            const blobUrl = 'blob:http://localhost/preload-123';
            jest.spyOn(videoBase, 'createContentUrlV2').mockReturnValue('http://localhost/preload.jpg');
            jest.spyOn(videoBase, 'fetchContentAsBlobUrl').mockReturnValue(Promise.resolve(blobUrl));
            jest.spyOn(VideoPreloader.prototype, 'showPreload').mockResolvedValue();

            videoBase.showPreload();

            expect(videoBase.createContentUrlV2).toHaveBeenCalledWith('www.box.com/preload.jpg');
            expect(videoBase.fetchContentAsBlobUrl).toHaveBeenCalledWith('http://localhost/preload.jpg');

            return videoBase.fetchContentAsBlobUrl().then(() => {
                expect(videoBase.preloadBlobUrl).toBe(blobUrl);
                expect(VideoPreloader.prototype.showPreload).toHaveBeenCalledWith(
                    blobUrl,
                    videoBase.mediaContainerEl,
                    expect.any(Object),
                );
            });
        });

        test('should not fail the viewer if the poster fetch fails', () => {
            jest.spyOn(videoBase, 'createContentUrlV2').mockReturnValue('http://localhost/preload.jpg');
            jest.spyOn(videoBase, 'fetchContentAsBlobUrl').mockReturnValue(Promise.reject(new Error('401')));
            jest.spyOn(videoBase, 'handleAssetError');
            const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

            videoBase.showPreload();

            return Promise.resolve()
                .then(() => Promise.resolve())
                .then(() => {
                    expect(videoBase.handleAssetError).not.toHaveBeenCalled();
                    expect(warnSpy).toHaveBeenCalledWith('Video preload failed', expect.any(Error));
                    warnSpy.mockRestore();
                });
        });
    });

    describe('prefetch() with header auth', () => {
        let mockApi;

        beforeEach(() => {
            mockApi = { get: jest.fn().mockReturnValue(Promise.resolve()) };
            videoBase.api = mockApi;
            videoBase.options.file = {
                id: 123,
                watermark_info: { is_watermarked: false },
                representations: {
                    entries: [
                        {
                            representation: 'jpg',
                            content: {
                                url_template: 'www.box.com/preload.jpg',
                            },
                            status: {
                                state: 'success',
                            },
                        },
                    ],
                },
            };
            jest.spyOn(videoBase, 'isRepresentationReady').mockReturnValue(true);
        });

        test('should use createContentUrlV2 with auth headers', () => {
            jest.spyOn(videoBase, 'createContentUrlV2').mockReturnValue('http://localhost/preload.jpg');
            jest.spyOn(videoBase, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token123' });

            videoBase.prefetch({ preload: true });

            expect(videoBase.createContentUrlV2).toHaveBeenCalledWith('www.box.com/preload.jpg');
            expect(videoBase.appendAuthHeader).toHaveBeenCalled();
            expect(mockApi.get).toHaveBeenCalledWith('http://localhost/preload.jpg', {
                type: 'blob',
                headers: { Authorization: 'Bearer token123' },
            });
        });
    });

    describe('destroy() with header auth', () => {
        test('should revoke preloadBlobUrl if it exists', () => {
            const blobUrl = 'blob:http://localhost/preload-123';
            videoBase.preloadBlobUrl = blobUrl;

            jest.spyOn(URL, 'revokeObjectURL');

            videoBase.destroy();

            expect(URL.revokeObjectURL).toHaveBeenCalledWith(blobUrl);
        });

        test('should not call revokeObjectURL if preloadBlobUrl does not exist', () => {
            videoBase.preloadBlobUrl = null;

            jest.spyOn(URL, 'revokeObjectURL');

            videoBase.destroy();

            expect(URL.revokeObjectURL).not.toHaveBeenCalled();
        });
    });

    describe('handleCommentMarkersUpdated', () => {
        beforeEach(() => {
            videoBase.renderUI = jest.fn();
        });

        test('should set commentMarkers and call renderUI', () => {
            const markers = [
                { id: '1', time: 5 },
                { id: '2', time: 10 },
            ];
            videoBase.handleCommentMarkersUpdated(markers);

            expect(videoBase.commentMarkers).toBe(markers);
            expect(videoBase.renderUI).toHaveBeenCalled();
        });

        test('should default to empty array when called with no argument', () => {
            videoBase.handleCommentMarkersUpdated();

            expect(videoBase.commentMarkers).toEqual([]);
            expect(videoBase.renderUI).toHaveBeenCalled();
        });
    });

    describe('handleCommentMarkerClick', () => {
        beforeEach(() => {
            jest.spyOn(videoBase.mediaEl, 'pause').mockImplementation();
            videoBase.annotator = {
                emit: jest.fn(),
            };
            videoBase.renderUI = jest.fn();
            jest.spyOn(videoBase, 'emit');
        });

        test('should pause and seek video to marker time', () => {
            jest.spyOn(videoBase, 'setMediaTime').mockImplementation();

            videoBase.handleCommentMarkerClick({ id: '1', time: 42, type: 'comment' });

            expect(videoBase.mediaEl.pause).toHaveBeenCalled();
            expect(videoBase.setMediaTime).toHaveBeenCalledWith(42);
        });

        test('should emit comment_marker_select event', () => {
            videoBase.handleCommentMarkerClick({ id: '1', time: 42, type: 'comment' });

            expect(videoBase.emit).toHaveBeenCalledWith('comment_marker_select', { id: '1', time: 42 });
        });

        test('should seek to the end and report that time for a marker past the duration', () => {
            jest.spyOn(videoBase, 'setMediaTime').mockImplementation();
            Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 30 });

            videoBase.handleCommentMarkerClick({ id: '1', time: 42, type: 'comment' });

            expect(videoBase.setMediaTime).toHaveBeenCalledWith(30);
            expect(videoBase.emit).toHaveBeenCalledWith('comment_marker_select', { id: '1', time: 30 });
        });

        test('should call renderUI', () => {
            videoBase.handleCommentMarkerClick({ id: '1', time: 42, type: 'comment' });

            expect(videoBase.renderUI).toHaveBeenCalled();
        });

        test('should activate annotation when marker type is annotation', () => {
            videoBase.handleCommentMarkerClick({ id: 'ann-1', time: 15, type: 'annotation' });

            expect(videoBase.annotator.emit).toHaveBeenCalledWith('annotations_active_set', 'ann-1');
        });

        test('should not activate annotation when marker type is comment', () => {
            videoBase.handleCommentMarkerClick({ id: '1', time: 15, type: 'comment' });

            expect(videoBase.annotator.emit).not.toHaveBeenCalled();
        });

        test('should not fail if annotator is missing for annotation type', () => {
            videoBase.annotator = null;

            expect(() =>
                videoBase.handleCommentMarkerClick({ id: 'ann-1', time: 15, type: 'annotation' }),
            ).not.toThrow();
        });

        test('should not fail if mediaEl is missing', () => {
            videoBase.mediaEl = null;

            expect(() => videoBase.handleCommentMarkerClick({ id: '1', time: 10, type: 'comment' })).not.toThrow();
            expect(videoBase.emit).toHaveBeenCalledWith('comment_marker_select', { id: '1', time: 10 });
        });
    });

    describe('comment_markers event listener', () => {
        test('should register comment_markers listener during loadUIReact', () => {
            videoBase.addListener = jest.fn();
            videoBase.featureEnabled = jest.fn().mockReturnValue(false);
            videoBase.mediaContainerEl = document.createElement('div');

            videoBase.loadUIReact();

            expect(videoBase.addListener).toHaveBeenCalledWith(
                'comment_markers',
                videoBase.handleCommentMarkersUpdated,
            );
        });
    });

    describe('comment ranges', () => {
        beforeEach(() => {
            videoBase.useReactControls = jest.fn().mockReturnValue(true);
            videoBase.isVideoPlayerV2 = true;
            jest.spyOn(videoBase, 'featureEnabled').mockImplementation(
                flag => flag === 'videoTimespanComments.enabled',
            );
            videoBase.options.file = { id: 1, permissions: { can_comment: true } };
            videoBase.renderUI = jest.fn();
            jest.spyOn(videoBase, 'emit');
            Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 60 });
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        describe('getCommentRangeProps()', () => {
            test('should return nothing when the V2 controls are off', () => {
                videoBase.isVideoPlayerV2 = false;

                expect(videoBase.getCommentRangeProps()).toEqual({});
            });

            test('should return nothing when timespan comments are off', () => {
                videoBase.featureEnabled.mockReturnValue(false);

                expect(videoBase.getCommentRangeProps()).toEqual({});
            });

            test('should hide Comment without can_comment', () => {
                videoBase.options.file = { id: 1, permissions: { can_comment: false } };
                videoBase.userRequestedPlay = true;

                const props = videoBase.getCommentRangeProps();

                expect(props.onCommentRangeDragCreate).toBeUndefined();
                expect(props.onPlayheadComment).toBeUndefined();
                expect(props.onCommentRangeChange).toBe(videoBase.handleCommentRangeChange);
            });

            test('should hide the playhead Comment until playback starts or the user seeks', () => {
                expect(videoBase.getCommentRangeProps().onPlayheadComment).toBeUndefined();

                videoBase.userRequestedPlay = true;

                expect(videoBase.getCommentRangeProps().onPlayheadComment).toBe(videoBase.handlePlayheadComment);
            });
        });

        describe('loadUIReact()', () => {
            test('should listen for sidebar drafts', () => {
                videoBase.addListener = jest.fn();
                videoBase.mediaContainerEl = document.createElement('div');

                videoBase.loadUIReact();

                expect(videoBase.addListener).toHaveBeenCalledWith(
                    'comment_range_draft',
                    videoBase.handleCommentRangeDraft,
                );
                expect(videoBase.addListener).toHaveBeenCalledWith(
                    'comment_range_draft_clear',
                    videoBase.handleCommentRangeDraftClear,
                );
            });

            test('should not listen for drafts when the V2 controls are off', () => {
                videoBase.isVideoPlayerV2 = false;
                videoBase.addListener = jest.fn();
                videoBase.mediaContainerEl = document.createElement('div');

                videoBase.loadUIReact();

                expect(videoBase.addListener).not.toHaveBeenCalledWith('comment_range_draft', expect.anything());
            });
        });

        describe('handleCommentRangeDraft()', () => {
            test('should draw the sidebar draft', () => {
                videoBase.handleCommentRangeDraft({ endMs: null, startMs: 5000 });

                expect(videoBase.commentRangeDraft).toEqual({ endMs: null, startMs: 5000 });
                expect(videoBase.renderUI).toHaveBeenCalled();
            });

            test('should ignore an invalid draft or one that arrives mid-drag', () => {
                videoBase.handleCommentRangeDraft({ endMs: 1000, startMs: 5000 });
                expect(videoBase.commentRangeDraft).toBeNull();

                videoBase.isCommentRangeDragging = true;
                videoBase.handleCommentRangeDraft({ endMs: null, startMs: 5000 });
                expect(videoBase.commentRangeDraft).toBeNull();
            });

            test('should keep a drawn span when the toggle sends the playhead', () => {
                videoBase.commentRangeDraft = { endMs: 9000, startMs: 4000 };

                videoBase.handleCommentRangeDraft({ endMs: null, startMs: 6000 });

                expect(videoBase.commentRangeDraft).toEqual({ endMs: 9000, startMs: 4000 });
                expect(videoBase.emit).toHaveBeenCalledWith('comment_range_draft_change', {
                    endMs: 9000,
                    startMs: 4000,
                });
            });

            test('should drop a draft on clear', () => {
                videoBase.handleCommentRangeDraft({ endMs: null, startMs: 5000 });

                videoBase.handleCommentRangeDraftClear();

                expect(videoBase.commentRangeDraft).toBeNull();
            });
        });

        describe('handlePlayheadComment()', () => {
            test('should start a point draft at the paused playhead and ask the sidebar to compose', () => {
                videoBase.mediaEl.currentTime = 12.3456;

                videoBase.handlePlayheadComment();

                expect(videoBase.commentRangeDraft).toEqual({ endMs: null, startMs: 12345 });
                expect(videoBase.emit).toHaveBeenCalledWith('comment_range_compose', { startMs: 12345 });
            });

            test('should not replace an open span', () => {
                videoBase.commentRangeDraft = { endMs: 9000, startMs: 4000 };

                videoBase.handlePlayheadComment();

                expect(videoBase.commentRangeDraft).toEqual({ endMs: 9000, startMs: 4000 });
                expect(videoBase.emit).not.toHaveBeenCalledWith('comment_range_compose', expect.anything());
            });
        });

        describe('handleCommentRangeChange()', () => {
            test('should report a resized span once the toggle is on', () => {
                videoBase.handleCommentRangeDraft({ endMs: null, startMs: 5000 });

                videoBase.handleCommentRangeChange({ endMs: 8000, startMs: 5000 });

                expect(videoBase.commentRangeDraft).toEqual({ endMs: 8000, startMs: 5000 });
                expect(videoBase.emit).toHaveBeenCalledWith('comment_range_draft_change', {
                    endMs: 8000,
                    startMs: 5000,
                });
            });

            test('should send the span when Comment is pressed', () => {
                videoBase.handleCommentRangeChange({ endMs: 8000, startMs: 5000 });

                videoBase.handleCommentRangeDragCreate();

                expect(videoBase.emit).toHaveBeenCalledWith('comment_range_compose', { endMs: 8000, startMs: 5000 });
            });
        });

        describe('handleCommentRangeClear()', () => {
            test('should tell the sidebar to uncheck the toggle when the draft was its value', () => {
                videoBase.handleCommentRangeDraft({ endMs: 8000, startMs: 5000 });

                videoBase.handleCommentRangeClear();

                expect(videoBase.commentRangeDraft).toBeNull();
                expect(videoBase.emit).toHaveBeenCalledWith('comment_range_draft_dismiss');
            });

            test('should drop a viewed span', () => {
                videoBase.commentRangeReadOnly = { endMs: 8000, startMs: 5000 };

                videoBase.handleCommentRangeClear();

                expect(videoBase.commentRangeReadOnly).toBeNull();
                expect(videoBase.renderUI).toHaveBeenCalled();
            });
        });

        describe('selected comments', () => {
            test('should show the span of a clicked ranged comment', () => {
                jest.spyOn(videoBase.mediaEl, 'pause').mockImplementation();

                videoBase.handleCommentMarkerClick({ endTime: 8, id: '1', time: 5, type: 'comment' });

                expect(videoBase.commentRangeReadOnly).toEqual({ endMs: 8000, startMs: 5000 });
            });

            test('should show the span of a comment the sidebar selects, and drop it when the comment is gone', () => {
                videoBase.handleCommentMarkersUpdated([{ endTime: 8, id: '1', isSelected: true, time: 5 }]);
                expect(videoBase.commentRangeReadOnly).toEqual({ endMs: 8000, startMs: 5000 });

                videoBase.handleCommentMarkersUpdated([{ endTime: 8, id: '1', time: 5 }]);
                expect(videoBase.commentRangeReadOnly).toEqual({ endMs: 8000, startMs: 5000 });

                videoBase.handleCommentMarkersUpdated([]);
                expect(videoBase.commentRangeReadOnly).toBeNull();
            });
        });

        describe('playback inside an open range', () => {
            test('should keep seeks inside the range', () => {
                videoBase.commentRangeDraft = { endMs: 8000, startMs: 5000 };

                videoBase.setMediaTime(20);

                expect(videoBase.mediaEl.currentTime).toBe(8);
            });

            test('should start from the range start when the playhead is outside it', () => {
                jest.spyOn(videoBase.mediaEl, 'play').mockResolvedValue();
                videoBase.commentRangeDraft = { endMs: 8000, startMs: 5000 };
                videoBase.mediaEl.currentTime = 30;

                videoBase.play();

                expect(videoBase.mediaEl.currentTime).toBe(5);
            });

            test('should wrap to the start when playback reaches the end', () => {
                jest.useFakeTimers();
                Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: false });
                Object.defineProperty(videoBase.mediaEl, 'playbackRate', { configurable: true, value: 1 });
                videoBase.commentRangeDraft = { endMs: 8000, startMs: 5000 };
                videoBase.mediaEl.currentTime = 6;

                videoBase.scheduleCommentRangeLoopWrap();
                videoBase.mediaEl.currentTime = 8;
                jest.advanceTimersByTime(2000);

                expect(videoBase.mediaEl.currentTime).toBe(5);
            });

            test('should wait for the end again when a rebuffer stalled the playhead', () => {
                jest.useFakeTimers();
                Object.defineProperty(videoBase.mediaEl, 'paused', { configurable: true, value: false });
                Object.defineProperty(videoBase.mediaEl, 'playbackRate', { configurable: true, value: 1 });
                videoBase.commentRangeDraft = { endMs: 8000, startMs: 5000 };
                videoBase.mediaEl.currentTime = 6;

                videoBase.scheduleCommentRangeLoopWrap();
                videoBase.mediaEl.currentTime = 7;
                jest.advanceTimersByTime(2000);

                expect(videoBase.mediaEl.currentTime).toBe(7);

                videoBase.mediaEl.currentTime = 8;
                jest.advanceTimersByTime(1000);

                expect(videoBase.mediaEl.currentTime).toBe(5);
            });

            test('should restart at the range start when a range rounded past the duration ends the file', () => {
                jest.spyOn(videoBase.mediaEl, 'play').mockResolvedValue();
                videoBase.commentRangeDraft = { endMs: 60000.4, startMs: 5000 };
                Object.defineProperty(videoBase.mediaEl, 'duration', { configurable: true, value: 60 });
                videoBase.mediaEl.currentTime = 60;

                videoBase.play();

                expect(videoBase.mediaEl.currentTime).toBe(5);
            });

            test('should replay the range instead of ending when it ends at the end of the file', () => {
                jest.spyOn(videoBase, 'play').mockResolvedValue();
                videoBase.commentRangeDraft = { endMs: 60000, startMs: 5000 };

                videoBase.mediaendHandler();

                expect(videoBase.play).toHaveBeenCalled();
            });

            test('should absorb a failed replay at the end of the file', async () => {
                const replay = Promise.reject(new Error('play failed'));
                const catchSpy = jest.spyOn(replay, 'catch');
                jest.spyOn(videoBase, 'play').mockReturnValue(replay);
                videoBase.commentRangeDraft = { endMs: 60000, startMs: 5000 };

                videoBase.mediaendHandler();
                await Promise.resolve();

                expect(catchSpy).toHaveBeenCalled();
            });
        });
    });
});
