import React from 'react';
import { createRoot } from 'react-dom/client';
import noop from 'lodash/noop';
import throttle from 'lodash/throttle';
import {
    ADVANCED_VIDEO_PLAYER,
    ANNOTATOR_EVENT,
    CLASS_DARK,
    CLASS_HIDDEN,
    CLASS_INVISIBLE,
    CLASS_IS_TRANSPARENT,
    DISCOVERABILITY_ATTRIBUTE,
    FULLSCREEN_IN_CONTROLS_BAR,
    VIDEO_FTUX_CURSOR_SEEN_KEY,
    CLASS_ANNOTATIONS_VIDEO_FTUX_CURSOR_SEEN,
    VIDEO_PLAYER_CONTROL_BAR_HEIGHT,
    MIN_VIDEO_WIDTH_PX,
    PRELOAD_REP_NAME,
    VIDEO_TIMESPAN_COMMENTS,
} from '../../constants';
import fullscreen from '../../Fullscreen';
import { VIEWER_EVENT } from '../../events';
import { AnnotationInput, AnnotationState } from '../../AnnotationControlsFSM';
import commentMarkerRange from '../controls/media/markers/helpers/commentMarkerRange';
import {
    EVENT_COMMENT_RANGE_DRAG_CREATE,
    EVENT_COMMENT_RANGE_DRAFT,
    EVENT_COMMENT_RANGE_DRAFT_CHANGE,
    EVENT_COMMENT_RANGE_DRAFT_CLEAR,
    EVENT_COMMENT_RANGE_DRAFT_DISMISS,
    isValidCommentRangeDraft,
} from '../controls/media/types';
import { ICON_PLAY_LARGE, ICON_FORWARD, ICON_BACKWARD } from '../../icons';
import BlueprintProviders from '../../BlueprintProviders';
import ControlsRoot from '../controls';
import MediaLoadingIndicator from '../controls/media/MediaLoadingIndicator';
import VideoPlaySeekOverlay from '../controls/media/VideoPlaySeekOverlay';
import MediaBaseViewer from './MediaBaseViewer';
import VideoPreloader from './VideoPreloader';
import fitFrameToViewport from './fitFrameToViewport';
import { isRangeCollapsed } from './waveform/range';
import { isWatermarked, getRepresentation } from '../../file';

const MOUSE_MOVE_TIMEOUT_IN_MILLIS = 1000;
// The loop timer runs on wall-clock time, so a playhead this close to the range end counts as there.
const COMMENT_RANGE_LOOP_END_TOLERANCE_SEC = 0.05;
const CLASS_PLAY_BUTTON = 'bp-media-play-button';
const CLASS_PLAY_CONTAINER = 'bp-media-overlay-play-container';
const CLASS_PLAY_CONTAINER_PLAY_BUTTON = 'bp-media-overlay-play-button';
const CLASS_SEEK_BUTTON = 'bp-media-overlay-seek-button';
const CLASS_PLAY_SEEK_OVERLAY = 'bp-VideoPlaySeekOverlay';
const SMALL_VIDEO_WIDTH_THRESHOLD = 580;
const SPINNER_HALF_SIZE = 40; // Half of the 80px spinner height (_mediaBase.scss and MediaLoadingIndicator.scss)
const VIDEO_ANNOTATIONS_ENABLED = 'videoAnnotations.enabled';
// How often to check whether the frame at a seeked position has loaded. Needed because a paused
// video often fires no event when that frame becomes ready, which would leave the poster up.
const SEEK_FRAME_POLL_MS = 250;
// How long a seek must take before the buffering spinner shows. Most seeks finish sooner, and
// showing the spinner right away would make it flash.
const SEEK_SPINNER_DELAY_MS = 200;
// Rates that repeated J or L presses step through. Further presses stay at the last rate.
const SHUTTLE_RATES = [2, 4, 8];
// Browsers can't play backward, so reverse scanning seeks back on this interval.
const REVERSE_SHUTTLE_TICK_MS = 100;

export const DISCOVERABILITY_STATES = [AnnotationState.DRAWING, AnnotationState.NONE, AnnotationState.REGION_TEMP];

class VideoBaseViewer extends MediaBaseViewer {
    videoAnnotationsEnabled = false;

    /** @property {VideoPreloader} - Video preloader instance */
    preloader;

    /** @property {HTMLElement} - Full-size padded stage around the shared V2 media frame */
    mediaStageEl;

    /** @property {string|null} - 'forward' or 'reverse' while J or L scanning is active */
    shuttleDirection = null;

    /** @property {number} - Scan speed multiplier, 0 when not scanning */
    shuttleRate = 0;

    /** @property {number} - Interval that seeks backward while scanning in reverse */
    reverseShuttleTimer = 0;

    /**
     * @inheritdoc
     */
    constructor(options) {
        super(options);

        // Bind context for handlers
        this.handleControlsHide = this.handleControlsHide.bind(this);
        this.handleControlsShow = this.handleControlsShow.bind(this);
        this.handlePlayRequest = this.handlePlayRequest.bind(this);
        this.handleSeekFrameReady = this.handleSeekFrameReady.bind(this);
        this.loadeddataHandler = this.loadeddataHandler.bind(this);
        this.pointerHandler = this.pointerHandler.bind(this);
        this.seekingHandler = this.seekingHandler.bind(this);
        this.stopWaitingForSeekFrame = this.stopWaitingForSeekFrame.bind(this);
        this.waitingHandler = this.waitingHandler.bind(this);
        this.playingHandler = this.playingHandler.bind(this);
        this.pauseHandler = this.pauseHandler.bind(this);
        this.resize = this.resize.bind(this);
        // Bind context for annotation callbacks
        this.applyCursorFtux = this.applyCursorFtux.bind(this);
        this.handleAnnotationColorChange = this.handleAnnotationColorChange.bind(this);
        this.handleAnnotationControlsClick = this.handleAnnotationControlsClick.bind(this);
        this.handleAnnotationCreateEvent = this.handleAnnotationCreateEvent.bind(this);
        this.scaleAnnotations = this.scaleAnnotations.bind(this);
        this.updateDiscoverabilityResinTag = this.updateDiscoverabilityResinTag.bind(this);
        this.annotationControlsFSM.subscribe(this.applyCursorFtux);
        this.annotationControlsFSM.subscribe(this.updateDiscoverabilityResinTag);
    }

    /**
     * @inheritdoc
     */
    setup() {
        if (this.isSetup) {
            return;
        }

        // Call super() to set up common layout
        super.setup();

        this.isVideoPlayerV2 = this.featureEnabled('videoPlayerV2.enabled') && this.supportsVideoPlayerV2();
        this.isVideoPosterEarlyPaint = this.isVideoPlayerV2 && this.featureEnabled('videoPosterEarlyPaint.enabled');
        this.isAdvancedVideoPlayer = this.isVideoPlayerV2 && this.featureEnabled(ADVANCED_VIDEO_PLAYER);
        this.isFullscreenInControlsBar = this.isVideoPlayerV2 && this.featureEnabled(FULLSCREEN_IN_CONTROLS_BAR);
        if (this.isVideoPlayerV2) {
            this.wrapperEl.classList.add('bp-media--v2');
            this.mediaContainerEl.classList.add('bp-media-container--v2');
            if (this.isVideoPosterEarlyPaint) {
                this.mediaStageEl = document.createElement('div');
                this.mediaStageEl.classList.add('bp-media-stage--v2');
                this.wrapperEl.insertBefore(this.mediaStageEl, this.mediaContainerEl);
                this.mediaStageEl.appendChild(this.mediaContainerEl);
            }
        }

        this.videoAnnotationsEnabled = this.featureEnabled(VIDEO_ANNOTATIONS_ENABLED);

        this.isNarrowVideo = false;
        this.userRequestedPlay = false;
        this.pendingSeekReveal = false;
        this.commentRangeDraft = null;
        this.commentRangeReadOnly = null;
        this.commentRangeLoopTimer = 0;
        this.hostSelectedMarkerId = null;
        this.hostSelectedMarkerSeq = null;
        this.isCommentRangeDragging = false;
        this.isCommentRangeTimestampActive = false;
        // Video element
        this.mediaEl = this.mediaContainerEl.appendChild(document.createElement('video'));
        this.mediaEl.setAttribute('preload', 'auto');
        // Prevents native iOS UI from taking over
        this.mediaEl.setAttribute('playsinline', '');

        if (!this.useReactControls()) {
            // Play button
            this.playButtonEl = this.mediaContainerEl.appendChild(document.createElement('button'));
            this.playButtonEl.classList.add(CLASS_PLAY_BUTTON);
            this.playButtonEl.classList.add(CLASS_HIDDEN);
            this.playButtonEl.setAttribute('type', 'button');
            this.playButtonEl.setAttribute('title', __('media_play'));
            this.playButtonEl.innerHTML = ICON_PLAY_LARGE;
        }

        // Buffering spinner
        this.bufferingSpinnerEl = this.mediaContainerEl.appendChild(document.createElement('div'));
        this.bufferingSpinnerEl.classList.add(CLASS_HIDDEN);
        // Shift up by half the control bar + half the spinner to visually center above the controls
        const spinnerMarginTop =
            this.useReactControls() && !this.isVideoControlsV2Enabled()
                ? `-${VIDEO_PLAYER_CONTROL_BAR_HEIGHT / 2 + SPINNER_HALF_SIZE}px`
                : undefined;
        if (this.isBlueprintMediaControlsEnabled()) {
            this.bufferingSpinnerRoot = createRoot(this.bufferingSpinnerEl);
            this.bufferingSpinnerRoot.render(<MediaLoadingIndicator style={{ marginTop: spinnerMarginTop }} />);
        } else {
            this.bufferingSpinnerEl.classList.add('bp-media-buffering-spinner');
            if (spinnerMarginTop) {
                this.bufferingSpinnerEl.style.marginTop = spinnerMarginTop;
            }
        }

        this.lowerLights();
    }

    /**
     * Whether this viewer supports the V2 video player structure.
     *
     * @return {boolean} true when V2 is supported
     */
    supportsVideoPlayerV2() {
        return true;
    }

    /**
     * Whether to render the V2 React controls. Separate from the V2 layout so a viewer
     * can keep its own stage and still use the V2 controls.
     *
     * @return {boolean} true when the V2 controls should render
     */
    isVideoControlsV2Enabled() {
        return this.isVideoPlayerV2;
    }

    /**
     * Loads a media source.
     *
     * @override
     * @return {Promise} Promise to load representations
     */
    load() {
        if (!this.preloader?.wrapperEl) {
            this.showPreload();
        }
        // A file-version switch is a clear, not a resync of the previous range.
        this.commentRangeDraft = null;
        this.commentRangeReadOnly = null;
        this.isCommentRangeDragging = false;
        this.isCommentRangeTimestampActive = false;
        this.clearCommentRangeLoopTimer();
        return super.load();
    }

    /**
     * Whether a preload poster is currently mounted and has not started fading out.
     *
     * @private
     * @return {boolean}
     */
    hasActivePreload() {
        return Boolean(this.preloader?.wrapperEl && !this.preloader.wrapperEl.classList.contains(CLASS_IS_TRANSPARENT));
    }

    /**
     * Whether the frame at the current position is decoded and, while playing, whether
     * playback can continue from it.
     *
     * @private
     * @return {boolean}
     */
    isSeekFrameReady() {
        if (!this.mediaEl) {
            return false;
        }
        const requiredState = this.mediaEl.paused
            ? HTMLMediaElement.HAVE_CURRENT_DATA
            : HTMLMediaElement.HAVE_FUTURE_DATA;
        return this.mediaEl.readyState >= requiredState;
    }

    /**
     * Shows the buffering spinner in place of the play button.
     *
     * @private
     * @return {void}
     */
    showSeekSpinner() {
        this.showBufferingSpinner();
        this.hidePlayButton();
    }

    /**
     * Stops waiting for a seek to load its target frame.
     *
     * @private
     * @return {void}
     */
    stopWaitingForSeekFrame() {
        if (this.mediaEl) {
            this.mediaEl.removeEventListener('loadeddata', this.handleSeekFrameReady);
            this.mediaEl.removeEventListener('canplay', this.handleSeekFrameReady);
            this.mediaEl.removeEventListener('error', this.stopWaitingForSeekFrame);
        }
        clearInterval(this.seekFramePollId);
        this.seekFramePollId = undefined;
        clearTimeout(this.seekSpinnerTimeoutId);
        this.seekSpinnerTimeoutId = undefined;
    }

    /**
     * Waits for a finished seek to load its target frame, showing the buffering spinner
     * unless the poster still covers the video.
     *
     * @private
     * @return {void}
     */
    waitForSeekFrame() {
        if (!this.mediaEl || this.mediaEl.seeking) {
            return;
        }

        if (this.isSeekFrameReady()) {
            this.handleSeekFrameReady();
            return;
        }

        if (!this.hasActivePreload()) {
            this.showSeekSpinner();
        }
        this.mediaEl.addEventListener('loadeddata', this.handleSeekFrameReady);
        this.mediaEl.addEventListener('canplay', this.handleSeekFrameReady);
        this.mediaEl.addEventListener('error', this.stopWaitingForSeekFrame);
        if (!this.seekFramePollId) {
            this.seekFramePollId = setInterval(this.handleSeekFrameReady, SEEK_FRAME_POLL_MS);
        }
    }

    /**
     * Ends a seek once its target frame is ready: dismisses the poster after a user seek
     * and hides the buffering spinner.
     *
     * @private
     * @return {void}
     */
    handleSeekFrameReady() {
        if (!this.mediaEl || this.mediaEl.seeking || !this.isSeekFrameReady()) {
            return;
        }

        this.stopWaitingForSeekFrame();
        if (this.pendingSeekReveal) {
            this.dismissPreload();
        }
        this.hideBufferingSpinner();
        if (this.mediaEl.paused) {
            this.showPlayButton();
        }
    }

    /**
     * Swaps the poster's play overlay for a spinner before a user seek, so the video is
     * never revealed before the target frame decodes.
     *
     * @private
     * @return {void}
     */
    preparePreloadForSeek() {
        if (!this.hasActivePreload()) {
            this.dismissPreload();
            return;
        }

        this.pendingSeekReveal = true;
        this.preloader.showLoading();
    }

    /**
     * Dismisses the poster after a user seek once the target frame is decoded, waiting if necessary.
     *
     * @private
     * @return {void}
     */
    completeSeekPreloadDismiss() {
        if (this.pendingSeekReveal) {
            this.waitForSeekFrame();
        }
    }

    /**
     * Dismisses the preload thumbnail if it is currently visible. Safe to call
     * multiple times — hidePreload() guards on wrapperEl internally.
     * Always reveals the video: the poster wrapper may already be gone after fade/cleanup
     * while mediaEl is still bp-is-invisible from showPreload().
     *
     * @private
     * @return {void}
     */
    dismissPreload() {
        this.pendingSeekReveal = false;
        const hasActivePoster = this.hasActivePreload();
        this.preloader?.blockFuturePosterPaint?.();
        if (hasActivePoster) {
            this.hidePreload();
        }
        this.mediaEl?.classList.remove(CLASS_INVISIBLE);
        // Avoid extra resize on no-op calls (e.g. play with no Instant Preview).
        if (hasActivePoster) {
            this.resize();
        }
    }

    /**
     * Reveals the frame at the new time for seeks after load (scrubber, skip, keyboard,
     * timestamped comments) and non-zero start times, dismissing the poster once it is decoded.
     *
     * @override
     * @param {number} time - Time in seconds
     * @return {void}
     */
    setMediaTime(time) {
        const revealsSeekFrame = (this.loaded || time > 0) && this.isValidTime(time);
        if (revealsSeekFrame) {
            this.preparePreloadForSeek();
        }
        super.setMediaTime(this.clampTimeToOpenCommentRange(time));
        this.scheduleCommentRangeLoopWrap();
        if (revealsSeekFrame) {
            this.completeSeekPreloadDismiss();
        }
    }

    /**
     * Shows the buffering spinner if a seek after the poster is gone takes noticeably long.
     *
     * @private
     * @return {void}
     */
    seekingHandler() {
        if (this.hasActivePreload() || this.seekSpinnerTimeoutId) {
            return;
        }

        this.seekSpinnerTimeoutId = setTimeout(() => {
            this.seekSpinnerTimeoutId = undefined;
            if (this.mediaEl?.seeking || !this.isSeekFrameReady()) {
                this.showSeekSpinner();
            }
        }, SEEK_SPINNER_DELAY_MS);
    }

    /**
     * Keeps the buffering spinner (or the poster after a user seek) up until the seeked frame is ready.
     *
     * @override
     * @return {void}
     */
    seekHandler() {
        super.seekHandler();
        this.waitForSeekFrame();
    }

    /**
     * Handles user request to play (image click or play button). Hides preload if visible and sets userRequestedPlay before toggling play.
     *
     * @return {void}
     */
    handlePlayRequest() {
        this.exitShuttle();
        this.preloader?.showLoading();
        this.userRequestedPlay = true;
        this.togglePlay();
    }

    /**
     * Attempts playback queued before metadata loaded, recovering the overlay if the browser rejects it
     * (for example, iOS Safari rejecting play() once the original tap gesture expires).
     *
     * @protected
     * @return {void}
     */
    resumeUserRequestedPlay() {
        const playPromise = this.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(err => this.handlePlayError(err, { forceRecover: true }));
        }
    }

    /**
     * Restores the preload play overlay and play button if play() rejects after load,
     * preventing the spinner from stranding the user with detached click handlers.
     *
     * @override
     * @param {Error} _err - Playback rejection reason
     * @param {Object} [options] - Recovery options
     * @param {boolean} [options.forceRecover] - Recover even before this.loaded flips true
     * @return {void}
     */
    handlePlayError(_err, { forceRecover = false } = {}) {
        if (this.isDestroyed()) {
            return;
        }
        // Keep the queued play intent and spinner while initial metadata is still loading.
        if (!forceRecover && !this.loaded && this.userRequestedPlay) {
            return;
        }
        this.userRequestedPlay = false;
        this.preloader?.hideLoading?.({ restorePlayOverlay: !this.playContainerEl });
        if (this.mediaEl?.paused) {
            this.showPlayButton();
        }
    }

    /**
     * Starts scanning in a direction, or speeds up a scan already going that way.
     * Switching direction starts again from the slowest rate.
     *
     * @param {string} direction - 'forward' or 'reverse'
     * @return {void}
     */
    shuttle(direction) {
        const isSameDirection = this.shuttleDirection === direction;
        const rateIndex = isSameDirection ? SHUTTLE_RATES.indexOf(this.shuttleRate) + 1 : 0;

        if (!isSameDirection) {
            this.stopReverseShuttle();
        }
        this.shuttleDirection = direction;
        this.shuttleRate = SHUTTLE_RATES[Math.min(rateIndex, SHUTTLE_RATES.length - 1)];

        if (direction === 'forward') {
            if (this.mediaEl.paused) {
                this.preloader?.showLoading();
                this.userRequestedPlay = true;
                this.play().catch(() => {
                    // A J or K press can pause before this play starts, which rejects it.
                    if (this.shuttleDirection === 'forward' && this.mediaEl?.paused) {
                        this.exitShuttle();
                    }
                });
            } else {
                this.handleRate();
            }
            return;
        }

        if (!this.mediaEl.paused) {
            this.pause(undefined, true);
        }
        this.handleRate();
        this.hidePlayButton();
        // Held keys repeat faster than the tick, so a running timer is kept rather than restarted.
        if (!this.reverseShuttleTimer) {
            this.reverseShuttleTickTime = Date.now();
            this.reverseShuttleTimer = window.setInterval(this.reverseShuttleTick, REVERSE_SHUTTLE_TICK_MS);
        }
    }

    /**
     * Seeks back by the time elapsed since the last seek at the scan rate. Skips a tick while the
     * previous seek is still loading so slow seeks don't pile up.
     *
     * @private
     * @return {void}
     */
    reverseShuttleTick = () => {
        if (!this.mediaEl || this.mediaEl.currentTime <= this.clampTimeToOpenCommentRange(0)) {
            this.exitShuttle();
            return;
        }

        if (this.mediaEl.seeking) {
            return;
        }

        const now = Date.now();
        const elapsedSeconds = (now - this.reverseShuttleTickTime) / 1000;
        this.reverseShuttleTickTime = now;
        this.quickSeek(-this.shuttleRate * elapsedSeconds);
    };

    /**
     * @private
     * @return {void}
     */
    stopReverseShuttle() {
        if (this.reverseShuttleTimer) {
            window.clearInterval(this.reverseShuttleTimer);
            this.reverseShuttleTimer = 0;
        }
    }

    /**
     * Stops scanning, leaving the video playing or paused as it was, at the speed from settings.
     *
     * @return {void}
     */
    exitShuttle() {
        if (!this.shuttleDirection) {
            return;
        }

        this.stopReverseShuttle();
        this.shuttleDirection = null;
        this.shuttleRate = 0;

        if (this.mediaEl) {
            this.handleRate();
            if (this.mediaEl.paused) {
                this.showPlayButton();
            }
        }
    }

    /**
     * Keeps the scan rate while scanning forward, which plays the video faster. The comment range
     * loop timer depends on the rate, so it's rescheduled either way.
     *
     * @override
     * @return {void}
     */
    handleRate() {
        if (this.shuttleDirection === 'forward') {
            this.mediaEl.playbackRate = this.shuttleRate;
            if (this.controls) {
                this.renderUI();
            }
        } else {
            super.handleRate();
        }

        this.scheduleCommentRangeLoopWrap();
    }

    /**
     * In Advanced Player, repeated J or L presses ramp the scan speed, and K stops any scan and pauses.
     * Otherwise J and L stay 10 second skips and K toggles play.
     *
     * @override
     * @param {string} key - Keydown key
     * @return {boolean} Consumed or not
     */
    handleKeydownReact(key) {
        if (this.isAdvancedVideoPlayer) {
            switch (key.toLowerCase()) {
                case 'j':
                    this.shuttle('reverse');
                    return true;
                case 'l':
                    this.shuttle('forward');
                    return true;
                case 'k':
                    this.exitShuttle();
                    this.pause(undefined, true);
                    return true;
                case '0':
                case 'home':
                    this.exitShuttle();
                    break;
                case 'end':
                    if (!Number.isFinite(this.mediaEl?.duration)) {
                        return false;
                    }
                    this.exitShuttle();
                    this.setMediaTime(this.mediaEl.duration);
                    this.renderUI();
                    return true;
                default:
                    break;
            }
        }

        return super.handleKeydownReact(key);
    }

    /**
     * @override
     * @param {number} time - Time in seconds
     * @return {void}
     */
    handleTimeupdateFromMediaControls(time) {
        this.exitShuttle();
        super.handleTimeupdateFromMediaControls(time);
    }

    /**
     * @override
     * @param {string} direction - 'forward' or 'back'
     * @return {void}
     */
    frameStep(direction) {
        this.exitShuttle();
        super.frameStep(direction);
    }

    /**
     * Keeps the play button hidden while scanning in reverse, which pauses the video between seeks.
     *
     * @override
     * @return {void}
     */
    showPlayButton() {
        if (this.shuttleDirection === 'reverse') {
            return;
        }

        super.showPlayButton();
    }

    /**
     * Shows a preload (thumbnail image) while the full video loads.
     *
     * @return {void}
     */
    showPreload() {
        const { file } = this.options;
        const isWatermarkedFile = isWatermarked(file);

        // Don't show preload for watermarked files
        if (isWatermarkedFile || !this.getViewerOption('preload')) {
            return;
        }

        const preloadRep = getRepresentation(file, PRELOAD_REP_NAME);
        if (!preloadRep || !this.isRepresentationReady(preloadRep)) {
            return;
        }

        if (!this.preloader) {
            this.preloader = new VideoPreloader({ api: this.api });
            this.preloader.once('preload', () => {
                this.emitFirstRenderMetric();
                this.emit(VIEWER_EVENT.default, { event: VIEWER_EVENT.preload, data: {} });

                // If the narrow play/seek cluster was already built, the thumbnail overlay is redundant.
                if (this.playContainerEl) {
                    this.preloader.hidePlayOverlay();
                }
            });
        }

        const { url_template: template } = preloadRep.content;
        const options = {
            isBlueprintEnabled: this.isBlueprintMediaControlsEnabled(),
            onImageClick: () => this.handlePlayRequest(),
            portalContainer: this.containerEl,
        };
        if (this.isVideoPosterEarlyPaint) {
            // Resolve viewport at paint time so sidebar/layout changes after showPreload
            // don't leave the poster sized to a stale, oversized box.
            options.getViewport = () => this.getVideoViewport();
            options.earlyPaint = true;
        } else if (this.wrapperEl) {
            const controlsHeight = this.useReactControls() ? VIDEO_PLAYER_CONTROL_BAR_HEIGHT : 0;
            options.viewport = {
                width: this.wrapperEl.clientWidth,
                height: this.wrapperEl.clientHeight - controlsHeight,
            };
        }

        const contentUrl = this.createContentUrlV2(template);
        if (this.preloadBlobUrl) {
            URL.revokeObjectURL(this.preloadBlobUrl);
        }
        this.fetchContentAsBlobUrl(contentUrl)
            .then(blobUrl => {
                if (this.isDestroyed()) {
                    URL.revokeObjectURL(blobUrl);
                    return;
                }
                this.preloadBlobUrl = blobUrl;
                this.preloader.showPreload(blobUrl, this.mediaContainerEl, options);
            })
            .catch(err => {
                // Poster is a non-critical first-frame enhancement.
                // Warn so prod 401s leave a breadcrumb in DevTools.
                console.warn('Video preload failed', err); // eslint-disable-line no-console
            });
        this.mediaEl.classList.add(CLASS_INVISIBLE);
    }

    /**
     * Cleans up the preload (thumbnail image). Should be called when video is loaded.
     *
     * @return {void}
     */
    hidePreload() {
        this.preloader?.hidePreload();
    }

    /**
     * Prefetches video viewer assets and optionally the JPG preload image so it is cached
     * before the user opens the preview (e.g. on hover or adjacent-file prefetch).
     *
     * @param {boolean} [options.assets] - Whether to prefetch static assets (handled by subclasses)
     * @param {boolean} [options.content] - Whether to prefetch rep content (handled by subclasses)
     * @param {boolean} [options.preload] - Whether to prefetch the JPG preload image
     * @return {void}
     */
    // eslint-disable-next-line no-unused-vars -- assets/content handled by subclasses
    prefetch({ assets = true, content = true, preload = false }) {
        if (!preload) {
            return;
        }
        const { file } = this.options;
        if (!file || isWatermarked(file)) {
            return;
        }
        const preloadRep = getRepresentation(file, PRELOAD_REP_NAME);
        if (!preloadRep || !this.isRepresentationReady(preloadRep) || !preloadRep.content?.url_template) {
            return;
        }
        const contentUrl = this.createContentUrlV2(preloadRep.content.url_template);
        this.api.get(contentUrl, { type: 'blob', headers: this.appendAuthHeader() }).catch(err => {
            console.warn('Video preload prefetch failed', err); // eslint-disable-line no-console
        });
    }

    buildPlayButtonWithSeekButtons() {
        if (this.isBlueprintMediaControlsEnabled()) {
            this.buildBlueprintPlaySeekOverlay();
            return;
        }

        this.playContainerEl = this.mediaContainerEl.appendChild(document.createElement('div'));
        this.playContainerEl.classList.add(CLASS_PLAY_CONTAINER);
        this.playContainerEl.classList.add(CLASS_HIDDEN);

        this.seekBackwardButtonEl = this.playContainerEl.appendChild(document.createElement('button'));
        this.seekBackwardButtonEl.classList.add(CLASS_SEEK_BUTTON);
        this.seekBackwardButtonEl.setAttribute('type', 'button');
        this.seekBackwardButtonEl.setAttribute('title', __('media_skip_backward'));
        this.seekBackwardButtonEl.innerHTML = ICON_BACKWARD;

        this.playButtonEl = this.playContainerEl.appendChild(document.createElement('button'));
        this.playButtonEl.classList.add(CLASS_PLAY_CONTAINER_PLAY_BUTTON);
        this.playButtonEl.setAttribute('type', 'button');
        this.playButtonEl.setAttribute('title', __('media_play'));
        this.playButtonEl.innerHTML = ICON_PLAY_LARGE;
        this.playButtonEl.addEventListener('click', this.handlePlayRequest);

        this.seekForwardButtonEl = this.playContainerEl.appendChild(document.createElement('button'));
        this.seekForwardButtonEl.classList.add(CLASS_SEEK_BUTTON);
        this.seekForwardButtonEl.setAttribute('type', 'button');
        this.seekForwardButtonEl.setAttribute('title', __('media_skip_forward'));
        this.seekForwardButtonEl.innerHTML = ICON_FORWARD;
        if (this.seekForwardButtonEl) {
            this.seekForwardButtonEl.addEventListener('click', () => this.movePlayback(true, 5));
        }
        if (this.seekBackwardButtonEl) {
            this.seekBackwardButtonEl.addEventListener('click', () => this.movePlayback(false, 5));
        }
    }

    /**
     * Renders the narrow-video play/seek cluster with Blueprint buttons. The container stays on
     * playContainerEl so the shared show/hide and narrow-width logic treats both versions the same.
     *
     * @private
     * @return {void}
     */
    buildBlueprintPlaySeekOverlay() {
        this.playContainerEl = this.mediaContainerEl.appendChild(document.createElement('div'));
        this.playContainerEl.classList.add(CLASS_PLAY_SEEK_OVERLAY);
        this.playContainerEl.classList.add(CLASS_HIDDEN);

        const handlePlay = () => {
            // The cluster hides once playback starts; keep focus in the player so Space still reaches it.
            if (this.playContainerEl?.contains(document.activeElement)) {
                this.mediaContainerEl.focus();
            }
            this.handlePlayRequest();
        };

        this.playSeekOverlayRoot = createRoot(this.playContainerEl);
        this.playSeekOverlayRoot.render(
            <BlueprintProviders container={this.containerEl}>
                <VideoPlaySeekOverlay movePlayback={this.movePlayback} onPlay={handlePlay} />
            </BlueprintProviders>,
        );
    }

    removePlayButtonWithSeekButtons() {
        if (this.playSeekOverlayRoot) {
            this.playSeekOverlayRoot.unmount();
            this.playSeekOverlayRoot = undefined;
        }

        if (this.playContainerEl) {
            if (this.seekForwardButtonEl) {
                this.seekForwardButtonEl.removeEventListener('click', () => this.movePlayback(true, 5));
                this.seekForwardButtonEl.remove();
                this.seekForwardButtonEl = null;
            }
            if (this.seekBackwardButtonEl) {
                this.seekBackwardButtonEl.removeEventListener('click', () => this.movePlayback(false, 5));
                this.seekBackwardButtonEl.remove();
                this.seekBackwardButtonEl = null;
            }
            if (this.playButtonEl) {
                this.playButtonEl.removeEventListener('click', this.handlePlayRequest);
                this.playButtonEl.remove();
                this.playButtonEl = null;
            }
            this.playContainerEl.remove();
            this.playContainerEl = null;
        }
    }

    /**
     * [destructor]
     *
     * @override
     * @return {void}
     */
    destroy() {
        if (this.preloadBlobUrl) {
            URL.revokeObjectURL(this.preloadBlobUrl);
            this.preloadBlobUrl = undefined;
        }

        // Stop in-flight Instant Preview from painting after navigate-away, and drop any poster DOM.
        this.preloader?.blockFuturePosterPaint?.();
        this.preloader?.cleanupPreload?.();

        this.stopWaitingForSeekFrame();
        this.stopReverseShuttle();
        this.clearCommentRangeLoopTimer();
        this.removeListener(EVENT_COMMENT_RANGE_DRAFT, this.handleCommentRangeDraft);
        this.removeListener(EVENT_COMMENT_RANGE_DRAFT_CLEAR, this.handleCommentRangeDraftClear);
        this.commentRangeDraft = null;
        this.commentRangeReadOnly = null;

        if (this.mediaEl) {
            this.mediaEl.removeEventListener('mousemove', this.mousemoveHandler);
            this.mediaEl.removeEventListener('click', this.pointerHandler);
            this.mediaEl.removeEventListener('touchstart', this.pointerHandler);
            this.mediaEl.removeEventListener('seeking', this.seekingHandler);
            this.mediaEl.removeEventListener('waiting', this.waitingHandler);
        }

        if (this.playButtonEl) {
            this.playButtonEl.removeEventListener('click', this.handlePlayRequest);
        }

        if (this.seekForwardButtonEl) {
            this.seekForwardButtonEl.removeEventListener('click', () => this.movePlayback(true, 5));
        }

        if (this.seekBackwardButtonEl) {
            this.seekBackwardButtonEl.removeEventListener('click', () => this.movePlayback(false, 5));
        }

        if (this.playSeekOverlayRoot) {
            this.playSeekOverlayRoot.unmount();
            this.playSeekOverlayRoot = undefined;
        }

        if (this.bufferingSpinnerRoot) {
            this.bufferingSpinnerRoot.unmount();
            this.bufferingSpinnerRoot = undefined;
        }
        this.bufferingSpinnerEl = null;

        super.destroy();
    }

    /**
     * Once the video has data: stop late Instant Preview painting, and reveal the
     * video element when no poster wrapper is covering it.
     *
     * @protected
     * @return {void}
     */
    syncInstantPreviewWithLoadedVideo() {
        this.preloader?.blockFuturePosterPaint?.();
        if (!this.preloader?.wrapperEl) {
            this.mediaEl?.classList.remove(CLASS_INVISIBLE);
        }
    }

    /**
     * Handler for meta data load for the media element.
     *
     * @override
     * @return {void}
     */
    loadeddataHandler() {
        super.loadeddataHandler();

        this.syncInstantPreviewWithLoadedVideo();
        this.showPlayButton();

        if (this.userRequestedPlay) {
            this.resumeUserRequestedPlay();
        }

        if (this.mediaControls) {
            this.mediaControls.show();
        } else if (this.controls && this.controls.controlsLayer) {
            this.showAndHideReactControls();
        }
    }

    showAndHideReactControls(retries = 10) {
        if (this.controls?.controlsLayer?.show && this.controls.controlsLayer.show !== noop) {
            this.controls.controlsLayer.show();
            this.controls.controlsLayer.hide(); // Show controls briefly after content loads
        } else if (retries > 0) {
            setTimeout(() => this.showAndHideReactControls(retries - 1), 100);
        }
    }

    /**
     * @inheritdoc
     */
    loadUI() {
        super.loadUI();
    }

    /**
     * @inheritdoc
     */
    loadUIReact() {
        super.loadUIReact();

        // For the V2 controls, mount on the wrapper (above the media container)
        // so their width is constrained by the viewport rather than the video
        const controlsContainerEl = this.isVideoControlsV2Enabled() ? this.wrapperEl : this.mediaContainerEl;

        this.controls = new ControlsRoot({
            className: 'bp-VideoControlsRoot',
            containerEl: controlsContainerEl,
            fileId: this.options.file.id,
            isBlueprintEnabled: this.isBlueprintEnabled(),
            onHide: this.handleControlsHide,
            onShow: this.handleControlsShow,
        });
        this.addListener('annotator_create', () => this.renderUI());
        this.addListener('comment_markers', this.handleCommentMarkersUpdated);
        if (this.isCommentRangeEnabled()) {
            this.addListener(EVENT_COMMENT_RANGE_DRAFT, this.handleCommentRangeDraft);
            this.addListener(EVENT_COMMENT_RANGE_DRAFT_CLEAR, this.handleCommentRangeDraftClear);
        }
        this.renderUI();
    }

    /**
     * Handler for a pointer event on the media element.
     *
     * @param  {Event} event pointer event, either touch or mouse
     * @return {void}
     */
    pointerHandler(event) {
        if (event.type === 'touchstart') {
            // Prevents the subsequent 'click' from also firing (which would double-toggle play)
            event.preventDefault();

            if (this.mediaControls) {
                // Legacy controls: tap shows/hides the control bar rather than toggling playback
                event.stopPropagation();
                this.mediaControls.toggle();
            } else {
                // React controls: tap toggles play/pause, matching click behavior.
                // Do not stopPropagation so ControlsRoot can still show the control bar.
                this.handlePlayRequest();
            }
        } else if (event.type === 'click') {
            this.handlePlayRequest();
        }
    }

    /**
     * Handler for play state
     *
     * @override
     * @return {void}
     */
    playingHandler() {
        if (this.shuttleDirection === 'reverse') {
            this.exitShuttle();
        }
        // A playing event can arrive mid-seek or before the seeked frame loads. Let the seek wait reveal the video.
        if (!this.mediaEl?.seeking && !this.seekFramePollId) {
            this.stopWaitingForSeekFrame();
            this.dismissPreload();
            this.hideBufferingSpinner();
        }
        super.playingHandler();
        this.hidePlayButton();
        this.scheduleCommentRangeLoopWrap();
    }

    /**
     * Handler for pause state
     *
     * @override
     * @return {void}
     */
    pauseHandler() {
        // Forward scanning plays the video, so a pause from anywhere else (the end, a frame step) ends it
        if (this.shuttleDirection === 'forward') {
            this.exitShuttle();
        }
        super.pauseHandler();
        if (this.seekFramePollId || this.mediaEl?.seeking) {
            // Still seeking. handleSeekFrameReady() swaps the spinner back for the play button.
            return;
        }
        this.showPlayButton();
        this.hideLoadingIcon();
        this.hideBufferingSpinner();
    }

    /**
     * Shows the loading indicator.
     *
     * @private
     * @return {void}
     */
    waitingHandler() {
        // Skip while seeking. seekingHandler() shows the spinner after a short delay so quick seeks don't flash it.
        if (!this.containerEl || this.mediaEl?.seeking) return;

        this.showBufferingSpinner();
        this.hidePlayButton();
    }

    showBufferingSpinner() {
        if (this.bufferingSpinnerEl) {
            this.bufferingSpinnerEl.classList.remove(CLASS_HIDDEN);
        }
    }

    hideBufferingSpinner() {
        if (this.bufferingSpinnerEl) {
            this.bufferingSpinnerEl.classList.add(CLASS_HIDDEN);
        }
    }

    /**
     * Adds event listeners to the media controls.
     * Makes changes to the media element.
     *
     * @override
     * @return {void}
     */
    addEventListenersForMediaControls() {
        super.addEventListenersForMediaControls();

        /* istanbul ignore next */
        this.mediaControls.on('togglefullscreen', () => {
            this.toggleFullscreen();
        });
    }

    /**
     * Adds event listeners to the media element.
     * Makes changes to the media controls.
     *
     * @override
     * @return {void}
     */
    addEventListenersForMediaElement() {
        super.addEventListenersForMediaElement();

        /* istanbul ignore next */
        this.mousemoveHandler = throttle(() => {
            if (this.mediaControls) {
                this.mediaControls.show();
            }
        }, MOUSE_MOVE_TIMEOUT_IN_MILLIS);

        this.mediaEl.addEventListener('mousemove', this.mousemoveHandler);

        if (this.hasTouch) {
            this.mediaEl.addEventListener('touchstart', this.pointerHandler);
        }

        this.mediaEl.addEventListener('click', this.pointerHandler);
        this.mediaEl.addEventListener('seeking', this.seekingHandler);
        this.mediaEl.addEventListener('waiting', this.waitingHandler);

        if (this.playButtonEl) {
            this.playButtonEl.addEventListener('click', this.handlePlayRequest);
        }
    }

    /**
     * Shows the player's buffering indicator in place of the page-level crawler when Blueprint media
     * controls are on, so quality and track switches use the same loading state as buffering.
     *
     * @override
     * @return {void}
     */
    showLoadingIcon() {
        if (!this.isBlueprintMediaControlsEnabled()) {
            super.showLoadingIcon();
            return;
        }

        if (this.containerEl && this.mediaEl && !this.mediaEl.paused && !this.mediaEl.ended) {
            this.showBufferingSpinner();
            this.hidePlayButton();
        }
    }

    /**
     * @override
     * @return {void}
     */
    hideLoadingIcon() {
        super.hideLoadingIcon();

        // Leave the spinner up mid-seek. handleSeekFrameReady() hides it once the frame is ready.
        if (this.isBlueprintMediaControlsEnabled() && !this.mediaEl?.seeking) {
            this.hideBufferingSpinner();
        }
    }

    /**
     * Resizes the video to be of fixed dimensions.
     * Should work in most common scenarios.
     *
     * @return {void}
     */
    resize() {
        // Reset any prior set widths and heights
        // V1 only modifies widths: Chrome can't set a height larger than the current videoHeight
        this.mediaEl.style.width = '';
        if (this.isVideoPosterEarlyPaint) {
            this.mediaEl.style.height = '';
        }
        if (this.mediaContainerEl) {
            this.mediaContainerEl.style.width = '';
            this.mediaContainerEl.style.height = '';
        }

        this.setVideoDimensions();

        // Handle time scrubber resize
        if (this.mediaControls) {
            this.mediaControls.resizeTimeScrubber();
        }

        if (this.annotator) {
            this.scaleAnnotations(this.mediaEl.style.width, this.mediaEl.style.height);
        }
        this.handleNarrowVideoUI();

        super.resize();
    }

    /**
     * Returns the usable V2 stage content box (inside padding).
     *
     * Prefer the stage element's box over the wrapper: the stage is what actually
     * clips/centers the shared media frame. V2 controls are position:absolute overlays
     * and do not consume flex space, so do not reserve control-bar height here.
     *
     * @private
     * @return {Object} viewport width and height
     */
    getVideoViewport() {
        if (!this.mediaStageEl) {
            return {
                height: Math.max(0, this.wrapperEl.clientHeight),
                width: Math.max(0, this.wrapperEl.clientWidth),
            };
        }

        const stageStyle = window.getComputedStyle(this.mediaStageEl);
        const horizontalPadding =
            (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0);
        const verticalPadding = (parseFloat(stageStyle.paddingTop) || 0) + (parseFloat(stageStyle.paddingBottom) || 0);

        return {
            width: Math.max(0, this.mediaStageEl.clientWidth - horizontalPadding),
            height: Math.max(0, this.mediaStageEl.clientHeight - verticalPadding),
        };
    }

    /**
     * Applies width/height to the shared V2 media frame (container + video element).
     *
     * @private
     * @param {number} width
     * @param {number} height
     * @return {void}
     */
    applySharedMediaFrame(width, height) {
        this.mediaEl.style.width = `${width}px`;
        this.mediaEl.style.height = `${height}px`;
        this.mediaContainerEl.style.width = `${width}px`;
        this.mediaContainerEl.style.height = `${height}px`;
    }

    /**
     * Calculates and applies video dimensions based on viewport constraints.
     * Handles three cases: video fits in viewport, fullscreen mode, or overflow.
     *
     * @private
     * @return {void}
     */
    setVideoDimensions() {
        let width = this.videoWidth || 0;
        let height = this.videoHeight || 0;
        const controlsHeight = this.useReactControls() ? VIDEO_PLAYER_CONTROL_BAR_HEIGHT : 0;
        const viewport = this.isVideoPosterEarlyPaint
            ? this.getVideoViewport()
            : {
                  height: this.wrapperEl.clientHeight - controlsHeight,
                  width: this.wrapperEl.clientWidth,
              };

        // Early-paint V2: one contain-fit into the stage for poster and video so Instant Preview
        // and playback share the same frame (V2 controls overlay and do not change the stage).
        if (this.isVideoPosterEarlyPaint) {
            if (this.preloader?.isVisible()) {
                this.preloader.sizeContainerToViewport(viewport);
                this.mediaEl.style.width = this.mediaContainerEl.style.width;
                this.mediaEl.style.height = this.mediaContainerEl.style.height;
                return;
            }

            const aspectRatio = this.aspect || width / (height || 1) || 1;
            const frame = fitFrameToViewport(aspectRatio, viewport);
            this.applySharedMediaFrame(frame.width, frame.height);
            return;
        }

        // We need the width to be atleast wide enough for the controls
        // to not overflow and fit properly
        if (width < MIN_VIDEO_WIDTH_PX) {
            width = MIN_VIDEO_WIDTH_PX;
            height = width / this.aspect;
        }
        if (!fullscreen.isFullscreen(this.containerEl) && width <= viewport.width && height <= viewport.height) {
            // Case 1: The video ends up fitting within the viewport of preview
            // For this case, just set the video player dimensions to match the
            // actual video's dimenstions.
            if (this.aspect >= 1) {
                this.mediaEl.style.width = `${width}px`;
            } else {
                this.mediaEl.style.width = `${height * this.aspect}px`;
            }
        } else {
            // Case 2: The video is now in fullscreen and needs to be scaled
            // Case 3: The video overflows the viewport of preview
            // For this case, try fitting in the video by reducing
            // either its width or its height.

            // If video were to be stretched vertically, then figure out by how much and if that causes the width to overflow
            const percentIncreaseInHeightToFitViewport = (viewport.height - height) / height;
            const newWidthIfHeightUsed = width + width * percentIncreaseInHeightToFitViewport;

            // If video were to be stretched horizontally, then figure out how much and if that causes the height to overflow
            const percentIncreaseInWidthToFitViewport = (viewport.width - width) / width;
            const newHeightIfWidthUsed = height + height * percentIncreaseInWidthToFitViewport;

            // One of the two cases will end up fitting
            if (newHeightIfWidthUsed <= viewport.height) {
                this.mediaEl.style.width = `${viewport.width}px`;
            } else if (newWidthIfHeightUsed <= viewport.width) {
                this.mediaEl.style.width = `${viewport.height * this.aspect}px`;
            }
        }

        if (this.mediaContainerEl && this.mediaEl.style.width) {
            this.mediaContainerEl.style.width = this.mediaEl.style.width;
        }

        // Legacy V2: let the padded container fill the stage; size Instant Preview to the video box.
        if (this.isVideoPlayerV2) {
            this.mediaContainerEl.style.width = '';

            if (this.preloader?.wrapperEl && this.mediaEl.style.width) {
                const videoWidth = parseInt(this.mediaEl.style.width, 10);
                const videoHeight = videoWidth / this.aspect;
                this.preloader.wrapperEl.style.width = `${videoWidth}px`;
                this.preloader.wrapperEl.style.height = `${videoHeight}px`;
                this.preloader.wrapperEl.style.left = '50%';
                this.preloader.wrapperEl.style.top = '50%';
                this.preloader.wrapperEl.style.transform = 'translate(-50%, -50%)';
            }
        }
    }

    /**
     * Handles play button visibility for narrow videos.
     * Shows/hides play button with seek buttons based on video width.
     *
     * @private
     * @return {void}
     */
    handleNarrowVideoUI() {
        if (this.useReactControls()) {
            const widthNumber = this.isVideoControlsV2Enabled()
                ? this.wrapperEl.clientWidth
                : parseInt(this.mediaEl.style.width, 10);

            if (!Number.isNaN(widthNumber)) {
                // check if play and seek buttons exist in the dom
                if (this.playContainerEl && widthNumber >= SMALL_VIDEO_WIDTH_THRESHOLD) {
                    this.isNarrowVideo = false;
                    this.removePlayButtonWithSeekButtons();
                    this.preloader?.showPlayOverlay();
                    this.renderUI();
                } else if (!this.playContainerEl && widthNumber < SMALL_VIDEO_WIDTH_THRESHOLD) {
                    this.buildPlayButtonWithSeekButtons();
                    this.preloader?.hidePlayOverlay();
                    this.isNarrowVideo = true;
                    this.renderUI();
                }
            }
        }
    }

    /**
     * Function to tell preview if navigation arrows
     * should be shown and won't intefere with viewer
     *
     * @protected
     * @return {boolean} true if arrows should be shown
     */
    allowNavigationArrows() {
        return !this.mediaControls || !this.mediaControls.isSettingsVisible();
    }

    /**
     * Darkens the background of preview.
     * Good for having high contrast videos.
     *
     * @protected
     * @return {void}
     */
    lowerLights() {
        if (this.rootEl) {
            this.rootEl.classList.add(CLASS_DARK);
        }
    }

    /**
     * Auto-play was prevented, try muted play
     *
     * @override
     */
    handleAutoplayFail = () => {
        this.setVolume(0);
        this.play().catch(this.pause);
    };

    handleFullscreenEnter() {
        super.handleFullscreenEnter();

        if (this.controls?.controlsLayer?.reset) {
            this.controls.controlsLayer.reset();
            this.showAndHideReactControls();
        }
    }

    handleControlsHide = () => {
        this.mediaContainerEl.classList.remove('bp-media-controls-is-visible');
    };

    handleControlsShow = () => {
        this.mediaContainerEl.classList.add('bp-media-controls-is-visible');
    };

    /**
     * Hides the create region cursor popup for a document
     *
     * @protected
     * @return {void}
     */
    applyCursorFtux() {
        if (!this.containerEl || this.annotationControlsFSM.getState() !== AnnotationState.REGION) {
            return;
        }

        if (this.cache.get(VIDEO_FTUX_CURSOR_SEEN_KEY)) {
            this.containerEl.classList.add(CLASS_ANNOTATIONS_VIDEO_FTUX_CURSOR_SEEN);
        } else {
            this.cache.set(VIDEO_FTUX_CURSOR_SEEN_KEY, true, true);
        }
    }

    handleAnnotationColorChange(color) {
        if (this.annotator) {
            this.annotationModule.setColor(color);
            this.annotator.emit(ANNOTATOR_EVENT.setColor, color);
        }
        this.renderUI();
    }

    /**
     * Handler for annotation controls button click event.
     *
     * @private
     * @param {AnnotationMode} mode one of annotation modes
     * @return {void}
     */
    handleAnnotationControlsClick({ mode }) {
        if (this.annotator) {
            this.mediaEl.pause();
            const nextMode = this.annotationControlsFSM.transition(AnnotationInput.CLICK, mode);

            this.annotator.toggleAnnotationMode(nextMode);

            this.processAnnotationModeChange(nextMode);
        }
    }

    initAnnotations() {
        super.initAnnotations();

        if (this.areNewAnnotationsEnabled() && this.annotator) {
            this.annotator.addListener('annotations_create', this.handleAnnotationCreateEvent);
        }
    }

    handleCommentMarkersUpdated = (markers = []) => {
        this.commentMarkers = markers;

        if (this.isCommentRangeEnabled()) {
            // A new pick, or the same comment picked again, shows its span. Hosts often echo markers
            // without isSelected, so the span stays until that comment is gone.
            const selected = markers.find(marker => marker.isSelected);
            const selectionSeq = Number.isFinite(selected?.selectionSeq) ? selected.selectionSeq : null;
            if (
                selected &&
                (selected.id !== this.hostSelectedMarkerId ||
                    (selectionSeq != null && selectionSeq !== this.hostSelectedMarkerSeq))
            ) {
                this.hostSelectedMarkerId = selected.id;
                this.hostSelectedMarkerSeq = selectionSeq;
                this.showCommentRangeReadOnly(selected);
            } else if (
                !selected &&
                this.hostSelectedMarkerId &&
                !markers.some(marker => marker.id === this.hostSelectedMarkerId)
            ) {
                this.hostSelectedMarkerId = null;
                this.hostSelectedMarkerSeq = null;
                this.commentRangeReadOnly = null;
                this.syncCommentRangeLoop();
            }
        }

        this.renderUI();
    };

    scaleAnnotations(width, height) {
        if (!width && !height) {
            return;
        }
        const scale = width ? width / this.videoWidth : height / this.videoHeight;
        this.emit('scale', {
            scale,
            rotationAngle: this.rotationAngle,
        });
    }

    updateDiscoverabilityResinTag() {
        if (!this.containerEl) {
            return;
        }

        const controlsState = this.annotationControlsFSM.getState();
        const isDiscoverable = DISCOVERABILITY_STATES.includes(controlsState);
        const isUsingDiscoverability = this.options.enableAnnotationsDiscoverability && isDiscoverable;

        // For tracking purposes, set property to true when the annotation controls are in a state
        // in which the default discoverability experience is enabled
        this.containerEl.setAttribute(DISCOVERABILITY_ATTRIBUTE, isUsingDiscoverability);
    }

    handleAnnotationCreateEvent({ annotation: { id } = {}, meta: { status } = {} }) {
        if (status !== 'success') {
            return;
        }

        if (this.annotator) {
            this.annotator.emit('annotations_active_set', id);
        }
    }

    /**
     * Timespan comments draw on the V2 scrubber only, behind their own feature flag.
     *
     * @return {boolean}
     */
    isCommentRangeEnabled() {
        return (
            this.featureEnabled(VIDEO_TIMESPAN_COMMENTS) && this.useReactControls() && this.isVideoControlsV2Enabled()
        );
    }

    /**
     * Only an explicit `can_comment` shows Comment.
     *
     * @return {boolean}
     */
    getCanCreateComment() {
        return this.options?.file?.permissions?.can_comment ?? false;
    }

    /**
     * Range props for the V2 controls. Empty when timespan comments are off.
     *
     * @protected
     * @return {Object}
     */
    getCommentRangeProps() {
        if (!this.isCommentRangeEnabled()) {
            return {};
        }
        const canComment = this.getCanCreateComment();
        // Before the first play the poster is up and the playhead is parked at 0, so wait for a play or seek.
        const hasStarted = this.userRequestedPlay || this.mediaEl?.currentTime > 0;
        return {
            commentRangeDraft: this.commentRangeDraft,
            commentRangeReadOnly: this.commentRangeReadOnly,
            hasCommentRanges: true,
            onCommentRangeChange: this.handleCommentRangeChange,
            onCommentRangeClear: this.handleCommentRangeClear,
            onCommentRangeDragChange: this.handleCommentRangeDragChange,
            onCommentRangeDragCreate: canComment ? this.handleCommentRangeDragCreate : undefined,
            onPlayheadComment: canComment && hasStarted ? this.handlePlayheadComment : undefined,
        };
    }

    /**
     * Show a selected comment's span. A point comment clears any span on screen.
     *
     * @param {Object} marker - comment marker
     * @return {void}
     */
    showCommentRangeReadOnly(marker) {
        this.clearOpenCommentRangeDraft();
        this.commentRangeReadOnly = commentMarkerRange(marker);
        this.syncCommentRangeLoop();
    }

    /**
     * Seconds of the span that confines playback, or null when collapsed / absent.
     * A composer draft wins over a viewed comment range.
     *
     * @return {{endSec: number, startSec: number}|null}
     */
    getOpenCommentRangeSeconds() {
        const source = this.commentRangeDraft != null ? this.commentRangeDraft : this.commentRangeReadOnly;
        if (isRangeCollapsed(source) || !Number.isFinite(source.startMs) || !Number.isFinite(source.endMs)) {
            return null;
        }
        return { endSec: source.endMs / 1000, startSec: source.startMs / 1000 };
    }

    /**
     * Drop an open composer draft. A collapsed timestamp and a viewed range are left alone.
     *
     * @return {boolean} whether an open draft was cleared
     */
    clearOpenCommentRangeDraft() {
        if (!this.commentRangeDraft || this.commentRangeDraft.endMs == null) {
            return false;
        }
        const notifyHost = this.isCommentRangeTimestampActive;
        this.commentRangeDraft = null;
        this.isCommentRangeTimestampActive = false;
        if (notifyHost) {
            this.emit(EVENT_COMMENT_RANGE_DRAFT_DISMISS);
        }
        return true;
    }

    /**
     * Keep a seek inside the open range.
     *
     * @param {number} time - Time in seconds
     * @return {number}
     */
    clampTimeToOpenCommentRange(time) {
        const range = this.getOpenCommentRangeSeconds();
        if (!range || !Number.isFinite(time)) {
            return time;
        }
        return Math.min(Math.max(time, range.startSec), range.endSec);
    }

    clearCommentRangeLoopTimer() {
        if (this.commentRangeLoopTimer) {
            window.clearTimeout(this.commentRangeLoopTimer);
            this.commentRangeLoopTimer = 0;
        }
    }

    /**
     * Wrap to the range start when playback reaches its end. A timer instead of timeupdate,
     * which fires too rarely to stop on the end. Recalculated after play, seek, rate change, or a resize.
     *
     * @param {boolean} [force] - schedule even if the element still reports paused
     * @return {void}
     */
    scheduleCommentRangeLoopWrap(force = false) {
        this.clearCommentRangeLoopTimer();
        const range = this.getOpenCommentRangeSeconds();
        if (!range || !this.mediaEl || (!force && this.mediaEl.paused)) {
            return;
        }
        const rate = this.mediaEl.playbackRate > 0 ? this.mediaEl.playbackRate : 1;
        const remainingSec = range.endSec - this.mediaEl.currentTime;
        this.commentRangeLoopTimer = window.setTimeout(
            () => {
                this.commentRangeLoopTimer = 0;
                const openRange = this.getOpenCommentRangeSeconds();
                if (!openRange || !this.mediaEl || this.mediaEl.paused) {
                    return;
                }
                // A rebuffer stalls the playhead while the timer keeps running, so wait for the end again.
                if (this.mediaEl.currentTime < openRange.endSec - COMMENT_RANGE_LOOP_END_TOLERANCE_SEC) {
                    this.scheduleCommentRangeLoopWrap();
                    return;
                }
                if (this.mediaEl.currentTime !== openRange.startSec) {
                    this.mediaEl.currentTime = openRange.startSec;
                }
                this.scheduleCommentRangeLoopWrap();
            },
            Math.max(0, (remainingSec / rate) * 1000),
        );
    }

    /**
     * Match the playback loop to the range after it arrives, resizes, or clears.
     * A playhead outside [start, end) jumps to start.
     *
     * @return {void}
     */
    syncCommentRangeLoop() {
        this.clearCommentRangeLoopTimer();
        const range = this.getOpenCommentRangeSeconds();
        if (!range || !this.mediaEl || this.mediaEl.paused) {
            return;
        }
        const { currentTime } = this.mediaEl;
        if (currentTime < range.startSec || currentTime >= range.endSec) {
            this.mediaEl.currentTime = range.startSec;
        }
        this.scheduleCommentRangeLoopWrap();
    }

    /**
     * Play. An open range loops: keep the playhead when it is inside, otherwise start
     * from the range start. Does not use play(start, end), which pauses at end.
     *
     * @inheritdoc
     */
    play(...args) {
        const range = this.getOpenCommentRangeSeconds();
        if (!range || !this.mediaEl) {
            // Spread so an argument-less call stays argument-less; super.play() skips
            // playback when it is handed an explicit undefined start.
            return super.play(...args);
        }

        // A range end rounded past the duration must still treat the ended playhead as outside,
        // or play() on the ended element rewinds to 0 instead of the range start.
        const { duration } = this.mediaEl;
        const endSec = Number.isFinite(duration) ? Math.min(range.endSec, duration) : range.endSec;
        const requested = Number.isFinite(args[0]) ? args[0] : this.mediaEl.currentTime;
        const next = requested >= range.startSec && requested < endSec ? requested : range.startSec;
        if (this.mediaEl.currentTime !== next) {
            this.mediaEl.currentTime = next;
        }
        const playPromise = super.play();
        this.scheduleCommentRangeLoopWrap(true);
        return playPromise;
    }

    /**
     * A range that ends at the end of the file wraps instead of stopping.
     *
     * @inheritdoc
     */
    mediaendHandler() {
        if (this.getOpenCommentRangeSeconds()) {
            this.play().catch(noop);
            return;
        }
        super.mediaendHandler();
    }

    /**
     * Sidebar → viewer: the timestamp toggle is on, at this point or span.
     *
     * @param {Object} draft - `{ startMs, endMs }`, with `endMs: null` for a point
     * @return {void}
     */
    handleCommentRangeDraft = draft => {
        if (this.isCommentRangeDragging || !isValidCommentRangeDraft(draft)) {
            return;
        }
        // Checking the toggle sends the playhead. A span drawn first stays and becomes the timestamp value.
        const local = this.commentRangeDraft;
        if (local && !isRangeCollapsed(local) && draft.endMs == null) {
            if (!this.isCommentRangeTimestampActive) {
                this.isCommentRangeTimestampActive = true;
                this.emit(EVENT_COMMENT_RANGE_DRAFT_CHANGE, { endMs: local.endMs, startMs: local.startMs });
            }
            this.syncCommentRangeLoop();
            this.renderUI();
            return;
        }
        this.isCommentRangeTimestampActive = true;
        this.commentRangeReadOnly = null;
        this.commentRangeDraft = { endMs: draft.endMs == null ? null : draft.endMs, startMs: draft.startMs };
        this.syncCommentRangeLoop();
        this.renderUI();
    };

    handleCommentRangeDraftClear = () => {
        this.commentRangeDraft = null;
        this.isCommentRangeDragging = false;
        this.isCommentRangeTimestampActive = false;
        this.syncCommentRangeLoop();
        this.renderUI();
    };

    /**
     * A handle drag finished. Tell the sidebar when the toggle is already on.
     *
     * @param {Object} range - `{ startMs, endMs }`
     * @return {void}
     */
    handleCommentRangeChange = range => {
        if (
            !range ||
            !Number.isFinite(range.startMs) ||
            !Number.isFinite(range.endMs) ||
            range.endMs <= range.startMs
        ) {
            return;
        }
        this.commentRangeDraft = { endMs: range.endMs, startMs: range.startMs };
        if (this.isCommentRangeTimestampActive) {
            this.emit(EVENT_COMMENT_RANGE_DRAFT_CHANGE, { endMs: range.endMs, startMs: range.startMs });
        }
        this.syncCommentRangeLoop();
        this.renderUI();
    };

    /**
     * Comment on the open range: the sidebar opens Activity and adopts the span.
     *
     * @return {void}
     */
    handleCommentRangeDragCreate = () => {
        const draft = this.commentRangeDraft;
        if (!this.getCanCreateComment() || !draft || isRangeCollapsed(draft)) {
            return;
        }
        this.isCommentRangeTimestampActive = true;
        this.emit(EVENT_COMMENT_RANGE_DRAG_CREATE, { endMs: draft.endMs, startMs: draft.startMs });
    };

    /**
     * Comment at the paused playhead. The playhead becomes a point draft whose handles
     * drag out into a span.
     *
     * @return {void}
     */
    handlePlayheadComment = () => {
        const timeSec = this.mediaEl?.currentTime;
        if (!this.getCanCreateComment() || !Number.isFinite(timeSec) || timeSec < 0) {
            return;
        }
        if (this.commentRangeDraft && !isRangeCollapsed(this.commentRangeDraft)) {
            return;
        }

        const startMs = Math.floor(timeSec * 1000);
        this.isCommentRangeTimestampActive = true;
        this.commentRangeReadOnly = null;
        this.commentRangeDraft = { endMs: null, startMs };
        this.syncCommentRangeLoop();
        this.emit(EVENT_COMMENT_RANGE_DRAG_CREATE, { startMs });
        this.renderUI();
    };

    handleCommentRangeDragChange = isDragging => {
        this.isCommentRangeDragging = !!isDragging;
    };

    handleCommentRangeClear = () => {
        const clearedDraftRange = this.clearOpenCommentRangeDraft();
        const clearedReadOnlyRange = this.commentRangeReadOnly != null;
        this.commentRangeReadOnly = null;
        if (!clearedDraftRange && !clearedReadOnlyRange) {
            return;
        }
        this.syncCommentRangeLoop();
        this.renderUI();
    };

    handleCommentMarkerClick = marker => {
        let { time } = marker;
        if (this.isCommentRangeEnabled()) {
            this.hostSelectedMarkerId = marker.id;
            this.showCommentRangeReadOnly(marker);
        }
        if (this.mediaEl) {
            const { duration } = this.mediaEl;
            if (Number.isFinite(duration)) {
                time = Math.min(time, duration);
            }
            this.mediaEl.pause();
            this.setMediaTime(time);
        }
        if (marker.type === 'annotation' && this.annotator) {
            this.annotator.emit('annotations_active_set', marker.id);
        }
        this.emit('comment_marker_select', { id: marker.id, time });
        this.renderUI();
    };

    /**
     * Handles the 'scrolltoannotation' event and calls the annotator scroll method
     * @param {string | Object} event - Annotation Event
     * @param {string} event.id - Annotation Id
     * @return {void}
     */
    handleScrollToAnnotation(event) {
        const beforeTime = this.mediaEl?.currentTime;
        const data = event && event.id ? event.id : event;
        const defaultLocaton = event?.target?.location?.value;
        this.annotator.scrollToAnnotation(data, defaultLocaton);
        if (this.mediaEl && (this.mediaEl.seeking || this.mediaEl.currentTime !== beforeTime)) {
            this.preparePreloadForSeek();
            this.completeSeekPreloadDismiss();
        }
    }
}

export default VideoBaseViewer;
