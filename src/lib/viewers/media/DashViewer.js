import React from 'react';
import { createRoot } from 'react-dom/client';
import {
    AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES,
    MEDIA_STATIC_ASSETS_VERSION,
    PRELOAD_REP_NAME,
    STATUS_ERROR,
    STATUS_NONE,
    STATUS_PENDING,
    STATUS_SUCCESS,
    SUBTITLES_OFF,
    USE_FILMSTRIP_V2,
    VIDEO_PLAYER_V2,
} from '../../constants';
import { ERROR_CODE, MEDIA_METRIC, MEDIA_METRIC_EVENTS, VIEWER_EVENT } from '../../events';
import Browser from '../../Browser';
import { getFeatureConfig } from '../../featureChecking';
import { getRepresentation } from '../../file';
import getLanguageName from '../../lang';
import PreviewError from '../../PreviewError';

import Timer from '../../Timer';
import { appendAuthParamsV2, appendQueryParams, getProp } from '../../util';
import './Dash.scss';
import { getVideoFps, isFpsAvailable } from './videoFps';
import { Guide } from '../controls/media/MediaSettingsMenuGuides';
import { TimeFormat } from '../controls/media/TimestampControl';
import VideoControls from './VideoControls';
import VideoControlsV2 from './VideoControlsV2';
import VideoGuidesOverlay from '../controls/media/VideoGuidesOverlay';
import VideoBaseViewer from './VideoBaseViewer';
import PrefetchedFrameVideo from './PrefetchedFrameVideo';
import VideoSeekPreview from './VideoSeekPreview';
import FilmstripV2Loader, { FILMSTRIP_V2_METRIC, FILMSTRIP_V2_REP, isConstrainedConnection } from './filmstripV2';
import { getBufferedAhead, isTimeBuffered } from '../controls/media/utils';
import { clearPrefetchedSegments, prefetchSegmentsAt } from './DashSegmentPrefetcher';

const CSS_CLASS_DASH = 'bp-media-dash';
const CSS_CLASS_HD = 'bp-media-controls-is-hd';
const SEGMENT_SIZE = 5;
const MAX_BUFFER = SEGMENT_SIZE * 12; // 60 sec
// Keeps recently watched video around so scrubbing back stays instant. Shaka's default is 30 sec;
// 60 sec behind plus 60 sec ahead keeps high-bitrate HD within browser SourceBuffer quotas.
const BUFFER_BEHIND = SEGMENT_SIZE * 12;
// iOS ManagedMediaSource enforces tighter SourceBuffer memory quotas than desktop MSE.
const isIOSOrIPadOS = () =>
    Browser.isIOS() ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);

const IOS_MAX_BUFFER = SEGMENT_SIZE * 4; // 20 sec
const IOS_BUFFER_BEHIND = SEGMENT_SIZE * 4; // 20 sec
// Fetch the next segments in parallel. Each segment request has high fixed latency, so fetching
// them one after another makes playback stall again shortly after a seek.
const SEGMENT_PREFETCH_LIMIT = 2;
const MANIFEST = 'manifest.mpd';
const MANIFEST_MIME_TYPE = 'application/dash+xml';
const MEDIA_ERR_ABORTED = 1;
const DEFAULT_VIDEO_WIDTH_PX = 854;
const DEFAULT_VIDEO_HEIGHT_PX = 480;
const SHAKA_CODE_ERROR_RECOVERABLE = 1;
const ARROW_SHIFT_SKIP_SEC = 10;
const ARROW_SHIFT_STEP_FRAMES = 5;
const VIDEO_SEEK_IMPROVEMENTS_ENABLED = 'videoSeekImprovements.enabled';
const SEEK_PREVIEW_SPINNER_DELAY_MS = 1000;
// Debounce so a moving pointer prefetches only where it stops
const PREFETCH_DELAY_MS = 100;
// Metrics that record the scrubber size, to judge how many frames per second a scrubber can show
const FILMSTRIP_V2_SIZED_METRICS = [FILMSTRIP_V2_METRIC.hovered, FILMSTRIP_V2_METRIC.manifestLoaded];
// Optional feature config that tunes the loader: maxDecodedBytes, preloadConcurrency and preloadMaxSheets
const FILMSTRIP_V2_FEATURE = 'useFilmstripV2';
// Sheets preload only while this much video is buffered ahead, so they never compete with playback
const FILMSTRIP_V2_PRELOAD_BUFFER_S = 10;
// Two sheets at once only when the measured bandwidth is this many times the video's bitrate
const FILMSTRIP_V2_FAST_BANDWIDTH_RATIO = 4;
const FILMSTRIP_V2_FAST_PRELOAD_CONCURRENCY = 2;
const FILMSTRIP_V2_PRELOAD_EVENTS = ['progress', 'seeked', 'seeking', 'timeupdate', 'waiting'];

/**
 * Reads a representation's status state the way RepStatus.getStatus does, without throwing when it has neither
 * status nor temp_status
 *
 * @param {Object} [representation] - Representation object
 * @return {string|undefined} status state
 */
const getRepState = representation =>
    typeof representation?.status === 'object' ? representation.status?.state : representation?.temp_status?.state;

class DashViewer extends VideoBaseViewer {
    /** @property {Object} - shakaExtern.TextDisplayer that displays auto-generated captions, if available */
    autoCaptionDisplayer;

    /** @property {Array<Object>} - Array of audio tracks for the video */
    audioTracks = [];

    /** @property {number} - Frequency of filmstrip frame images */
    filmstripInterval;

    /** @property {Object} - Status of the filmstrip representation */
    filmstripStatus;

    /** @property {Object} - Status of the extracted_text (transcription) representation */
    transcriptionStatus;

    /** @property {string} - URL for the filmstrip image */
    filmstripUrl;

    /** @property {Promise|undefined} - Pending filmstrip load, set once loading starts */
    filmstripPromise;

    /** @property {FilmstripV2Loader|undefined} - Loads filmstrip_v2 sheets, set once loading starts */
    filmstripV2Loader;

    /** @property {number|undefined} - Configured preload concurrency, which replaces the bandwidth rule */
    filmstripV2PreloadConcurrency;

    /** @property {boolean} - Whether playback events are re-checking the filmstrip_v2 preload */
    isFilmstripV2PreloadBound = false;

    /** @property {boolean} - Whether the legacy filmstrip is loading or loaded */
    hasLegacyFilmstrip = false;

    /** @property {boolean} - Whether a legacy filmstrip fallback attempt failed */
    hasLegacyFilmstripFailed = false;

    /** @property {boolean} - Whether a filmstrip_v2 upgrade is waiting for an active scrub preview to finish */
    hasPendingFilmstripV2Upgrade = false;

    /** @property {RepStatus|undefined} - RepStatus for the legacy filmstrip, if started */
    legacyFilmstripStatus;

    /** @property {boolean} - Whether the legacy filmstrip replaced filmstrip_v2 for the rest of the session */
    isLegacyFilmstripFallback = false;

    /** @property {number|undefined} - Width of the V2 scrubber in CSS pixels, once it has rendered */
    scrubberWidth;

    /** @property {VideoSeekPreview|undefined} - Shows the filmstrip frame until the seek target paints */
    seekPreview;

    /** @property {number|undefined} - Pending timeout that adds the spinner to a slow seek preview */
    seekPreviewSpinnerTimeoutId;

    /** @property {number|undefined} - Pending hover or scrub prefetch */
    prefetchTimeoutId;

    /** @property {PrefetchedFrameVideo|undefined} - Hidden video that shows real frames from prefetched segments */
    frameVideo;

    /** @property {number|undefined} - Scrub time to show in the controls while the preview covers an unbuffered target */
    scrubTime;

    /** @property {boolean} - Whether playback resumes once the scrubber is released */
    shouldResumeAfterScrub = false;

    /** @property {string} - ID of the selected audio track */
    selectedAudioTrack;

    /** @property {string} - Video playback quality */
    selectedQuality = 'sd';

    /** @property {string} - ID of the selected text track */
    selectedSubtitle = SUBTITLES_OFF;

    /** @property {Array<Object>} - Array of text tracks for the video */
    textTracks = [];

    /**
     * @inheritdoc
     */
    constructor(options) {
        super(options);

        this.api = options.api;
        // Bind context for callbacks
        this.adaptationHandler = this.adaptationHandler.bind(this);
        this.getBandwidthInterval = this.getBandwidthInterval.bind(this);
        this.handleAudioTrack = this.handleAudioTrack.bind(this);
        this.handleBuffering = this.handleBuffering.bind(this);
        this.handleMediaError = this.handleMediaError.bind(this);
        this.handleQuality = this.handleQuality.bind(this);
        this.handleScrubberResize = this.handleScrubberResize.bind(this);
        this.handleScrub = this.handleScrub.bind(this);
        this.handleScrubEnd = this.handleScrubEnd.bind(this);
        this.handleScrubStart = this.handleScrubStart.bind(this);
        this.handleSubtitle = this.handleSubtitle.bind(this);
        this.loadeddataHandler = this.loadeddataHandler.bind(this);
        this.requestFilter = this.requestFilter.bind(this);
        this.restartPlayback = this.restartPlayback.bind(this);
        this.schedulePrefetchAt = this.schedulePrefetchAt.bind(this);
        this.setAudioTrack = this.setAudioTrack.bind(this);
        this.setQuality = this.setQuality.bind(this);
        this.setSubtitle = this.setSubtitle.bind(this);
        this.shakaErrorHandler = this.shakaErrorHandler.bind(this);
        this.toggleSubtitles = this.toggleSubtitles.bind(this);
        this.updateFilmstripV2Preload = this.updateFilmstripV2Preload.bind(this);
        this.frameStep = this.frameStep.bind(this);
        this.movePlayback = this.movePlayback.bind(this);
        this.updateExperiences = this.updateExperiences.bind(this);
    }

    /**
     * @inheritdoc
     */
    setup() {
        if (this.isSetup) {
            return;
        }

        // Call super() first to set up common layout
        super.setup();

        // stats
        this.bandwidthHistory = [];
        this.switchHistory = [];

        // tracks
        this.hdVideoId = -1;
        this.sdVideoId = -1;
        this.textTracks = []; // Must be sorted by representation id
        this.audioTracks = [];

        // dash specific class
        this.wrapperEl.classList.add(CSS_CLASS_DASH);
    }

    /**
     * [destructor]
     *
     * @override
     * @emits bandwidthHistory
     * @emits switchHistory
     * @return {void}
     */
    destroy() {
        // Log bandwidth history
        this.emit('bandwidthhistory', this.bandwidthHistory);
        this.emit('switchhistory', this.switchHistory);

        // Stop polling for filmstrip
        if (this.filmstripStatus) {
            this.filmstripStatus.destroy();
        }

        clearTimeout(this.seekPreviewSpinnerTimeoutId);
        clearTimeout(this.prefetchTimeoutId);
        clearPrefetchedSegments();

        if (this.frameVideo) {
            this.frameVideo.destroy();
            this.frameVideo = undefined;
        }

        if (this.seekPreview) {
            this.seekPreview.destroy();
            this.seekPreview = undefined;
        }

        // Release blob: URL allocated for the filmstrip
        if (this.filmstripUrl && this.filmstripUrl.startsWith('blob:')) {
            URL.revokeObjectURL(this.filmstripUrl);
        }

        if (this.filmstripV2Loader) {
            this.unbindFilmstripV2Preload();
            this.filmstripV2Loader.destroy();
            this.filmstripV2Loader = undefined;
        }

        if (this.transcriptionStatus) {
            this.transcriptionStatus.destroy();
        }

        clearInterval(this.statsIntervalId);
        if (this.mediaEl) {
            this.mediaEl.removeEventListener('error', this.handleMediaError);
        }
        if (this.player) {
            this.player.destroy();
            this.player = undefined;
        }
        if (this.mediaControls) {
            this.mediaControls.removeListener('qualitychange', this.handleQuality);
            this.mediaControls.removeListener('subtitlechange', this.handleSubtitle);
            this.mediaControls.removeListener('audiochange', this.handleAudioTrack);
        }
        if (this.guidesRoot) {
            this.guidesRoot.unmount();
            this.guidesRoot = undefined;
        }
        if (this.guidesEl && this.guidesEl.parentNode) {
            this.guidesEl.parentNode.removeChild(this.guidesEl);
            this.guidesEl = undefined;
        }
        this.removeStats();
        super.destroy();
    }

    /**
     * Loads a media source.
     *
     * @override
     * @return {Promise}
     */
    load() {
        const rep = this.options.representation;
        if (rep && rep.representation === PRELOAD_REP_NAME) {
            this.showPreload();
            return Promise.resolve();
        }
        if (!this.preloader?.wrapperEl && !this.preloader?.showPreloadPromise) this.showPreload();
        this.mediaUrl = this.options.representation.content.url_template;
        this.watermarkCacheBust = Date.now();

        this.addEventListenersForMediaLoad();

        if (isIOSOrIPadOS() && this.mediaEl) {
            // Shaka v4.16.21 silently drops VIDEO_ERROR (3016) on WebKit, so listen directly.
            this.mediaEl.addEventListener('error', this.handleMediaError);
        }

        return Promise.all([this.loadAssets(this.getJSAssets()), this.getRepStatus().getPromise()])
            .then(() => {
                this.loadDashPlayer();
                this.handleAssetAndRepLoad();
                this.resetLoadTimeout();
            })
            .catch(this.handleAssetError);
    }

    /**
     * Prefetches assets for dash and optionally the JPG preload image (via super).
     *
     * @param {boolean} [options.assets] - Whether or not to prefetch static assets
     * @param {boolean} [options.content] - Whether or not to prefetch rep content
     * @param {boolean} [options.preload] - Whether or not to prefetch JPG preload image
     * @return {void}
     */
    prefetch({ assets = true, content = true, preload = false }) {
        super.prefetch({ assets, content, preload });

        if (assets) {
            this.prefetchAssets(this.getJSAssets());
        }

        const { representation } = this.options;
        if (content && this.isRepresentationReady(representation)) {
            const template = representation.content.url_template;
            const contentUrl = this.createContentUrlV2(template, MANIFEST);
            this.api.get(contentUrl, { type: 'document', headers: this.appendAuthHeader() });
        }
    }

    /**
     * Returns shaka player assets.
     * Overriden by Video360.js
     *
     * @protected
     * @return {void}
     */
    getJSAssets() {
        return [`third-party/media/${MEDIA_STATIC_ASSETS_VERSION}/shaka-player.compiled.js`];
    }

    /**
     * Creates a new shaka player
     *
     * @private
     * @see {@link http://shaka-player-demo.appspot.com/docs/api/tutorial-network-and-buffering-config.html} for networking
     * @return {void}
     */
    loadDashPlayer() {
        /* global shaka */
        // Polyfill
        shaka.polyfill.installAll();
        const isIOS = isIOSOrIPadOS();
        this.adapting = true;
        this.player = new shaka.Player(this.mediaEl);
        this.player.addEventListener('adaptation', this.adaptationHandler);
        this.player.addEventListener('error', this.shakaErrorHandler);
        this.player.addEventListener('buffering', this.handleBuffering);
        this.player.configure({
            abr: {
                enabled: isIOS,
            },
            streaming: {
                ...(this.isSeekPreviewEnabled() && {
                    bufferBehind: BUFFER_BEHIND,
                    segmentPrefetchLimit: SEGMENT_PREFETCH_LIMIT,
                }),
                ...(isIOS && {
                    bufferBehind: IOS_BUFFER_BEHIND,
                }),
                bufferingGoal: isIOS ? IOS_MAX_BUFFER : MAX_BUFFER,
                retryParameters: {
                    timeout: 0, // timeout in ms, after which we abort a request; 0 means never
                    maxAttempts: 100, // the maximum number of requests before we fail
                    baseDelay: 500, // the base delay in ms between retries
                    backoffFactor: 2, // the multiplicative backoff factor between retries
                    fuzzFactor: 0.5, // the fuzz factor to apply to each retry delay
                },
            },
        });
        this.player.getNetworkingEngine().registerRequestFilter(this.requestFilter);

        if (this.isSeekPreviewEnabled() && PrefetchedFrameVideo.isSupported()) {
            this.frameVideo = new PrefetchedFrameVideo({
                networkingEngine: this.player.getNetworkingEngine(),
                onFrameReady: () => this.seekPreview?.redraw(),
            });
        }

        this.startLoadTimer();
        this.player.load(this.mediaUrl, this.startTimeInSeconds, MANIFEST_MIME_TYPE).catch(this.shakaErrorHandler);
    }

    /**
     * Handles the buffering events from shaka player
     *
     * @see {@link https://shaka-player-demo.appspot.com/docs/api/shaka.Player.html#.event:BufferingEvent}
     * @param {Object} object - BufferingEvent object
     * @param {boolean} object.buffering - Indicates whether the player is buffering or not
     */
    handleBuffering({ buffering }) {
        const tag = this.createTimerTag(MEDIA_METRIC.totalBufferLag);

        if (buffering) {
            Timer.start(tag);
        } else {
            Timer.stop(tag);
            this.metrics[MEDIA_METRIC.totalBufferLag] += Timer.get(tag).elapsed;
            Timer.reset(tag);
        }
    }

    /**
     * Processes the buffer fill metric which represents the initial buffer time before playback begins
     * @override
     * @emits MEDIA_METRIC_EVENTS.bufferFill
     * @return {void}
     */
    processBufferFillMetric() {
        const tag = this.createTimerTag(MEDIA_METRIC.bufferFill);
        const bufferFill = Timer.get(tag).elapsed;
        this.metrics[MEDIA_METRIC.bufferFill] = bufferFill;

        this.emitMetric(MEDIA_METRIC_EVENTS.bufferFill, bufferFill);
    }

    /**
     * Processes the media playback metrics
     * @override
     * @emits MEDIA_METRIC_EVENTS.endPlayback
     * @return {void}
     */
    processMetrics() {
        if (!this.loaded) {
            return;
        }

        const totalBufferLag = this.metrics[MEDIA_METRIC.totalBufferLag];
        const watchLength = this.determineWatchLength();

        this.metrics[MEDIA_METRIC.totalBufferLag] = totalBufferLag;
        this.metrics[MEDIA_METRIC.lagRatio] = totalBufferLag / watchLength;
        this.metrics[MEDIA_METRIC.duration] = this.mediaEl ? this.mediaEl.duration * 1000 : 0;
        this.metrics[MEDIA_METRIC.watchLength] = watchLength;

        this.emitMetric(MEDIA_METRIC_EVENTS.endPlayback, this.metrics[MEDIA_METRIC.lagRatio]);
    }

    /**
     * Determines the watch length, or how much of the media was consumed
     * @return {number} - The watch length in milliseconds
     */
    determineWatchLength() {
        if (!this.mediaEl || !this.mediaEl.played) {
            return -1;
        }

        const playedParts = this.mediaEl.played;
        let playLength = 0;
        for (let i = 0; i < playedParts.length; i += 1) {
            const start = playedParts.start(i);
            const end = playedParts.end(i);
            playLength += end - start;
        }

        return playLength * 1000;
    }

    /**
     * Rewrites representation URIs without an access token and attaches Authorization headers.
     * Manifest type will use an asset name. Segments will not.
     *
     * @private
     * @param {string} type - Request type
     * @param {Request} request - Request to filter
     * @return {void}
     */
    requestFilter(type, request) {
        const asset = type === shaka.net.NetworkingEngine.RequestType.MANIFEST ? MANIFEST : undefined;
        /* eslint-disable no-param-reassign */
        request.uris = request.uris.map(uri => {
            let newUri = this.createContentUrlV2(uri, asset);
            if (asset !== MANIFEST && this.options.file.watermark_info.is_watermarked) {
                newUri = appendQueryParams(newUri, { watermark_content: this.watermarkCacheBust });
            }
            return newUri;
        });
        request.headers = Object.assign(request.headers || {}, this.appendAuthHeader());
        /* eslint-enable no-param-reassign */
    }

    /**
     * Gets the active track
     *
     * @private
     * @return {Object|undefined} Active track or undefined if there is no active track
     */
    getActiveTrack() {
        const tracks = this.player.getVariantTracks();
        return tracks.find(track => track.active);
    }

    /**
     * Shows the loading indicator
     *
     * @override
     * @param {number} id - Rep id
     * @return {void}
     */
    showLoadingIcon(id) {
        const activeTrack = this.getActiveTrack();
        if (activeTrack.id !== id) {
            super.showLoadingIcon();
        }
    }

    /**
     * Given a videoId (e.g. hd video id), enables the track with that video ID
     * while maintaining the SAME AUDIO as the active track.
     *
     * @private
     * @param {number} videoId - The id of the video used in the variant (provided by Shaka)
     * @return {void}
     */
    enableVideoId(videoId) {
        const tracks = this.player.getVariantTracks();
        const activeTrack = this.getActiveTrack();
        const newTrack = tracks.find(track => track.videoId === videoId && track.audioId === activeTrack.audioId);
        if (newTrack && newTrack.id !== activeTrack.id) {
            this.showLoadingIcon(newTrack.id);
            this.player.selectVariantTrack(newTrack, true);
        }
    }

    /**
     * Given a an audio ID (e.g. english track audio ID), enables the track with that audio ID
     * while maintaining the SAME VIDEO as the active track.
     *
     * @private
     * @param {number} role - The role of the audio used in the variant (provided by Shaka)
     * @return {void}
     */
    enableAudioId(role) {
        const tracks = this.player.getVariantTracks();
        const activeTrack = this.getActiveTrack();
        // We select a track that has the desired audio role but maintains the same video ID as our currently active track.
        const newTrack = tracks.find(track => track.roles[0] === role && track.videoId === activeTrack.videoId);
        if (newTrack && newTrack.audioId !== activeTrack.audioId) {
            this.showLoadingIcon(newTrack.id);
            this.player.selectVariantTrack(newTrack, true);
        }
    }

    /**
     * Enables or disables automatic adaptation
     *
     * @private
     * @param {boolean} adapt - Enable or disable adaptation
     * @return {void}
     */
    enableAdaptation(adapt) {
        this.adapting = adapt;
        this.player.configure({ abr: { enabled: adapt } });
    }

    /**
     * Handler for subtitle
     *
     * @private
     * @emits subtitlechange
     * @return {void}
     */
    handleSubtitle() {
        const subtitleIdx = parseInt(this.cache.get('media-subtitles'), 10);

        // Auto-generated index 0 ==> turn auto-generated text track on
        if (this.autoCaptionDisplayer && subtitleIdx === 0) {
            // Manually set text visibility with the custom Shaka Text Displayer
            this.autoCaptionDisplayer.setTextVisibility(true);
            this.emit('subtitlechange', __('auto_generated'));

            // Valid non-auto-generated index ==> turn specified text track on
        } else if (this.textTracks[subtitleIdx] !== undefined) {
            const track = this.textTracks[subtitleIdx];
            this.player.selectTextTrack(track);
            this.player.setTextTrackVisibility(true);
            this.emit('subtitlechange', track.language);

            // Index -1 ==> turn subtitles/captions off
        } else {
            if (this.autoCaptionDisplayer) {
                this.autoCaptionDisplayer.setTextVisibility(false);
            }

            this.player.setTextTrackVisibility(false);
            this.emit('subtitlechange', null);
        }
    }

    /**
     * Handler for audio track
     *
     * @private
     * @emits audiochange
     * @return {void}
     */
    handleAudioTrack() {
        const audioIdx = parseInt(this.cache.get('media-audiotracks'), 10);
        const newAudioTrack = this.audioTracks[audioIdx];
        if (newAudioTrack !== undefined) {
            this.enableAudioId(newAudioTrack.role);
        }
    }

    /**
     * Handler for hd/sd/auto video
     *
     * @private
     * @emits qualitychange
     * @return {void}
     */
    handleQuality() {
        // If there is no HD rep, use the standard definition option
        const quality = this.hdVideoId !== -1 ? this.cache.get('media-quality') : 'sd';

        switch (quality) {
            case 'hd':
                this.enableAdaptation(false);
                this.enableVideoId(this.hdVideoId);
                break;
            case 'sd':
                this.enableAdaptation(false);
                this.enableVideoId(this.sdVideoId);
                break;
            case 'auto':
            default:
                this.enableAdaptation(true);
                break;
        }

        if (!this.useReactControls()) {
            this.showGearHdIcon(this.getActiveTrack());
        }

        if (quality) {
            this.emit('qualitychange', quality);
        }
    }

    /**
     * Determines if the current track is playing HD video, then shows
     * or hides 'HD' next to the gear icon
     *
     * @param {Object} activeTrack - the currently playing track
     * @return {void}
     */
    showGearHdIcon(activeTrack = {}) {
        const isPlayingHD = activeTrack.videoId === this.hdVideoId;

        if (isPlayingHD) {
            this.wrapperEl.classList.add(CSS_CLASS_HD);
        } else {
            this.wrapperEl.classList.remove(CSS_CLASS_HD);
        }
    }

    /**
     * Determines whether the player is playing HD currently
     * @returns {Boolean}
     */
    isPlayingHD() {
        const activeTrack = this.getActiveTrack();
        return activeTrack.videoId === this.hdVideoId;
    }

    /**
     * Handles adaptation changes
     *
     * @private
     * @emits adaptation
     * @return {void}
     */
    adaptationHandler() {
        const activeTrack = this.getActiveTrack();

        if (!this.useReactControls()) {
            this.showGearHdIcon(activeTrack);
        }

        if (!this.isLoaded()) {
            return;
        }
        if (this.adapting) {
            this.emit('adaptation', activeTrack.bandwidth);
        }
        this.hideLoadingIcon();

        if (this.useReactControls()) {
            this.renderUI();
        }
    }

    /**
     * Determain whether is an expired token error
     *
     * @private
     * @param {Object} details - error details
     * @return {bool}
     */
    isExpiredTokenError({ details }) {
        // unauthorized error may be caused by token expired
        return details.code === shaka.util.Error.Code.BAD_HTTP_STATUS && details.data[1] === 401;
    }

    /**
     * Restart playback using new token
     *
     * @private
     * @param {string} newToken - new token
     * @return {void}
     */
    restartPlayback(newToken) {
        this.options.token = newToken;
        if (this.player.retryStreaming()) {
            this.retryTokenCount = 0;
        }
    }

    /**
     * Handles errors thrown by shaka player. See https://shaka-player-demo.appspot.com/docs/api/shaka.util.Error.html
     *
     * @private
     * @param {Object} shakaError - Error to handle
     * @return {void}
     */
    shakaErrorHandler(shakaError) {
        const normalizedShakaError = shakaError.detail ? shakaError.detail : shakaError;
        const error = new PreviewError(
            ERROR_CODE.SHAKA,
            __('error_refresh'),
            {
                code: normalizedShakaError.code,
                data: normalizedShakaError.data,
                severity: normalizedShakaError.severity,
            },
            `Shaka error. Code = ${normalizedShakaError.code}, Category = ${
                normalizedShakaError.category
            }, Severity = ${normalizedShakaError.severity}, Data = ${normalizedShakaError.data.toString()}`,
        );

        if (this.handleExpiredTokenError(error)) {
            return;
        }

        if (normalizedShakaError.severity > SHAKA_CODE_ERROR_RECOVERABLE) {
            // Anything greater than a recoverable error should be critical
            if (normalizedShakaError.code === shaka.util.Error.Code.HTTP_ERROR) {
                const downloadURL = normalizedShakaError.data[0];
                this.handleDownloadError(error, downloadURL);
                return;
            }

            // critical error
            this.triggerError(error);
        }
    }

    /**
     * Handles fatal HTMLMediaElement errors on iOS where bundled Shaka suppresses VIDEO_ERROR (3016).
     *
     * @private
     * @param {Event} err - Media error event
     * @return {void}
     */
    handleMediaError(err) {
        if (this.isDestroyed()) {
            return;
        }

        const mediaError = getProp(err, 'target.error') || this.mediaEl?.error;
        if (!mediaError || mediaError.code === MEDIA_ERR_ABORTED) {
            return;
        }

        const error = new PreviewError(
            ERROR_CODE.LOAD_MEDIA,
            __('error_refresh'),
            {
                error_code: mediaError.code,
                error_message: mediaError.message,
            },
            `Media element error. Code = ${mediaError.code}, Message = ${mediaError.message || ''}`,
        );
        this.triggerError(error);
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
        this.mediaControls.addListener('qualitychange', this.handleQuality);
        this.mediaControls.addListener('subtitlechange', this.handleSubtitle);
        this.mediaControls.addListener('audiochange', this.handleAudioTrack);
    }

    /**
     * Returns the display-friendly name for a text track's language.
     * Maps the undetermined language code 'und' to a localized "Auto-Generated" label.
     *
     * @param {Object} track - A Shaka text track object
     * @return {string} Localized language name or the raw language code
     */
    getTrackDisplayLanguage(track) {
        if (this.featureEnabled(AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES) && track.language === 'und') {
            return __('auto_generated');
        }

        return getLanguageName(track.language) || track.language;
    }

    /**
     * Loads captions/subtitles into the settings menu
     *
     * @return {void}
     */
    loadSubtitles() {
        // Load subtitles from video, if available
        this.textTracks = this.player.getTextTracks().sort((track1, track2) => track1.id - track2.id);

        if (this.textTracks.length > 0) {
            if (this.useReactControls()) {
                this.initSubtitles();
            } else {
                this.mediaControls.initSubtitles(
                    this.textTracks.map(track => this.getTrackDisplayLanguage(track)),
                    getLanguageName(this.options.location.locale.substring(0, 2)),
                );
            }
        }
    }

    updateExperiences(experiences) {
        this.experiences = experiences;

        this.renderUI();
    }

    /**
     * Gets the subtitle track ID based on whether subtitles are being shown
     *
     * @returns {number}
     */
    getSubtitleId() {
        // If subtitles are being shown, then return the ID of the selected audio track. If not, then return
        // the subtitles off ID
        return this.cache.get('media-subtitles-toggle') ? this.selectedSubtitle : SUBTITLES_OFF;
    }

    /**
     * Initializes the subtitles to the appropriate text track, if applicable
     *
     * @return {void}
     */
    initSubtitles() {
        const clientLanguage = getLanguageName(this.options.location.locale.substring(0, 2));
        const showSubtitles = this.cache.get('media-subtitles-toggle');

        // If no entry in the cache (nor localstorage) default to showing CC
        if (showSubtitles === undefined) {
            this.cache.set('media-subtitles-toggle', true, true);
        }

        this.textTracks = this.textTracks.map(track => ({
            ...track,
            displayLanguage: this.getTrackDisplayLanguage(track),
        }));

        // Do intelligent selection: Prefer user's language, fallback to English, then first subtitle in list
        // Use the previewer's locale to determine preferred language
        const clientTextTrack = this.textTracks.find(({ displayLanguage }) => displayLanguage === clientLanguage);
        // Fall back to English if user's language doesn't exist
        const englishTextTrack = this.textTracks.find(({ displayLanguage }) => displayLanguage === 'English');
        // Fall back to first subtitle in list
        const defaultTextTrack = this.textTracks[0];

        this.selectedSubtitle = (clientTextTrack || englishTextTrack || defaultTextTrack).id;

        this.setSubtitle(this.getSubtitleId());
    }

    /**
     * Loads auto-generated captions from skills using a shaka SimpleTextDisplayer
     * @TODO 07-07-18: Support both auto-generated captions and subtitles from videos
     *
     * @public
     * @param {Object} transcriptCard - transcript card from Box Skills
     * @return {void}
     */
    loadAutoGeneratedCaptions(transcriptCard) {
        // Avoid regenerating captions if the object has not changed
        if (this.transcript === transcriptCard) {
            return;
        }

        this.transcript = transcriptCard;
        const textCues = this.createTextCues(transcriptCard);

        // Don't do anything if there are no cues
        if (!textCues.length) {
            return;
        }

        // We know we are editing the transcript if we already have created an autoCaptionDisplayer
        if (this.autoCaptionDisplayer) {
            const areAutoCaptionsVisible = this.autoCaptionDisplayer.isTextVisible();
            this.autoCaptionDisplayer.destroy();
            this.setupAutoCaptionDisplayer(textCues);
            this.autoCaptionDisplayer.setTextVisibility(areAutoCaptionsVisible);
        } else {
            this.setupAutoCaptionDisplayer(textCues);

            if (this.useReactControls()) {
                this.textTracks = [{ id: 0, language: __('auto_generated') }];
                this.initSubtitles();
            } else {
                // Update the subtitles/caption button to reflect auto-translation
                this.mediaControls.setLabel(this.mediaControls.subtitlesButtonEl, __('media_auto_generated_captions'));
                this.mediaControls.initSubtitles(
                    [__('auto_generated')],
                    getLanguageName(this.options.location.locale.substring(0, 2)),
                );
            }
        }
    }

    /**
     * Turns a Box Skills transcript card into an array of shaka text cues
     *
     * @param {Object} transcriptCard - transcript card from Box Skills
     * @return {Array} Array of text cues
     */
    createTextCues(transcriptCard) {
        const entries = getProp(transcriptCard, 'entries', []);
        return entries.map(entry => {
            // Set defaults if transcript data is malformed (start/end: 0s, text: '')
            const { appears = [{}], text = '' } = entry;
            const { start = 0, end = 0 } = Array.isArray(appears) && appears.length > 0 ? appears[0] : {};
            return new shaka.text.Cue(start, end, text);
        });
    }

    /**
     * Sets up the autoCaption displayer using a shaka SimpleTextDisplayer
     *
     * @public
     * @param {Array} textCues - Array of text cues which map text to a timestamp
     * @return {void}
     */
    setupAutoCaptionDisplayer(textCues) {
        this.autoCaptionDisplayer = new shaka.text.SimpleTextDisplayer(this.mediaEl);
        this.autoCaptionDisplayer.append(textCues);
        this.player.configure({ textDisplayFactory: this.autoCaptionDisplayer });
    }

    /**
     * Loads alternate audio streams
     *
     * @return {void}
     */
    loadAlternateAudio() {
        const variants = this.player.getVariantTracks().sort((track1, track2) => track1.audioId - track2.audioId);
        const audioIds = [];
        const uniqueAudioVariants = [];

        let i = 0;
        for (i = 0; i < variants.length; i += 1) {
            const audioTrack = variants[i];
            if (audioIds.indexOf(audioTrack.audioId) < 0) {
                audioIds.push(audioTrack.audioId);
                uniqueAudioVariants.push(audioTrack);
            }
        }

        this.audioTracks = uniqueAudioVariants.map(track => ({
            id: track.audioId,
            language: track.language,
            role: track.roles[0],
        }));

        if (this.audioTracks.length > 1) {
            // translate the language first
            const languages = this.audioTracks.map(track => getLanguageName(track.language) || track.language);
            this.selectedAudioTrack = this.audioTracks[0].id;

            if (!this.useReactControls()) {
                this.mediaControls.initAlternateAudio(languages);
            }
        }
    }

    /**
     * Handler for meta data load for the media element.
     *
     * @override
     * @emits load
     * @return {void}
     */
    loadeddataHandler() {
        if (this.isDestroyed()) {
            return;
        }

        this.syncInstantPreviewWithLoadedVideo();
        this.calculateVideoDimensions();
        if (this.useReactControls()) {
            this.loadUIReact();
        } else {
            this.loadUI();
        }

        if (this.isAutoplayEnabled()) {
            this.autoplay();
        }

        this.resize();
        this.handleVolume();
        this.startBandwidthTracking();
        this.loadFilmStrip();
        this.loadSubtitles();
        this.loadTranscription();
        this.loadAlternateAudio();
        this.showPlayButton();
        if (this.startTimeInSeconds > 0) {
            this.setMediaTime(this.startTimeInSeconds);
        }

        if (this.userRequestedPlay) {
            this.resumeUserRequestedPlay();
        }

        this.emitFirstRenderMetric();
        this.loaded = true;
        this.emit(VIEWER_EVENT.load);

        // Make media element visible after resize
        this.showMedia();

        // Show controls briefly after content loads
        if (this.useReactControls()) {
            if (this.controls) {
                this.showAndHideReactControls();
            }
        } else {
            this.mediaControls.show();
        }

        if (this.options.autoFocus) {
            this.mediaContainerEl.focus();
        }
    }

    /**
     * @inheritdoc
     */
    loadUI() {
        super.loadUI();

        if (this.hdVideoId !== -1) {
            this.mediaControls.enableHDSettings();
        }
    }

    /**
     * @inheritdoc
     */
    loadUIReact() {
        super.loadUIReact();
        this.annotationControlsFSM.subscribe(() => this.renderUI());
        const isHDSupported = this.hdVideoId !== -1;
        this.selectedQuality = isHDSupported ? this.cache.get('media-quality') || 'auto' : 'sd';
        this.setQuality(this.selectedQuality, false);

        // Per AC #7: guide selection is per-session and not persisted across navigation
        this.selectedGuide = Guide.OFF;

        if (this.isVideoPlayerV2) {
            this.guidesEl = this.mediaContainerEl.appendChild(document.createElement('div'));
            this.guidesEl.className = 'bp-VideoGuidesRoot';
            this.guidesRoot = createRoot(this.guidesEl);
        }
    }

    /**
     * Sets the active guide overlay and re-renders.
     *
     * @param {string} guide - One of Guide enum values (e.g. '16x9', 'off')
     * @return {void}
     */
    setGuide = guide => {
        this.selectedGuide = guide;
        this.emit('guide_selected', { guide });
        this.renderUI();
    };

    /**
     * Loads the film strip once the first frame has loaded, so it doesn't compete with the first
     * segments. A no-op once started.
     *
     * @private
     * @return {void}
     */
    loadFilmStrip() {
        if (this.isFilmstripV2Enabled()) {
            this.loadFilmstripV2();
            return;
        }

        this.loadLegacyFilmstrip();
    }

    /**
     * Loads the legacy filmstrip, polling its rep until it converts. A no-op once started. When Preview asked for
     * filmstrip_v2, it only loads a legacy filmstrip that has already converted, so it never starts a legacy
     * conversion.
     *
     * @private
     * @return {boolean} whether the filmstrip is loading
     */
    loadLegacyFilmstrip() {
        const filmstrip = getRepresentation(this.options.file, 'filmstrip');
        const filmstripInterval = filmstrip && filmstrip.metadata && filmstrip.metadata.interval;

        if (!(filmstripInterval > 0) || this.hasLegacyFilmstrip) {
            return false;
        }

        if (this.isFilmstripV2Requested() && getRepState(filmstrip) !== STATUS_SUCCESS) {
            return false;
        }

        const useReactControls = this.useReactControls();
        const url = this.createContentUrlV2(filmstrip.content.url_template);
        const status = this.getRepStatus(filmstrip);

        this.hasLegacyFilmstrip = true;
        this.filmstripInterval = filmstripInterval;
        this.filmstripStatus = status;
        this.legacyFilmstripStatus = status;
        // The filmstrip is optional, so its pending conversion must not hold off the viewer load timeout
        status.removeListener('conversionpending', this.resetLoadTimeout);
        this.filmstripUrl = null;

        this.filmstripPromise = status
            .getPromise()
            .then(() => this.fetchContentAsBlobUrl(url))
            .then(filmstripUrl => {
                if (this.destroyed || !this.hasLegacyFilmstrip) {
                    URL.revokeObjectURL(filmstripUrl);
                    return;
                }
                this.filmstripUrl = filmstripUrl;
                this.initSeekPreview(filmstripUrl, filmstripInterval);
                if (useReactControls) {
                    this.renderUI();
                } else {
                    this.mediaControls.initFilmstrip(filmstripUrl, status, this.aspect, filmstripInterval);
                }
            })
            // Filmstrip is a non-critical scrubbing-preview enhancement.
            // Warn so prod 401s leave a breadcrumb in DevTools.
            .catch(err => {
                console.warn('Filmstrip load failed', err); // eslint-disable-line no-console
                if (this.destroyed || !this.hasLegacyFilmstrip || !this.isFilmstripV2Enabled()) {
                    return;
                }

                this.hasLegacyFilmstripFailed = true;
                this.clearLegacyFilmstrip();
                if (useReactControls) {
                    this.renderUI();
                }

                if (!this.filmstripV2Loader) {
                    const v2 = getRepresentation(this.options.file, FILMSTRIP_V2_REP);
                    if (v2?.content?.url_template && [STATUS_NONE, STATUS_PENDING].includes(getRepState(v2))) {
                        this.isLegacyFilmstripFallback = false;
                        this.startFilmstripV2Loader(v2);
                    }
                }
            });

        return true;
    }

    /**
     * Releases a legacy filmstrip when filmstrip_v2 takes over after a file info refresh.
     *
     * @private
     * @return {void}
     */
    clearLegacyFilmstrip() {
        if (!this.hasLegacyFilmstrip) {
            return;
        }

        this.hasLegacyFilmstrip = false;
        if (this.legacyFilmstripStatus) {
            this.legacyFilmstripStatus.destroy();
            this.legacyFilmstripStatus = undefined;
        }
        if (this.filmstripUrl && this.filmstripUrl.startsWith('blob:')) {
            URL.revokeObjectURL(this.filmstripUrl);
        }
        this.filmstripUrl = undefined;
        this.filmstripInterval = undefined;
    }

    /**
     * Whether the V2 controls read thumbnails from filmstrip_v2, falling back to an already converted legacy
     * filmstrip until filmstrip_v2 is ready. Matches Preview#isFilmstripV2Enabled.
     *
     * @private
     * @return {boolean}
     */
    isFilmstripV2Enabled() {
        return (
            this.featureEnabled(USE_FILMSTRIP_V2) &&
            this.isBlueprintMediaControlsEnabled() &&
            this.useReactControls() &&
            this.isVideoControlsV2Enabled()
        );
    }

    /**
     * Whether Preview asked for filmstrip_v2, which also lists the legacy filmstrip. Matches
     * Preview#isFilmstripV2Enabled, which picks the rep hints before it knows the viewer, so this can hold while
     * isFilmstripV2Enabled doesn't, as for a Video360Viewer without the V2 controls.
     *
     * @private
     * @return {boolean}
     */
    isFilmstripV2Requested() {
        return (
            this.featureEnabled(USE_FILMSTRIP_V2) &&
            this.featureEnabled(VIDEO_PLAYER_V2) &&
            this.isBlueprintMediaControlsEnabled() &&
            !!getProp(this.options.viewers, 'Dash.useReactControls')
        );
    }

    /**
     * Loads the filmstrip_v2 manifest once the rep converts, then the sheet at the playhead. Other sheets load as
     * the hover card asks for them, and a short filmstrip preloads the rest during healthy playback. A no-op once
     * started, so a file info refresh that adds the rep can call it again.
     *
     * @private
     * @return {void}
     */
    loadFilmstripV2() {
        if (this.filmstripV2Loader || this.isLegacyFilmstripFallback) {
            return;
        }

        const filmstrip = getRepresentation(this.options.file, FILMSTRIP_V2_REP);
        const template = filmstrip?.content?.url_template;

        if (!template) {
            this.emitMetric(FILMSTRIP_V2_METRIC.unavailable, { reason: 'missing' });
            // A missing rep often comes from a cached file prefetched without the hint; let a server refresh upgrade
            this.fallBackToLegacyFilmstrip('missing', { sticky: false });
            return;
        }

        const state = getRepState(filmstrip);
        if ([STATUS_NONE, STATUS_PENDING].includes(state) && this.fallBackToLegacyFilmstrip(state)) {
            if (state === STATUS_NONE) {
                this.startFilmstripV2Conversion(filmstrip);
            }
            return;
        }

        this.startFilmstripV2Loader(filmstrip);
    }

    /**
     * Polls the filmstrip_v2 rep until ready, loads its manifest, and upgrades the viewer once loaded.
     *
     * @private
     * @param {Object} filmstrip - filmstrip_v2 representation with a content url_template
     * @return {void}
     */
    startFilmstripV2Loader(filmstrip) {
        const template = filmstrip.content.url_template;

        this.filmstripStatus = this.getRepStatus(filmstrip);
        // The filmstrip is optional, so its pending conversion must not hold off the viewer load timeout
        this.filmstripStatus.removeListener('conversionpending', this.resetLoadTimeout);

        const { maxDecodedBytes, preloadConcurrency, preloadMaxSheets } = getFeatureConfig(
            this.options.features,
            FILMSTRIP_V2_FEATURE,
        );
        const loader = new FilmstripV2Loader({
            createUrl: asset => this.createContentUrlV2(template, asset),
            fetchBlobUrl: (url, signal) => this.fetchContentAsBlobUrl(url, { signal }),
            fetchJson: (url, signal) => this.api.get(url, { headers: this.appendAuthHeader(), signal, type: 'json' }),
            maxDecodedBytes,
            onMetric: (event, data) => {
                if (event === FILMSTRIP_V2_METRIC.preloadDone) {
                    this.unbindFilmstripV2Preload();
                }
                this.emitMetric(
                    event,
                    FILMSTRIP_V2_SIZED_METRICS.includes(event) ? { ...data, ...this.getScrubberSize() } : data,
                );
            },
            onSheetReady: () => {
                this.seekPreview?.handleSheetReady();
                this.updateFilmstripV2Preload();
                this.renderUI();
            },
            // Replaces the hover card's loading state for that sheet
            onSheetUnavailable: () => {
                this.updateFilmstripV2Preload();
                this.renderUI();
            },
            preloadConcurrency,
            preloadMaxSheets,
            repReady: this.filmstripStatus.getPromise(),
        });
        this.filmstripV2Loader = loader;
        this.filmstripV2PreloadConcurrency = preloadConcurrency;

        // Show the hover card's loading state while filmstrip_v2 converts or loads its manifest
        if (!this.hasLegacyFilmstrip && getRepState(filmstrip) !== STATUS_ERROR) {
            this.renderUI();
        }

        this.filmstripPromise = loader
            .load()
            .then(manifest => {
                if (this.isDestroyed() || this.filmstripV2Loader !== loader) {
                    return;
                }

                if (!manifest) {
                    this.fallBackToLegacyFilmstrip(loader.unavailableReason);
                    this.renderUI();
                    return;
                }

                loader.requestSheetAt(this.scrubTime ?? this.mediaEl.currentTime, { immediate: true });
                this.bindFilmstripV2Preload();
                if (this.isScrubbing && this.seekPreview?.isVisible()) {
                    this.hasPendingFilmstripV2Upgrade = true;
                } else {
                    this.finishFilmstripV2Upgrade();
                }
            })
            .catch(err => {
                console.warn('FilmstripV2 load failed', err); // eslint-disable-line no-console
            });
    }

    /**
     * Returns the filmstrip_v2 loader for the hover card once ready, or while it is still converting and loading its
     * manifest without a legacy filmstrip already active.
     *
     * @private
     * @return {FilmstripV2Loader|undefined}
     */
    getFilmstripV2Sheets() {
        const loader = this.filmstripV2Loader;
        if (!loader || loader.unavailableReason) {
            return undefined;
        }

        return loader.manifest || !this.hasLegacyFilmstrip ? loader : undefined;
    }

    /**
     * Swaps the legacy filmstrip and seek preview over to filmstrip_v2 once no drag frame is holding the stage.
     *
     * @private
     * @return {void}
     */
    finishFilmstripV2Upgrade() {
        this.hasPendingFilmstripV2Upgrade = false;
        this.clearLegacyFilmstrip();
        this.initSeekPreview();
        this.renderUI();
    }

    /**
     * Shows the legacy filmstrip when filmstrip_v2 can't be used, so a video converted before filmstrip_v2 keeps
     * its thumbnails while v2 converts. Only uses a legacy rep that has already converted, since polling it would
     * start a conversion for a rep that filmstrip_v2 replaces.
     *
     * @private
     * @param {string} reason - Why filmstrip_v2 can't be used
     * @param {Object} [options] - Fallback options
     * @param {boolean} [options.sticky=true] - Whether to keep the legacy filmstrip for the rest of the session
     * @return {boolean} whether the legacy filmstrip is loading or loaded
     */
    fallBackToLegacyFilmstrip(reason, { sticky = true } = {}) {
        if (this.hasLegacyFilmstripFailed) {
            return false;
        }

        const filmstrip = getRepresentation(this.options.file, 'filmstrip');
        if (getRepState(filmstrip) !== STATUS_SUCCESS) {
            return false;
        }

        if (this.filmstripV2Loader) {
            this.filmstripV2Loader.destroy();
            this.filmstripV2Loader = undefined;
            this.filmstripStatus.destroy();
            this.filmstripPromise = undefined;
        }

        if (this.hasLegacyFilmstrip) {
            if (sticky) {
                this.isLegacyFilmstripFallback = true;
            }
            return true;
        }

        if (!this.loadLegacyFilmstrip()) {
            return false;
        }

        if (sticky) {
            this.isLegacyFilmstripFallback = true;
        }
        this.emitMetric(FILMSTRIP_V2_METRIC.legacyFallback, { reason });
        return true;
    }

    /**
     * Requests the status of a filmstrip_v2 rep that hasn't started converting, which starts its conversion for
     * later previews. Makes one request instead of polling a rep this session won't use.
     *
     * @private
     * @param {Object} filmstrip - filmstrip_v2 representation
     * @return {void}
     */
    startFilmstripV2Conversion(filmstrip) {
        const url = filmstrip.info?.url;
        if (!url) {
            return;
        }

        const { sharedLink, sharedLinkPassword } = this.options;
        this.api
            .get(appendAuthParamsV2(url, sharedLink, sharedLinkPassword), { headers: this.appendAuthHeader() })
            .catch(() => {});
    }

    /**
     * Preloads every sheet of a short filmstrip once playback is healthy, unless the browser reports Data Saver or
     * a slow connection.
     *
     * @private
     * @return {void}
     */
    bindFilmstripV2Preload() {
        if (!this.filmstripV2Loader?.canPreload() || !this.mediaEl || isConstrainedConnection()) {
            return;
        }

        this.isFilmstripV2PreloadBound = true;
        FILMSTRIP_V2_PRELOAD_EVENTS.forEach(event =>
            this.mediaEl.addEventListener(event, this.updateFilmstripV2Preload),
        );
        this.updateFilmstripV2Preload();
    }

    /**
     * @private
     * @return {void}
     */
    unbindFilmstripV2Preload() {
        this.isFilmstripV2PreloadBound = false;
        FILMSTRIP_V2_PRELOAD_EVENTS.forEach(event =>
            this.mediaEl?.removeEventListener(event, this.updateFilmstripV2Preload),
        );
    }

    /**
     * Runs the preload only while the sheet at the playhead is downloaded, or unavailable, and the video is buffered
     * well ahead, so it pauses during startup, seeks and rebuffering, and when the connection becomes constrained.
     *
     * @private
     * @return {void}
     */
    updateFilmstripV2Preload() {
        const loader = this.filmstripV2Loader;
        if (!this.isFilmstripV2PreloadBound || !loader || !this.mediaEl) {
            return;
        }

        if (loader.isPreloadDone) {
            this.unbindFilmstripV2Preload();
            return;
        }

        const { buffered, currentTime, duration, seeking } = this.mediaEl;
        const isHealthy =
            !seeking &&
            !isConstrainedConnection() &&
            (loader.hasSheetAt(currentTime) || loader.isSheetUnavailableAt(currentTime)) &&
            getBufferedAhead(buffered, currentTime, duration) >= FILMSTRIP_V2_PRELOAD_BUFFER_S;

        if (isHealthy) {
            loader.setPreloadConcurrency(this.getFilmstripV2PreloadConcurrency());
            loader.startPreload(currentTime);
        } else {
            loader.pausePreload();
        }
    }

    /**
     * Preloads two sheets at once only when the measured bandwidth leaves plenty of room beyond the video's bitrate.
     * A configured concurrency replaces this rule.
     *
     * @private
     * @return {number} sheets to download at once
     */
    getFilmstripV2PreloadConcurrency() {
        if (this.filmstripV2PreloadConcurrency) {
            return this.filmstripV2PreloadConcurrency;
        }

        const { estimatedBandwidth, streamBandwidth } = this.player?.getStats?.() || {};
        const hasRoom =
            streamBandwidth > 0 && estimatedBandwidth >= streamBandwidth * FILMSTRIP_V2_FAST_BANDWIDTH_RATIO;
        return hasRoom ? FILMSTRIP_V2_FAST_PRELOAD_CONCURRENCY : 1;
    }

    /**
     * @private
     * @return {Object} the scrubber width in CSS pixels, if rendered, and the screen's pixel density
     */
    getScrubberSize() {
        return { device_pixel_ratio: window.devicePixelRatio, scrubber_width: this.scrubberWidth };
    }

    /**
     * @private
     * @param {number} width - Width of the V2 scrubber in CSS pixels
     * @return {void}
     */
    handleScrubberResize(width) {
        this.scrubberWidth = width;
    }

    /**
     * Whether to enable the V2 player's seek improvements: the filmstrip overlay while a seek target
     * downloads, scrubbing that previews the drag and seeks on release, and the larger seek buffer.
     * Video360Viewer disables it because its video renders onto a sphere.
     */
    isSeekPreviewEnabled() {
        return (
            this.useReactControls() &&
            this.isVideoControlsV2Enabled() &&
            this.featureEnabled(VIDEO_SEEK_IMPROVEMENTS_ENABLED)
        );
    }

    initSeekPreview(filmstripUrl, filmstripInterval) {
        if (!this.isSeekPreviewEnabled() || !this.mediaEl) {
            return;
        }

        if (this.seekPreview) {
            const wasVisible = this.seekPreview.isVisible();
            clearTimeout(this.seekPreviewSpinnerTimeoutId);
            this.seekPreview.destroy();
            this.seekPreview = undefined;

            // A visible preview suppressed the spinner; restore it if a seek still needs a frame
            if (wasVisible && !this.isScrubbing && (this.mediaEl.seeking || !this.isSeekFrameReady())) {
                this.showBufferingSpinner();
            }
        }

        this.seekPreview = new VideoSeekPreview({
            getFrame: time => this.frameVideo?.getFrame(time),
            mediaEl: this.mediaEl,
            onHide: () => this.handleSeekPreviewHide(),
            onShow: () => this.handleSeekPreviewShow(),
        });
        if (this.filmstripV2Loader?.manifest) {
            this.seekPreview.setFilmstripSheets(this.filmstripV2Loader);
        } else {
            this.seekPreview.setFilmstrip(filmstripUrl, filmstripInterval);
        }

        // The filmstrip can finish loading mid-drag, after handleScrubStart() ran without a preview
        if (this.isScrubbing) {
            this.seekPreview.startScrub();
        }
    }

    // Brings the spinner back on top if the segment is slow, so the user can tell it is still loading
    handleSeekPreviewShow() {
        this.hideBufferingSpinner();

        if (!this.isScrubbing) {
            this.startSeekPreviewSpinnerDelay();
        }
    }

    // Calls super directly: the override suppresses the spinner while the preview is visible
    startSeekPreviewSpinnerDelay() {
        clearTimeout(this.seekPreviewSpinnerTimeoutId);
        this.seekPreviewSpinnerTimeoutId = setTimeout(
            () => super.showBufferingSpinner(),
            SEEK_PREVIEW_SPINNER_DELAY_MS,
        );
    }

    handleScrubStart() {
        this.isScrubbing = true;
        this.shouldResumeAfterScrub = !this.mediaEl.paused;
        clearTimeout(this.seekPreviewSpinnerTimeoutId);
        this.stopWaitingForSeekFrame();
        this.hideBufferingSpinner();

        if (this.shouldResumeAfterScrub) {
            this.mediaEl.pause();
        }

        this.seekPreview?.startScrub();
    }

    // Seeks over buffered time; otherwise shows the filmstrip frame, falling back to seeking without one
    handleScrub(time) {
        if (this.seekPreview?.isTimeBuffered(time)) {
            this.seekPreview.showVideo();
        } else if (this.seekPreview?.showFrame(time)) {
            this.scrubTime = time;
            this.schedulePrefetchAt(time);
            this.renderUI();
            return;
        }

        clearTimeout(this.prefetchTimeoutId);
        this.scrubTime = undefined;
        this.handleTimeupdateFromMediaControls(time);
    }

    /**
     * Prefetches the unbuffered segment at a time so a seek there starts sooner.
     *
     * @param {number|null} time - Time under the pointer, or null once it leaves the scrubber
     * @return {void}
     */
    schedulePrefetchAt(time) {
        // A drag keeps going when the pointer leaves the scrubber, so its prefetch should too
        if (time === null && this.isScrubbing) {
            return;
        }

        clearTimeout(this.prefetchTimeoutId);

        if (time === null || !this.player) {
            return;
        }

        this.prefetchTimeoutId = setTimeout(() => {
            if (this.player && !isTimeBuffered(this.mediaEl.buffered, time)) {
                this.frameVideo?.prepareFrame(time);
                prefetchSegmentsAt(this.player, time, this.frameVideo?.addSegment);
            }
        }, PREFETCH_DELAY_MS);
    }

    handleScrubEnd(time) {
        this.isScrubbing = false;
        clearTimeout(this.prefetchTimeoutId);
        this.scrubTime = undefined;
        this.stopWaitingForSeekFrame();
        this.handleTimeupdateFromMediaControls(time);

        this.seekPreview?.endScrub();

        if (this.hasPendingFilmstripV2Upgrade && !this.seekPreview?.isVisible()) {
            this.finishFilmstripV2Upgrade();
        }

        if (this.seekPreview?.isVisible()) {
            this.startSeekPreviewSpinnerDelay();
        }

        if (this.shouldResumeAfterScrub) {
            this.shouldResumeAfterScrub = false;
            this.play().catch(() => {});
        }
    }

    // 'waiting' may have fired while the preview suppressed the spinner, so restore it if still stalled
    handleSeekPreviewHide() {
        clearTimeout(this.seekPreviewSpinnerTimeoutId);

        // Mid-seek, seekingHandler() already shows the spinner after its delay
        if (!this.mediaEl.seeking && !this.isSeekFrameReady()) {
            this.showBufferingSpinner();
        } else {
            this.hideBufferingSpinner();
        }

        if (this.hasPendingFilmstripV2Upgrade && !this.isScrubbing) {
            this.finishFilmstripV2Upgrade();
        }
    }

    /**
     * Suppresses the spinner during an active drag or while the seek preview covers the video.
     *
     * @override
     */
    showBufferingSpinner() {
        if (this.isScrubbing || this.seekPreview?.isVisible()) {
            return;
        }

        super.showBufferingSpinner();
    }

    /**
     * Keeps a visible seek preview over the resized video.
     *
     * @override
     */
    resize() {
        super.resize();

        if (this.seekPreview?.isVisible()) {
            this.seekPreview.position();
        }
    }

    /**
     * Loads the extracted_text transcription (.vtt) as a text track when available
     *
     * @private
     * @return {void}
     */
    async loadTranscription() {
        if (!this.featureEnabled(AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES)) {
            return;
        }

        const extractedText = getRepresentation(this.options.file, 'extracted_text');
        if (!extractedText?.content?.url_template) {
            return;
        }

        const transcriptionUrl = this.createContentUrlV2(extractedText.content.url_template);
        this.transcriptionStatus = this.getRepStatus(extractedText);

        try {
            await this.transcriptionStatus.getPromise();

            if (this.isDestroyed() || !this.player) {
                return;
            }

            await this.player.addTextTrackAsync(
                transcriptionUrl,
                'und',
                'subtitles',
                'text/vtt',
                undefined,
                __('auto_generated'),
            );

            if (this.isDestroyed()) {
                return;
            }

            if (this.textTracks.length > 0) {
                // Subtitles were already initialized — append only the new track(s) at the
                // end of `this.textTracks`. We must not re-sort: in the non-React path, the
                // user's selection is cached as an INDEX into `this.textTracks` (see
                // handleSubtitle) and Settings menu items use the same number as their
                // `data-value`, so reordering would silently swap which track plays.
                const existingIds = new Set(this.textTracks.map(t => t.id));
                const newTracks = this.player.getTextTracks().filter(t => !existingIds.has(t.id));

                if (this.useReactControls()) {
                    this.textTracks = [...this.textTracks, ...newTracks].map(track => ({
                        ...track,
                        displayLanguage: this.getTrackDisplayLanguage(track),
                    }));
                    this.renderUI();
                } else {
                    newTracks.forEach(track => {
                        this.textTracks.push(track);
                        this.mediaControls.settings.addSubtitle(
                            this.getTrackDisplayLanguage(track),
                            this.textTracks.length - 1,
                        );
                    });
                }
            } else {
                this.loadSubtitles();
            }
        } catch {
            // Transcription is non-critical; allow the viewer to continue without it
        }
    }

    /**
     * Calculates the video dimension based on representations
     *
     * @private
     * @return {void}
     */
    calculateVideoDimensions() {
        const tracks = this.player.getVariantTracks();

        // Iterate over all available video representations and find the one that
        // seems the biggest so that the video player is set to the max size
        const hdRep = tracks.reduce((a, b) => (a.width > b.width ? a : b));
        const sdRep = tracks.reduce((a, b) => (a.width < b.width ? a : b));
        if (this.player.isAudioOnly()) {
            // There is only audio, no video
            this.videoWidth = DEFAULT_VIDEO_WIDTH_PX;
            this.videoHeight = DEFAULT_VIDEO_HEIGHT_PX;
        } else {
            this.videoWidth = hdRep.width;
            this.videoHeight = hdRep.height;
            this.sdVideoId = sdRep.videoId;

            // If there is an HD representation separate from the SD
            if (hdRep.videoId !== sdRep.videoId) {
                this.hdVideoId = hdRep.videoId;
            }
        }

        this.aspect = this.videoWidth / this.videoHeight;
    }

    /**
     * Get bandwidth tracking stats
     *
     * @private
     * @return {void}
     */
    getBandwidthInterval() {
        if (this.isDestroyed() || !this.player || !this.player.getStats || this.mediaEl.paused || this.mediaEl.ended) {
            return;
        }

        const stats = this.player.getStats();
        const bandwidth = stats.estimatedBandwidth;

        // Streaming representation history
        const { switchHistory, streamBandwidth: stream } = stats;
        this.bandwidthHistory.push({ bandwidth, stream });
        this.switchHistory.push({ switchHistory, stream });

        // If stats element exists then show it visually
        if (this.statsEl) {
            this.statsEl.textContent = `${Math.round(bandwidth / 1000)} kbps`;
        }
    }

    /**
     * Tracks bandwidth
     *
     * @private
     * @return {void}
     */
    startBandwidthTracking() {
        this.statsIntervalId = setInterval(this.getBandwidthInterval, 3000);
    }

    /**
     * Removes the stats
     *
     * @private
     * @return {void}
     */
    removeStats() {
        if (this.statsEl && this.mediaContainerEl) {
            this.mediaContainerEl.removeChild(this.statsEl);
        }
        this.statsEl = undefined;
    }

    /**
     * Toggles the stats on or off
     *
     * @private
     * @return {void}
     */
    toggleStats() {
        // If we were showing the stats, hide them
        if (this.statsEl) {
            this.removeStats();
            return;
        }

        this.statsEl = this.mediaContainerEl.appendChild(document.createElement('div'));
        this.statsEl.className = 'bp-media-dash-stats';
        this.statsEl.textContent = '?!? kbps';
    }

    /**
     * Handles keyboard events for dash
     *
     * @override
     * @param {string} key - Keydown key
     * @param {KeyboardEvent} [event] - Original keydown event
     * @return {boolean} Consumed or not
     */
    onKeydown(key, event) {
        if (key === 'Shift+I' && this.player) {
            this.toggleStats();
            return true;
        }

        if (key === ',' && this.featureEnabled('frameStep.enabled') && isFpsAvailable(this.player)) {
            this.frameStep('back');
            return true;
        }

        if (key === '.' && this.featureEnabled('frameStep.enabled') && isFpsAvailable(this.player)) {
            this.frameStep('forward');
            return true;
        }

        // decodeKeydown reports Cmd + Shift as Shift, so Cmd is read from the event
        if (this.isAdvancedVideoPlayer && !event?.metaKey && /^(Shift\+)?Arrow(Left|Right)$/.test(key)) {
            const isShift = key.startsWith('Shift+');
            const direction = key.endsWith('Left') ? 'back' : 'forward';

            if (this.isFrameTimeFormat()) {
                this.frameStep(direction, isShift ? ARROW_SHIFT_STEP_FRAMES : 1);
                return true;
            }

            if (isShift) {
                this.quickSeek(direction === 'back' ? -ARROW_SHIFT_SKIP_SEC : ARROW_SHIFT_SKIP_SEC);
                return true;
            }
        }

        return super.onKeydown(key, event);
    }

    /**
     * Updates the selected audio track
     * @param {string} audioTrackId - The selected audio track id
     * @return {void}
     */
    setAudioTrack(audioTrackId) {
        const newAudioTrack = this.audioTracks.find(({ id }) => audioTrackId === id);
        if (newAudioTrack) {
            this.enableAudioId(newAudioTrack.role);
            this.selectedAudioTrack = audioTrackId;
            this.renderUI();
        }
    }

    /**
     * Updates the selected quality and updates the player accordingly
     * @param {string} quality - 'sd', 'hd', or 'auto'
     * @param {boolean} [saveToCache] - Whether to save this value to the cache, defaults to true
     * @emits qualitychange
     * @return {void}
     */
    setQuality(quality, saveToCache = true) {
        const newQuality = quality !== 'sd' && quality !== 'hd' ? 'auto' : quality;
        this.cache.set('media-quality', newQuality, saveToCache);
        this.selectedQuality = newQuality;

        switch (newQuality) {
            case 'hd':
                this.enableAdaptation(false);
                this.enableVideoId(this.hdVideoId);
                break;
            case 'sd':
                this.enableAdaptation(false);
                this.enableVideoId(this.sdVideoId);
                break;
            case 'auto':
            default:
                this.enableAdaptation(true);
                break;
        }

        if (newQuality) {
            this.emit('qualitychange', newQuality);
        }

        this.renderUI();
    }

    /**
     * Updates the selected subtitle and updates the player accordingly
     * @param {number} subtitle - ID of the subtitle track
     * @emits subtitlechange
     * @return {void}
     */
    setSubtitle(subtitle) {
        const subtitleIndex = this.textTracks.findIndex(({ id }) => id === subtitle);

        if (subtitle !== SUBTITLES_OFF) {
            this.cache.set('media-subtitles', subtitle, true);
            this.cache.set('media-subtitles-toggle', true, true);
            this.selectedSubtitle = subtitle;
        } else {
            this.cache.set('media-subtitles-toggle', false, true);
        }

        // Auto-generated index 0 ==> turn auto-generated text track on
        if (this.autoCaptionDisplayer && subtitleIndex === 0) {
            // Manually set text visibility with the custom Shaka Text Displayer
            this.autoCaptionDisplayer.setTextVisibility(true);
            this.emit('subtitlechange', __('auto_generated'));

            // Valid non-auto-generated index ==> turn specified text track on
        } else if (this.textTracks[subtitleIndex] !== undefined) {
            const track = this.textTracks[subtitleIndex];
            this.player.selectTextTrack(track);
            this.player.setTextTrackVisibility(true);
            this.emit('subtitlechange', track.language);

            // Index -1 ==> turn subtitles/captions off
        } else {
            if (this.autoCaptionDisplayer) {
                this.autoCaptionDisplayer.setTextVisibility(false);
            }

            this.player.setTextTrackVisibility(false);
            this.emit('subtitlechange', null);
        }

        this.renderUI();
    }

    /**
     * Returns the FPS to use for frame-based UI (timecode/frame formats, scrubber step).
     * Only exposes FPS when frame stepping is enabled and the manifest provides it.
     *
     * @return {number|undefined} Frames per second
     */
    getFps() {
        return this.featureEnabled('frameStep.enabled') && isFpsAvailable(this.player)
            ? getVideoFps(this.player)
            : undefined;
    }

    /**
     * Whether the time shows as timecode or frames, for a video with a known frame rate
     *
     * @return {boolean}
     */
    isFrameTimeFormat() {
        return this.getFps() !== undefined && this.getTimeFormat() !== TimeFormat.STANDARD;
    }

    /**
     * Steps frames forward or backward. Pauses video if playing.
     *
     * @param {string} direction - 'forward' or 'back'
     * @param {number} [frames] - Number of frames to step
     * @return {void}
     */
    frameStep(direction, frames = 1) {
        this.exitShuttle();
        this.isScrubbing = true;

        const fps = getVideoFps(this.player);
        const increment = direction === 'forward' ? frames / fps : -(frames / fps);

        if (!this.mediaEl.paused) {
            this.mediaEl.pause();
            this.renderUI();
        }

        this.quickSeek(increment);
        this.isScrubbing = false;
    }

    /**
     * Toggles the subtitles on or off
     * @param {boolean} showSubtitles - Boolean indicating whether to hide or show the subtitles
     * @return {void}
     */
    toggleSubtitles(showSubtitles) {
        this.setSubtitle(showSubtitles ? this.selectedSubtitle : SUBTITLES_OFF);
    }

    /**
     * Extra props a subclass passes to the V2 controls.
     *
     * @protected
     * @return {Object} props spread onto VideoControlsV2
     */
    getVideoControlsV2Props() {
        return {};
    }

    /**
     * @inheritdoc
     */
    renderUI() {
        // Extra guard for `render` is needed because Video360Viewer extends DashViewer
        // and, without React controls, assigns its imperative 360 controls to this.controls
        if (!this.controls || !this.controls.render) {
            return;
        }

        const { showAnnotationsDrawingCreate: canDraw } = this.options;
        const canAnnotate =
            this.areNewAnnotationsEnabled() && this.hasAnnotationCreatePermission() && this.videoAnnotationsEnabled;

        const annotationsEnabled = !!this.annotator && this.videoAnnotationsEnabled;
        // Videos without a frame rate open in Standard and leave the saved format for the next video
        const isTimeFormatRemembered = this.getFps() !== undefined;
        const sharedProps = {
            annotationColor: this.annotationModule.getColor(),
            annotationMode: this.annotationControlsFSM.getMode(),
            aspectRatio: this.aspect,
            audioTrack: this.selectedAudioTrack,
            audioTracks: this.audioTracks,
            autoplay: this.isAutoplayEnabled(),
            bufferedRange: this.mediaEl.buffered,
            canChangeTimeFormat: this.featureEnabled('frameStep.enabled'),
            currentTime: this.scrubTime ?? this.mediaEl.currentTime,
            durationTime: this.mediaEl.duration,
            experiences: this.experiences,
            filmstripInterval: this.filmstripInterval,
            filmstripSheets: this.getFilmstripV2Sheets(),
            filmstripUrl: this.filmstripUrl,
            fps: this.getFps(),
            guide: this.selectedGuide,
            isGuidesEnabled: this.isVideoPlayerV2,
            hasDrawing: canDraw,
            hasRegion: canAnnotate,
            isAutoGeneratedSubtitles: !!this.autoCaptionDisplayer,
            isFullscreenInControlsBar: this.isFullscreenInControlsBar,
            isHDSupported: this.hdVideoId !== -1,
            isNarrowVideo: this.isNarrowVideo,
            isPlaying: !this.mediaEl.paused || this.shouldResumeAfterScrub,
            mediaEl: this.mediaEl,
            movePlayback: this.movePlayback,
            onAnnotationColorChange: this.handleAnnotationColorChange,
            onAnnotationModeClick: this.handleAnnotationControlsClick,
            onAnnotationModeEscape: this.handleAnnotationControlsEscape,
            onAudioTrackChange: this.setAudioTrack,
            onAutoplayChange: this.setAutoplay,
            onFullscreenToggle: this.toggleFullscreen,
            onGuideChange: this.setGuide,
            onMuteChange: this.toggleMute,
            onPlayPause: this.handlePlayRequest,
            onQualityChange: this.setQuality,
            onRateChange: this.setRate,
            ...(this.isSeekPreviewEnabled() && {
                onHoverTimeChange: this.schedulePrefetchAt,
                onScrub: this.handleScrub,
                onScrubEnd: this.handleScrubEnd,
                onScrubStart: this.handleScrubStart,
            }),
            onSubtitleChange: this.setSubtitle,
            onSubtitlesToggle: this.toggleSubtitles,
            onTimeChange: this.handleTimeupdateFromMediaControls,
            onTimeFormatChange: isTimeFormatRemembered ? this.setTimeFormat : undefined,
            onVolumeChange: this.setVolume,
            quality: this.selectedQuality,
            rate: this.getRate(),
            shuttleDirection: this.shuttleDirection,
            shuttleRate: this.shuttleRate,
            subtitle: this.getSubtitleId(),
            subtitles: this.textTracks,
            timeFormat: isTimeFormatRemembered ? this.getTimeFormat() : undefined,
            videoAnnotationsEnabled: annotationsEnabled,
            volume: this.mediaEl.volume,
        };

        if (this.isVideoPlayerV2 && this.guidesRoot) {
            this.guidesRoot.render(<VideoGuidesOverlay guide={this.selectedGuide} mediaEl={this.mediaEl} />);
        }

        if (this.isVideoControlsV2Enabled()) {
            this.controls.render(
                <VideoControlsV2
                    commentMarkers={this.commentMarkers}
                    onCommentMarkerClick={this.handleCommentMarkerClick}
                    {...this.getCommentRangeProps()}
                    {...sharedProps}
                    {...this.getVideoControlsV2Props()}
                    onPlayNextChange={this.setPlayNext}
                    onScrubberResize={this.handleScrubberResize}
                    playNext={this.isPlayNextEnabled()}
                    isBlueprintEnabled={this.isBlueprintMediaControlsEnabled()}
                />,
            );
            return;
        }

        this.controls.render(<VideoControls {...sharedProps} hasHighlight={false} isPlayingHD={this.isPlayingHD()} />);
    }
}

export default DashViewer;
