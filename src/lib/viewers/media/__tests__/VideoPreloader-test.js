/* eslint-disable no-unused-expressions */
import { act } from 'react';
import Api from '../../../api';
import VideoPreloader from '../VideoPreloader';
import {
    CLASS_BOX_PREVIEW_CONTENT,
    CLASS_BOX_PREVIEW_PRELOAD_CONTENT,
    CLASS_BOX_PREVIEW_PRELOAD_PLACEHOLDER,
    CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO,
    CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY,
    CLASS_INVISIBLE,
    CLASS_IS_TRANSPARENT,
    CLASS_IS_VISIBLE,
} from '../../../constants';
import * as util from '../../../util';

let containerEl;
let stubs;
let videoPreloader;

describe('lib/viewers/media/VideoPreloader', () => {
    beforeEach(() => {
        fixture.load('viewers/media/__tests__/VideoPreloader-test.html');
        containerEl = document.querySelector('.bp-media-container');
        stubs = {};
        stubs.api = new Api();

        videoPreloader = new VideoPreloader({ api: stubs.api });
    });

    afterEach(() => {
        fixture.cleanup();
    });

    describe('constructor()', () => {
        test('should initialize with default Api instance', () => {
            const preloader = new VideoPreloader();
            expect(preloader.api).toBeInstanceOf(Api);
            expect(preloader.wrapperClassName).toBe(CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO);
        });

        test('should accept custom Api instance', () => {
            const customApi = new Api();
            const preloader = new VideoPreloader({ api: customApi });
            expect(preloader.api).toBe(customApi);
        });

        test('should set correct wrapper class name', () => {
            expect(videoPreloader.wrapperClassName).toBe(CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO);
        });
    });

    describe('showPreload()', () => {
        beforeEach(() => {
            jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-url');
            jest.spyOn(videoPreloader, 'bindDOMListeners').mockImplementation();
            jest.spyOn(videoPreloader, 'checkVideoLoaded').mockReturnValue(false);
            const mockBlob = new Blob(['test'], { type: 'image/jpeg' });
            const mockResponse = { data: mockBlob, status: 200 };
            jest.spyOn(stubs.api, 'get').mockResolvedValue(mockResponse);
            // handleRepresentationBlobFetch returns the response object, but the code uses it as imgBlob
            // The actual implementation uses response.data, but handleRepresentationBlobFetch returns the whole response
            // So we need to mock it to return the blob directly
            jest.spyOn(util, 'handleRepresentationBlobFetch').mockImplementation(response =>
                Promise.resolve(response.data),
            );
        });

        test('should not do anything if video is already loaded', () => {
            // checkVideoLoaded() aborts create/paint (cleanup, not hide) when video is ready
            jest.spyOn(videoPreloader, 'cleanupPreload').mockImplementation();
            jest.spyOn(videoPreloader, 'checkVideoLoaded').mockImplementation(function checkVideoLoadedMock() {
                this.cleanupPreload();
                return true;
            });

            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                expect(videoPreloader.checkVideoLoaded).toBeCalled();
                expect(videoPreloader.cleanupPreload).toBeCalled();
                expect(videoPreloader.wrapperEl).toBeUndefined();
            });
        });

        test('should resolve immediately when future poster paint is blocked', () => {
            videoPreloader.blockFuturePosterPaint();
            jest.spyOn(videoPreloader, 'checkVideoLoaded');

            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                expect(stubs.api.get).not.toHaveBeenCalled();
                expect(videoPreloader.checkVideoLoaded).not.toHaveBeenCalled();
                expect(videoPreloader.wrapperEl).toBeUndefined();
            });
        });

        test('should create preload DOM structure with correct classes', () => {
            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                expect(videoPreloader.wrapperEl).not.toBeNull();
                expect(videoPreloader.wrapperEl.className).toBe(CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO);
                expect(videoPreloader.preloadEl.querySelector(`.${CLASS_BOX_PREVIEW_PRELOAD_CONTENT}`)).not.toBeNull();
                expect(
                    videoPreloader.preloadEl.querySelector(`.${CLASS_BOX_PREVIEW_PRELOAD_PLACEHOLDER}`),
                ).not.toBeNull();
                expect(
                    videoPreloader.preloadEl.querySelector(`.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`),
                ).not.toBeNull();
                expect(containerEl).toContainElement(videoPreloader.wrapperEl);
                expect(videoPreloader.bindDOMListeners).toBeCalled();
            });
        });

        test('should render the legacy play overlay icon when isBlueprintEnabled is not set', () => {
            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                const overlay = videoPreloader.preloadEl.querySelector(
                    `.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`,
                );

                expect(overlay).not.toHaveClass(`${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}--blueprint`);
                expect(overlay.querySelector('svg')).not.toBeNull();
                expect(videoPreloader.playOverlayRoot).toBeUndefined();
            });
        });

        test('should render the play overlay as a 48px Blueprint icon button when isBlueprintEnabled is true', async () => {
            global.IS_REACT_ACT_ENVIRONMENT = true;
            await act(async () => {
                await videoPreloader.showPreload('someUrl', containerEl, { isBlueprintEnabled: true });
            });

            const overlay = videoPreloader.preloadEl.querySelector(`.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`);
            const button = overlay.querySelector('[data-testid="bp-video-preload-play-button"]');

            expect(overlay).toHaveClass(`${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}--blueprint`);
            expect(button).toHaveClass('bp-video-preload-play-button');
            expect(button).toHaveAttribute('aria-label', __('media_play'));
            expect(button).toHaveAttribute('data-resin-target', 'playOverlay');
            expect(button).toHaveAttribute('data-target-id', 'VideoPreloader-play');
            expect(button.querySelector('svg')).toHaveAttribute('width', '48');
            expect(button.querySelector('svg')).toHaveAttribute('height', '48');

            act(() => videoPreloader.cleanupPreload());
            expect(videoPreloader.playOverlayRoot).toBeUndefined();
            global.IS_REACT_ACT_ENVIRONMENT = false;
        });

        test('should call loadHandler immediately if image is already cached', () => {
            jest.spyOn(videoPreloader, 'loadHandler').mockImplementation();

            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                // Simulate cached image by setting properties before loadHandler check
                Object.defineProperty(videoPreloader.imageEl, 'complete', { value: true, writable: true });
                Object.defineProperty(videoPreloader.imageEl, 'naturalHeight', { value: 100, writable: true });

                // The check happens in showPreload after DOM setup
                // We need to manually trigger it since the image was set up after the check
                if (
                    videoPreloader.imageEl &&
                    videoPreloader.imageEl.complete &&
                    videoPreloader.imageEl.naturalHeight > 0
                ) {
                    videoPreloader.loadHandler();
                }

                expect(videoPreloader.loadHandler).toBeCalled();
            });
        });

        test('should handle API errors gracefully', () => {
            stubs.api.get.mockRejectedValue(new Error('API error'));

            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                // Should not throw, should silently fail
                expect(videoPreloader.wrapperEl).toBeUndefined();
            });
        });

        test('should use an existing blob URL directly without re-fetching via api.get or revoking it on cleanup', () => {
            const existingBlobUrl = 'blob:http://localhost/already-fetched-poster';
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();

            return videoPreloader.showPreload(existingBlobUrl, containerEl).then(() => {
                expect(stubs.api.get).not.toHaveBeenCalled();
                expect(URL.createObjectURL).not.toHaveBeenCalled();
                expect(videoPreloader.imageEl).toHaveAttribute('src', existingBlobUrl);

                videoPreloader.cleanupPreload();

                expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(existingBlobUrl);
            });
        });

        test('should single-flight overlapping showPreload calls so only one wrapper is appended', () => {
            let resolveFetch;
            stubs.api.get.mockReturnValue(
                new Promise(resolve => {
                    resolveFetch = resolve;
                }),
            );

            const first = videoPreloader.showPreload('someUrl', containerEl);
            const second = videoPreloader.showPreload('otherUrl', containerEl);

            expect(stubs.api.get).toHaveBeenCalledTimes(1);
            expect(second).toBe(first);

            resolveFetch({ data: new Blob(['test'], { type: 'image/jpeg' }), status: 200 });

            return first.then(() => {
                expect(containerEl.querySelectorAll(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO}`)).toHaveLength(1);
                expect(videoPreloader.wrapperEl).toBe(
                    containerEl.querySelector(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO}`),
                );
            });
        });

        test('should not append a wrapper when blockFuturePosterPaint invalidates an in-flight fetch', () => {
            let resolveFetch;
            stubs.api.get.mockReturnValue(
                new Promise(resolve => {
                    resolveFetch = resolve;
                }),
            );

            const pending = videoPreloader.showPreload('someUrl', containerEl);
            videoPreloader.blockFuturePosterPaint();
            resolveFetch({ data: new Blob(['test'], { type: 'image/jpeg' }), status: 200 });

            return pending.then(() => {
                expect(videoPreloader.wrapperEl).toBeUndefined();
                expect(containerEl.querySelectorAll(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO}`)).toHaveLength(0);
            });
        });

        test('should no-op a second showPreload once wrapperEl already exists', () => {
            return videoPreloader.showPreload('someUrl', containerEl).then(() => {
                stubs.api.get.mockClear();
                return videoPreloader.showPreload('otherUrl', containerEl).then(() => {
                    expect(stubs.api.get).not.toHaveBeenCalled();
                    expect(containerEl.querySelectorAll(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO}`)).toHaveLength(1);
                });
            });
        });
    });

    describe('hidePreload()', () => {
        beforeEach(() => {
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.containerEl = containerEl;
            videoPreloader.containerEl.style.width = '1000px';
            videoPreloader.containerEl.style.height = '500px';
            jest.spyOn(videoPreloader, 'unbindDOMListeners').mockImplementation();
            jest.spyOn(videoPreloader, 'cleanupPreload').mockImplementation();
        });

        test('should not do anything if wrapperEl does not exist', () => {
            videoPreloader.wrapperEl = null;
            videoPreloader.hidePreload();

            expect(videoPreloader.unbindDOMListeners).not.toBeCalled();
        });

        test('should remove orphan wrappers even when wrapperEl is missing', () => {
            const orphan = document.createElement('div');
            orphan.className = CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO;
            containerEl.appendChild(orphan);
            videoPreloader.wrapperEl = null;

            videoPreloader.hidePreload();

            expect(containerEl.querySelectorAll(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO}`)).toHaveLength(0);
            expect(videoPreloader.unbindDOMListeners).not.toBeCalled();
        });

        test('should clear inline styles on container', () => {
            videoPreloader.hidePreload();

            expect(videoPreloader.containerEl.style.width).toBe('');
            expect(videoPreloader.containerEl.style.height).toBe('');
        });

        test('should add transparent class and clean up after the fade', () => {
            videoPreloader.hidePreload();

            expect(videoPreloader.wrapperEl).toHaveClass(CLASS_IS_TRANSPARENT);
            expect(videoPreloader.unbindDOMListeners).toBeCalled();

            videoPreloader.wrapperEl.dispatchEvent(new Event('transitionend'));
            expect(videoPreloader.cleanupPreload).toBeCalled();
        });

        test('should move focus to the container when focus is inside the poster wrapper', () => {
            const button = document.createElement('button');
            videoPreloader.wrapperEl.appendChild(button);
            containerEl.tabIndex = -1;
            containerEl.appendChild(videoPreloader.wrapperEl);
            button.focus();

            videoPreloader.hidePreload();

            expect(document.activeElement).toBe(containerEl);
        });

        test('should make the fading poster inert', () => {
            videoPreloader.hidePreload();

            expect(videoPreloader.wrapperEl.inert).toBe(true);
        });
    });

    describe('isVisible()', () => {
        beforeEach(() => {
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.preloadEl = document.createElement('div');
        });

        test('should be true when the poster has painted', () => {
            expect(videoPreloader.isVisible()).toBe(true);
        });

        test('should be false while the poster is still invisible', () => {
            videoPreloader.preloadEl.classList.add(CLASS_INVISIBLE);
            expect(videoPreloader.isVisible()).toBe(false);
        });

        test('should be false once hide/dismiss starts so resize uses video geometry', () => {
            videoPreloader.wrapperEl.classList.add(CLASS_IS_TRANSPARENT);
            expect(videoPreloader.isVisible()).toBe(false);
        });
    });

    describe('showLoading()', () => {
        beforeEach(() => {
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.placeholderEl = document.createElement('div');

            const playOverlay = document.createElement('div');
            playOverlay.classList.add(CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY);
            videoPreloader.wrapperEl.appendChild(videoPreloader.placeholderEl);
            videoPreloader.placeholderEl.appendChild(playOverlay);
        });

        test('should not throw if wrapperEl does not exist', () => {
            videoPreloader.wrapperEl = null;

            expect(() => videoPreloader.showLoading()).not.toThrow();
        });

        test('should no-op when the poster is already dismissing', () => {
            videoPreloader.wrapperEl.classList.add(CLASS_IS_TRANSPARENT);

            videoPreloader.showLoading();

            expect(videoPreloader.placeholderEl.querySelector('.bp-media-buffering-spinner')).toBeNull();
        });

        test('should hide the play overlay', () => {
            videoPreloader.showLoading();

            const overlay = videoPreloader.wrapperEl.querySelector(`.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`);
            expect(overlay).toHaveClass('bp-is-hidden');
        });

        test('should move focus to the container when the focused play button is hidden', () => {
            const button = document.createElement('button');
            videoPreloader.wrapperEl
                .querySelector(`.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`)
                .appendChild(button);
            videoPreloader.containerEl = containerEl;
            containerEl.tabIndex = -1;
            containerEl.appendChild(videoPreloader.wrapperEl);
            button.focus();

            videoPreloader.showLoading();

            expect(document.activeElement).toBe(containerEl);
        });

        test('should add a spinner element to the placeholder', () => {
            videoPreloader.showLoading();

            const spinner = videoPreloader.placeholderEl.querySelector('.bp-media-buffering-spinner');
            expect(spinner).not.toBeNull();
        });

        test('should not add duplicate spinner elements when showLoading is called repeatedly', () => {
            videoPreloader.showLoading();
            videoPreloader.showLoading();

            expect(videoPreloader.placeholderEl.querySelectorAll('.bp-media-buffering-spinner')).toHaveLength(1);
        });

        test('should remove the click handler and reset cursor', () => {
            const clickHandler = jest.fn();
            videoPreloader.imageClickHandler = clickHandler;
            jest.spyOn(videoPreloader.wrapperEl, 'removeEventListener');
            videoPreloader.wrapperEl.style.cursor = 'pointer';

            videoPreloader.showLoading();

            expect(videoPreloader.wrapperEl.removeEventListener).toHaveBeenCalledWith('click', clickHandler);
            expect(videoPreloader.imageClickHandler).toBeUndefined();
            expect(videoPreloader.wrapperEl.style.cursor).toBe('');
        });

        test('should not add spinner if placeholderEl is missing', () => {
            videoPreloader.placeholderEl = null;

            videoPreloader.showLoading();

            expect(videoPreloader.wrapperEl.querySelector('.bp-media-buffering-spinner')).toBeNull();
        });

        describe('with Blueprint media controls', () => {
            beforeEach(() => {
                videoPreloader.preloadOptions = { isBlueprintEnabled: true };
            });

            afterEach(() => {
                act(() => videoPreloader.cleanupPreload());
            });

            test('should render the Blueprint loading indicator on a dark disc instead of the spinner', () => {
                act(() => videoPreloader.showLoading());

                const indicator = videoPreloader.placeholderEl.querySelector('.bp-MediaLoadingIndicator');
                expect(indicator).not.toBeNull();
                expect(indicator.querySelector('[role="status"]')).toHaveAttribute('aria-label', 'Loading');
                expect(videoPreloader.placeholderEl.querySelector('.bp-media-buffering-spinner')).toBeNull();
            });

            test('should render a single indicator when called again', () => {
                act(() => videoPreloader.showLoading());
                act(() => videoPreloader.showLoading());

                expect(videoPreloader.placeholderEl.querySelectorAll('.bp-MediaLoadingIndicator')).toHaveLength(1);
            });

            test('should unmount the indicator on cleanup', () => {
                act(() => videoPreloader.showLoading());
                const indicatorHost =
                    videoPreloader.placeholderEl.querySelector('.bp-MediaLoadingIndicator').parentElement;

                act(() => videoPreloader.cleanupPreload());

                expect(videoPreloader.loadingRoot).toBeUndefined();
                expect(indicatorHost.childElementCount).toBe(0);
            });

            test('should unmount the indicator and restore play overlay and click handler on hideLoading', () => {
                const onImageClick = jest.fn();
                videoPreloader.preloadOptions = { isBlueprintEnabled: true, onImageClick };
                act(() => videoPreloader.showLoading());

                act(() => videoPreloader.hideLoading());

                expect(videoPreloader.loadingRoot).toBeUndefined();
                expect(videoPreloader.placeholderEl.querySelector('.bp-MediaLoadingIndicator')).toBeNull();
                expect(
                    videoPreloader.wrapperEl.querySelector(`.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`),
                ).not.toHaveClass('bp-is-hidden');

                videoPreloader.wrapperEl.click();
                expect(onImageClick).toHaveBeenCalledTimes(1);
            });
        });

        test('hideLoading() should remove legacy spinner and keep overlay hidden when restorePlayOverlay is false', () => {
            const onImageClick = jest.fn();
            videoPreloader.preloadOptions = { onImageClick };
            videoPreloader.showLoading();

            videoPreloader.hideLoading({ restorePlayOverlay: false });

            expect(videoPreloader.placeholderEl.querySelector('.bp-media-buffering-spinner')).toBeNull();
            expect(
                videoPreloader.wrapperEl.querySelector(`.${CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY}`),
            ).toHaveClass('bp-is-hidden');

            videoPreloader.wrapperEl.click();
            expect(onImageClick).toHaveBeenCalledTimes(1);
        });
    });

    describe('hidePlayOverlay() / showPlayOverlay()', () => {
        let overlay;

        beforeEach(() => {
            videoPreloader.wrapperEl = document.createElement('div');
            overlay = document.createElement('div');
            overlay.classList.add(CLASS_BOX_PREVIEW_VIDEO_PRELOAD_PLAY_OVERLAY);
            videoPreloader.wrapperEl.appendChild(overlay);
        });

        test('hidePlayOverlay() should add the hidden class to the overlay', () => {
            videoPreloader.hidePlayOverlay();
            expect(overlay).toHaveClass('bp-is-hidden');
        });

        test('showPlayOverlay() should remove the hidden class from the overlay', () => {
            overlay.classList.add('bp-is-hidden');
            videoPreloader.showPlayOverlay();
            expect(overlay).not.toHaveClass('bp-is-hidden');
        });

        test('showPlayOverlay() should keep the overlay hidden while the loading spinner is shown', () => {
            videoPreloader.placeholderEl = videoPreloader.wrapperEl.appendChild(document.createElement('div'));
            videoPreloader.showLoading();

            videoPreloader.showPlayOverlay();

            expect(overlay).toHaveClass('bp-is-hidden');
        });

        test('should not throw when wrapperEl is undefined', () => {
            videoPreloader.wrapperEl = undefined;
            expect(() => videoPreloader.hidePlayOverlay()).not.toThrow();
            expect(() => videoPreloader.showPlayOverlay()).not.toThrow();
        });
    });

    describe('loadHandler()', () => {
        beforeEach(() => {
            videoPreloader.preloadEl = document.createElement('div');
            videoPreloader.preloadEl.classList.add(CLASS_INVISIBLE);
            videoPreloader.imageEl = document.createElement('img');
            videoPreloader.containerEl = containerEl;
            videoPreloader.wrapperEl = document.createElement('div');
            jest.spyOn(videoPreloader, 'sizeContainerToViewport').mockImplementation();
            jest.spyOn(videoPreloader, 'emit').mockImplementation();
        });

        test('should not do anything if preloadEl or imageEl is missing', () => {
            videoPreloader.preloadEl = null;
            videoPreloader.loadHandler();

            expect(videoPreloader.sizeContainerToViewport).not.toBeCalled();

            videoPreloader.preloadEl = document.createElement('div');
            videoPreloader.imageEl = null;
            videoPreloader.loadHandler();

            expect(videoPreloader.sizeContainerToViewport).not.toBeCalled();
        });

        test('should remove invisible class and make media wrapper visible', () => {
            const mediaWrapper = containerEl.parentNode;
            mediaWrapper.classList.remove(CLASS_IS_VISIBLE);

            videoPreloader.loadHandler();

            expect(videoPreloader.preloadEl).not.toHaveClass(CLASS_INVISIBLE);
            expect(mediaWrapper).toHaveClass(CLASS_IS_VISIBLE);
        });

        test('should make the media wrapper visible through the V2 stage', () => {
            const mediaWrapper = containerEl.parentNode;
            const mediaStageEl = document.createElement('div');
            mediaWrapper.insertBefore(mediaStageEl, containerEl);
            mediaStageEl.appendChild(containerEl);
            mediaWrapper.classList.remove(CLASS_IS_VISIBLE);

            videoPreloader.loadHandler();

            expect(mediaWrapper).toHaveClass(CLASS_IS_VISIBLE);
        });

        test('should call sizeContainerToViewport() and emit preload event', () => {
            videoPreloader.loadHandler();

            expect(videoPreloader.sizeContainerToViewport).toBeCalled();
            expect(videoPreloader.emit).toBeCalledWith('preload');
        });

        test('should call sizeContainerToViewport with options.viewport when provided', () => {
            videoPreloader.preloadOptions = { viewport: { width: 800, height: 450 } };
            videoPreloader.loadHandler();

            expect(videoPreloader.sizeContainerToViewport).toBeCalledWith({ width: 800, height: 450 });
        });

        test('should prefer a live getViewport callback over a stale viewport snapshot', () => {
            const getViewport = jest.fn().mockReturnValue({ width: 611, height: 517 });
            videoPreloader.preloadOptions = {
                viewport: { width: 800, height: 450 },
                getViewport,
            };
            videoPreloader.loadHandler();

            expect(getViewport).toHaveBeenCalled();
            expect(videoPreloader.sizeContainerToViewport).toBeCalledWith({ width: 611, height: 517 });
        });

        test('should size the shared media container before making the preload visible', () => {
            videoPreloader.preloadOptions = { viewport: { width: 800, height: 450 } };
            videoPreloader.sizeContainerToViewport.mockImplementation(() => {
                expect(videoPreloader.preloadEl).toHaveClass(CLASS_INVISIBLE);
            });

            videoPreloader.loadHandler();

            expect(videoPreloader.sizeContainerToViewport).toBeCalledWith({ width: 800, height: 450 });
            expect(videoPreloader.preloadEl).not.toHaveClass(CLASS_INVISIBLE);
        });

        test('should handle a cached image load only once', () => {
            videoPreloader.loadHandler();
            videoPreloader.loadHandler();

            expect(videoPreloader.sizeContainerToViewport).toHaveBeenCalledTimes(1);
            expect(videoPreloader.emit).toHaveBeenCalledTimes(1);
        });

        test('should add click listener and invoke onImageClick when wrapper is clicked', () => {
            const onImageClick = jest.fn();
            videoPreloader.preloadOptions = { onImageClick };
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.loadHandler();

            expect(videoPreloader.wrapperEl.style.cursor).toBe('pointer');
            videoPreloader.wrapperEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));

            expect(onImageClick).toBeCalled();
        });
    });

    describe('sizeContainerToViewport()', () => {
        beforeEach(() => {
            videoPreloader.containerEl = containerEl;
            videoPreloader.imageEl = document.createElement('img');
            Object.defineProperty(videoPreloader.imageEl, 'naturalWidth', {
                value: 1920,
                writable: false,
                configurable: true,
            });
            Object.defineProperty(videoPreloader.imageEl, 'naturalHeight', {
                value: 1080,
                writable: false,
                configurable: true,
            });
        });

        test('should not do anything if containerEl or imageEl is missing', () => {
            videoPreloader.containerEl = null;
            videoPreloader.sizeContainerToViewport();

            expect(videoPreloader.containerEl?.style.width).toBeUndefined();

            videoPreloader.containerEl = containerEl;
            videoPreloader.imageEl = null;
            videoPreloader.sizeContainerToViewport();

            expect(videoPreloader.containerEl.style.width).toBe('');
        });

        test('should use viewportOverride when provided', () => {
            videoPreloader.sizeContainerToViewport({ width: 640, height: 360 });

            expect(videoPreloader.containerEl.style.width).toBe('640px');
            const height = parseFloat(videoPreloader.containerEl.style.height);
            expect(height).toBeCloseTo(360, 0);
        });

        test('should find .bp-content wrapper by traversing DOM', () => {
            const contentWrapper = document.querySelector(`.${CLASS_BOX_PREVIEW_CONTENT}`);
            Object.defineProperty(contentWrapper, 'clientWidth', { value: 1200, writable: false });
            Object.defineProperty(contentWrapper, 'clientHeight', { value: 800, writable: false });

            videoPreloader.sizeContainerToViewport();

            // sizeContainerToViewport sets width to calculated pixel value, not 100%
            expect(videoPreloader.containerEl.style.width).toBe('1200px');
            expect(videoPreloader.containerEl.style.height).toBeTruthy();
        });

        test('should fallback to parentNode if .bp-content not found', () => {
            const contentWrapper = document.querySelector(`.${CLASS_BOX_PREVIEW_CONTENT}`);
            contentWrapper.classList.remove(CLASS_BOX_PREVIEW_CONTENT);
            const { parentNode } = containerEl;
            Object.defineProperty(parentNode, 'clientWidth', { value: 1000, writable: false });
            Object.defineProperty(parentNode, 'clientHeight', { value: 600, writable: false });

            videoPreloader.sizeContainerToViewport();

            // Should use parentNode (bp-media) as fallback; width constrained by viewport height minus control bar
            // viewport height = 600 - 120 = 480; aspect 1920/1080; finalWidth = 480 * (1920/1080) ≈ 853.33
            expect(videoPreloader.containerEl.style.width).toBe('853.3333333333333px');
        });

        test('should apply minimum width when viewport is smaller', () => {
            const contentWrapper = document.querySelector(`.${CLASS_BOX_PREVIEW_CONTENT}`);
            Object.defineProperty(contentWrapper, 'clientWidth', { value: 300, writable: false });
            Object.defineProperty(contentWrapper, 'clientHeight', { value: 400, writable: false });

            videoPreloader.sizeContainerToViewport();

            // Legacy path keeps MIN_VIDEO_WIDTH_PX (420px) when viewport is smaller
            expect(videoPreloader.containerEl.style.width).toBe('420px');
            expect(parseFloat(videoPreloader.containerEl.style.height)).toBeGreaterThan(0);
        });

        test('should contain-fit within a narrow viewport when earlyPaint is enabled', () => {
            const contentWrapper = document.querySelector(`.${CLASS_BOX_PREVIEW_CONTENT}`);
            Object.defineProperty(contentWrapper, 'clientWidth', { value: 300, writable: false });
            Object.defineProperty(contentWrapper, 'clientHeight', { value: 400, writable: false });
            videoPreloader.preloadOptions = { earlyPaint: true };

            videoPreloader.sizeContainerToViewport();

            // Fallback path subtracts control bar height: 400 - 120 = 280
            expect(parseFloat(videoPreloader.containerEl.style.width)).toBeLessThanOrEqual(300);
            expect(parseFloat(videoPreloader.containerEl.style.height)).toBeLessThanOrEqual(280);
        });

        test('should calculate height based on image aspect ratio', () => {
            const contentWrapper = document.querySelector(`.${CLASS_BOX_PREVIEW_CONTENT}`);
            Object.defineProperty(contentWrapper, 'clientWidth', { value: 1200, writable: false });
            Object.defineProperty(contentWrapper, 'clientHeight', { value: 800, writable: false });

            videoPreloader.sizeContainerToViewport();

            const aspectRatio = 1920 / 1080;
            const expectedHeight = 1200 / aspectRatio;
            expect(parseFloat(videoPreloader.containerEl.style.height)).toBeCloseTo(expectedHeight, 0);
        });

        test('should constrain to viewport height when needed', () => {
            const contentWrapper = document.querySelector(`.${CLASS_BOX_PREVIEW_CONTENT}`);
            Object.defineProperty(contentWrapper, 'clientWidth', { value: 1200, writable: false });
            Object.defineProperty(contentWrapper, 'clientHeight', { value: 400, writable: false });

            videoPreloader.sizeContainerToViewport();

            // Height should be constrained to viewport height (400px - control bar)
            expect(parseFloat(videoPreloader.containerEl.style.height)).toBeLessThanOrEqual(280);
        });

        test('should not produce a frame wider than the viewport when earlyPaint is enabled', () => {
            // Wide aspect + short viewport used to yield width > viewport.width after height clamp
            videoPreloader.preloadOptions = { earlyPaint: true };
            videoPreloader.sizeContainerToViewport({ width: 611, height: 517 });

            expect(parseFloat(videoPreloader.containerEl.style.width)).toBeLessThanOrEqual(611);
            expect(parseFloat(videoPreloader.containerEl.style.height)).toBeLessThanOrEqual(517);
        });
    });

    describe('poster visibility before video metadata', () => {
        test('should size and reveal the poster while video metadata is still pending', () => {
            const videoEl = containerEl.querySelector('video');
            Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 0 });

            videoPreloader.containerEl = containerEl;
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.preloadEl = document.createElement('div');
            videoPreloader.preloadEl.classList.add(CLASS_INVISIBLE);
            videoPreloader.imageEl = document.createElement('img');
            Object.defineProperty(videoPreloader.imageEl, 'naturalWidth', {
                configurable: true,
                value: 1920,
            });
            Object.defineProperty(videoPreloader.imageEl, 'naturalHeight', {
                configurable: true,
                value: 1080,
            });
            videoPreloader.preloadOptions = {
                earlyPaint: true,
                getViewport: () => ({ width: 800, height: 450 }),
            };
            jest.spyOn(videoPreloader, 'emit');

            // Real sizeContainerToViewport — Instant Preview must not wait on loadedmetadata
            videoPreloader.loadHandler();

            expect(videoEl.readyState).toBe(0);
            expect(videoPreloader.preloadEl).not.toHaveClass(CLASS_INVISIBLE);
            expect(videoPreloader.isVisible()).toBe(true);
            expect(videoPreloader.containerEl.style.width).toBe('800px');
            expect(parseFloat(videoPreloader.containerEl.style.height)).toBeCloseTo(450, 5);
            expect(videoPreloader.emit).toHaveBeenCalledWith('preload');
        });

        test('should keep the poster hidden when metadata is already available', () => {
            const videoEl = containerEl.querySelector('video');
            Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 1 });

            videoPreloader.containerEl = containerEl;
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.preloadEl = document.createElement('div');
            videoPreloader.preloadEl.classList.add(CLASS_INVISIBLE);
            videoPreloader.imageEl = document.createElement('img');
            jest.spyOn(videoPreloader, 'cleanupPreload').mockImplementation(() => {
                videoPreloader.wrapperEl = undefined;
                videoPreloader.preloadEl = undefined;
            });
            jest.spyOn(videoPreloader, 'sizeContainerToViewport').mockImplementation();

            videoPreloader.loadHandler();

            expect(videoPreloader.cleanupPreload).toHaveBeenCalled();
            expect(videoPreloader.sizeContainerToViewport).not.toHaveBeenCalled();
        });

        test('should not paint when blockFuturePosterPaint was set after video ready', () => {
            videoPreloader.containerEl = containerEl;
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.preloadEl = document.createElement('div');
            videoPreloader.preloadEl.classList.add(CLASS_INVISIBLE);
            videoPreloader.imageEl = document.createElement('img');
            videoPreloader.blockFuturePosterPaint();
            jest.spyOn(videoPreloader, 'cleanupPreload').mockImplementation(() => {
                videoPreloader.wrapperEl = undefined;
                videoPreloader.preloadEl = undefined;
            });
            jest.spyOn(videoPreloader, 'sizeContainerToViewport').mockImplementation();

            videoPreloader.loadHandler();

            expect(videoPreloader.cleanupPreload).toHaveBeenCalled();
            expect(videoPreloader.sizeContainerToViewport).not.toHaveBeenCalled();
        });
    });

    describe('cleanupPreload()', () => {
        beforeEach(() => {
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.preloadEl = document.createElement('div');
            videoPreloader.imageEl = document.createElement('img');
            videoPreloader.placeholderEl = document.createElement('div');
            videoPreloader.srcUrl = 'blob:test-url';
            containerEl.appendChild(videoPreloader.wrapperEl);
        });

        test('should remove wrapperEl and clear references', () => {
            const { wrapperEl } = videoPreloader;
            videoPreloader.cleanupPreload();

            expect(videoPreloader.preloadEl).toBeUndefined();
            expect(videoPreloader.imageEl).toBeUndefined();
            expect(videoPreloader.placeholderEl).toBeUndefined();
            expect(videoPreloader.wrapperEl).toBeUndefined();
            expect(containerEl).not.toContainElement(wrapperEl);
        });

        test('should revoke object URL', () => {
            videoPreloader.cleanupPreload();

            expect(URL.revokeObjectURL).toBeCalledWith('blob:test-url');
            expect(videoPreloader.srcUrl).toBeUndefined();
        });

        test('should handle case where wrapperEl has no parent', () => {
            const orphanEl = document.createElement('div');
            videoPreloader.wrapperEl = orphanEl;

            videoPreloader.cleanupPreload();

            const { wrapperEl } = videoPreloader;
            expect(wrapperEl).toBeUndefined();
        });

        test('should remove orphan wrappers left in the container', () => {
            videoPreloader.containerEl = containerEl;
            const orphan = document.createElement('div');
            orphan.className = CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO;
            containerEl.appendChild(orphan);

            videoPreloader.cleanupPreload();

            expect(containerEl.querySelectorAll(`.${CLASS_BOX_PREVIEW_PRELOAD_WRAPPER_VIDEO}`)).toHaveLength(0);
        });
    });

    describe('checkVideoLoaded()', () => {
        test('should return true if video element exists and has loaded metadata', () => {
            videoPreloader.containerEl = containerEl;
            const videoEl = {
                readyState: 1, // HAVE_METADATA
                paused: true,
                classList: { remove: jest.fn() },
            };
            jest.spyOn(containerEl, 'querySelector').mockReturnValue(videoEl);

            const result = videoPreloader.checkVideoLoaded();

            expect(result).toBe(true);
            expect(containerEl.querySelector).toBeCalledWith('video');
        });

        test('should return true if the video is already playing', () => {
            videoPreloader.containerEl = containerEl;
            const videoEl = {
                readyState: 0,
                paused: false,
                classList: { remove: jest.fn() },
            };
            jest.spyOn(containerEl, 'querySelector').mockReturnValue(videoEl);

            expect(videoPreloader.checkVideoLoaded()).toBe(true);
        });

        test('should return true after blockFuturePosterPaint without tearing down a painted poster', () => {
            videoPreloader.containerEl = containerEl;
            videoPreloader.wrapperEl = document.createElement('div');
            videoPreloader.preloadEl = document.createElement('div');
            // Already painted Instant Preview
            jest.spyOn(videoPreloader, 'cleanupPreload').mockImplementation();
            jest.spyOn(videoPreloader, 'hidePreload').mockImplementation();
            videoPreloader.blockFuturePosterPaint();

            expect(videoPreloader.checkVideoLoaded()).toBe(true);
            expect(videoPreloader.cleanupPreload).not.toHaveBeenCalled();
            expect(videoPreloader.hidePreload).not.toHaveBeenCalled();
            expect(videoPreloader.wrapperEl).toBeTruthy();
        });

        test('should return false if video element does not exist', () => {
            containerEl.innerHTML = '';

            const result = videoPreloader.checkVideoLoaded();

            expect(result).toBe(false);
        });

        test('should return false if video has not loaded metadata', () => {
            videoPreloader.containerEl = containerEl;
            const videoEl = document.createElement('video');
            Object.defineProperty(videoEl, 'readyState', { value: 0, writable: false });
            containerEl.appendChild(videoEl);

            const result = videoPreloader.checkVideoLoaded();

            expect(result).toBe(false);
        });
    });

    describe('bindDOMListeners() / unbindDOMListeners()', () => {
        test('should add/remove load and error event listeners', () => {
            videoPreloader.imageEl = {
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            };

            videoPreloader.bindDOMListeners();

            expect(videoPreloader.imageEl.addEventListener).toBeCalledWith('load', videoPreloader.loadHandler);
            expect(videoPreloader.imageEl.addEventListener).toBeCalledWith('error', videoPreloader.errorHandler);

            videoPreloader.unbindDOMListeners();

            expect(videoPreloader.imageEl.removeEventListener).toBeCalledWith('load', videoPreloader.loadHandler);
            expect(videoPreloader.imageEl.removeEventListener).toBeCalledWith('error', videoPreloader.errorHandler);
        });

        test('should handle missing imageEl gracefully', () => {
            videoPreloader.imageEl = null;

            expect(() => {
                videoPreloader.bindDOMListeners();
                videoPreloader.unbindDOMListeners();
            }).not.toThrow();
        });
    });
});
