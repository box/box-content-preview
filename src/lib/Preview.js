/* eslint-disable import/first */
import EventEmitter from 'events';
import cloneDeep from 'lodash/cloneDeep';
import throttle from 'lodash/throttle';
/* eslint-enable import/first */
import Api from './api';
import Browser from './Browser';
import { isNpmBuild } from './isNpmBuild';
import Logger from './Logger';
import loaderList from './loaders';
import Cache from './Cache';
import { ComparisonBannerRoot } from './ComparisonBanner';
import PreviewError from './PreviewError';
import PreviewErrorViewer from './viewers/error/PreviewErrorViewer';
import { dropHeldImage, releaseHeldImage } from './viewers/image/imageNavigationTransition';
import PreviewPerf from './PreviewPerf';
import PreviewUI from './PreviewUI';
import getTokens from './tokens';
import Timer from './Timer';
import { setLanguage, setMessages } from './translations';
import {
    getProp,
    decodeKeydown,
    getHeaders,
    findScriptLocation,
    appendQueryParams,
    stripAuthFromString,
    isValidFileId,
    isBoxWebApp,
    convertWatermarkPref,
} from './util';
import {
    getURL,
    getDownloadURL,
    checkPermission,
    checkFeature,
    checkFileValid,
    cacheFile,
    uncacheFile,
    isWatermarked,
    getCachedFile,
    getRepresentation,
    normalizeFileVersion,
    canDownload,
    shouldDownloadWM,
} from './file';
import {
    ANNOTATOR_VIEW_MODES,
    API_HOST,
    APP_HOST,
    CLASS_NAVIGATION_VISIBILITY,
    ERROR_CODE_403_FORBIDDEN_BY_POLICY,
    PERMISSION_PREVIEW,
    PRELOAD_REP_NAME,
    PREVIEW_SCRIPT_NAME,
    X_REP_HINT_BASE,
    X_REP_HINT_DOC_THUMBNAIL,
    X_REP_HINT_IMAGE,
    X_REP_HINT_VIDEO_DASH,
    X_REP_HINT_VIDEO_DASH_EXTRACTED_TEXT,
    X_REP_HINT_VIDEO_DASH_FILMSTRIP_V2,
    X_REP_HINT_VIDEO_MP4,
    X_REP_HINT_WAVEFORM,
    AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES,
    AUDIO_PLAYER_V2,
    BLUEPRINT_MIGRATION_ARCHIVE,
    BLUEPRINT_MIGRATION_CONTROLS_BAR,
    BLUEPRINT_MIGRATION_MEDIA_CONTROLS,
    BLUEPRINT_MIGRATION_SUPPORTING_UI,
    DXF_PREVIEW,
    FILE_OPTION_FILE_VERSION_ID,
    IMAGE_VIEWER_NAME,
    USE_FILMSTRIP_V2,
    VIDEO_PLAYER_V2,
    VIDEO_VIEWER_NAMES,
} from './constants';
import {
    CACHE_STATUS,
    DURATION_METRIC,
    ERROR_CODE,
    FIRST_RENDER_METRIC,
    LOAD_METRIC,
    PREVIEW_DOWNLOAD_ATTEMPT_EVENT,
    PREVIEW_END_EVENT,
    PREVIEW_ERROR,
    PREVIEW_METRIC,
    PREVIEW_PRELOAD_OUTCOME_EVENT,
    RENDER_METRIC,
    VIEWER_EVENT,
} from './events';
import { getClientLogDetails, getISOTime } from './logUtils';
import { isFeatureEnabled } from './featureChecking';
import './Preview.scss';

const DEFAULT_DISABLED_VIEWERS = ['Office']; // viewers disabled by default
const PREFETCH_COUNT = 4; // number of files to prefetch
const MOUSEMOVE_THROTTLE_MS = 1500; // for showing or hiding the navigation icons
const RETRY_COUNT = 3; // number of times to retry network request for a file
const KEYDOWN_EXCEPTIONS = ['INPUT', 'SELECT', 'TEXTAREA']; // Ignore keydown events on these elements
const LOG_RETRY_TIMEOUT_MS = 500; // retry interval for logging preview event
const LOG_RETRY_COUNT = 3; // number of times to retry logging preview event
const MS_IN_S = 1000; // ms in a sec
// Longest believable load. Well past the 3m viewer load timeout plus a slow conversion, but far below the
// hours or days a load "takes" when the device sleeps mid-load and the clock keeps running.
const MAX_LOAD_TIME_MS = 10 * 60 * MS_IN_S;
const DEFERRED_DASH_REFRESH_TIMEOUT_MS = 5000;
const SUPPORT_URL = 'https://support.box.com';

const CARET_KEYS = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'];

const isHotkeyFromReadOnlyPdfFormField = ({ key, target }) =>
    !!target.readOnly && !!target.closest?.('.annotationLayer') && !CARET_KEYS.includes(key);

// document.currentScript is this file only while it evaluates.
let PREVIEW_LOCATION = {};
if (!isNpmBuild()) {
    try {
        PREVIEW_LOCATION = findScriptLocation(PREVIEW_SCRIPT_NAME, document.currentScript);
    } catch (e) {
        PREVIEW_LOCATION = {};
    }
}

class Preview extends EventEmitter {
    /** @property {Api} - Previews Api instance used for XHR calls  */
    api = new Api();

    /** @property {boolean} - Whether preview is open */
    open = false;

    /** @property {Object} - Analytics that span across preview sessions */
    count = {
        success: 0, // Counts how many previews have happened overall
        error: 0, // Counts how many errors have happened overall
        navigation: 0, // Counts how many previews have happened by prev next navigation
    };

    /** @property {Object} - Current file being previewed */
    file = {};

    /** @property {Object} - User-specified preview options */
    previewOptions = {};

    /** @property {Object} - Parsed & computed preview options */
    options = {};

    /** @property {Object} - Map of disabled viewer names */
    disabledViewers = {};

    /** @property {Object} - Current viewer instance */
    viewer;

    /** @property {string[]} - List of file IDs to preview */
    collection = [];

    /** @property {AssetLoader[]} - List of asset loaders */
    loaders = loaderList;

    /** @property {Logger} - Logger instance */
    logger;

    /** @property {number} - Number of times a particular preview has been retried */
    retryCount = 0;

    /** @property {number} - Number of times a particular logging call cas been retried */
    logRetryCount = 0;

    /** @property {number} - Reference to preview retry timeout */
    retryTimeout;

    /** @property {number} - Monotonic ID incremented per load/destroy to ignore stale file-info responses */
    loadId = 0;

    /** @property {number|null} - Load ID whose viewer mount was deferred while refreshing for a DASH rep */
    deferredDashRefreshLoadId = null;

    /** @property {number} - Bounded timeout handle for falling back to cached MP4 during deferred DASH refresh */
    dashRefreshTimeout;

    /** @property {HTMLElement} - Preview DOM container */
    container;

    /** @property {ComparisonBannerRoot} - Version comparison banner */
    comparisonBannerRoot;

    /** @property {Function} - Throttled mousemove handler */
    throttledMousemoveHandler;

    /** @property {Cache} - Preview's cache instance */
    cache;

    /** @property {PreviewUI} - Preview's UI instance */
    ui;

    //--------------------------------------------------------------------------
    // Public
    //--------------------------------------------------------------------------

    /**
     * [constructor]
     *
     * @return {Preview} Preview instance
     */
    constructor() {
        super();

        DEFAULT_DISABLED_VIEWERS.forEach(viewerName => {
            this.disabledViewers[viewerName] = 1;
        });

        this.location = PREVIEW_LOCATION;

        this.cache = new Cache();
        this.ui = new PreviewUI();
        this.browserInfo = Browser.getBrowserInfo();

        // Bind context for callbacks
        this.download = this.download.bind(this);
        this.print = this.print.bind(this);
        this.handleTokenResponse = this.handleTokenResponse.bind(this);
        this.handleFileInfoResponse = this.handleFileInfoResponse.bind(this);
        this.handleFetchError = this.handleFetchError.bind(this);
        this.handleViewerEvents = this.handleViewerEvents.bind(this);
        this.handleViewerMetrics = this.handleViewerMetrics.bind(this);
        this.triggerError = this.triggerError.bind(this);
        this.throttledMousemoveHandler = this.getGlobalMousemoveHandler().bind(this);
        this.navigateLeft = this.navigateLeft.bind(this);
        this.navigateRight = this.navigateRight.bind(this);
        this.keydownHandler = this.keydownHandler.bind(this);
    }

    /**
     * [destructor]
     *
     * @return {void}
     */
    destroy() {
        clearTimeout(this.retryTimeout);
        clearTimeout(this.dashRefreshTimeout);
        this.loadId += 1;
        this.deferredDashRefreshLoadId = null;

        // Log all load metrics
        this.emitLoadMetrics();

        // Destroy viewer
        if (this.viewer && typeof this.viewer.destroy === 'function') {
            // Log a preview end event
            if (this.file && this.file.id) {
                const previewDurationTag = Timer.createTag(this.file.id, DURATION_METRIC);
                const previewDurationTimer = Timer.get(previewDurationTag);
                Timer.stop(previewDurationTag);
                const previewDuration = previewDurationTimer ? previewDurationTimer.elapsed : null;
                Timer.reset(previewDurationTag);

                this.emitLogEvent(PREVIEW_METRIC, {
                    event_name: PREVIEW_END_EVENT,
                    value: previewDuration,
                });
            }

            // Eject http interceptors
            this.api.ejectInterceptors();

            this.viewer.destroy();
        }

        this.viewer = undefined;
        Preview.resin = null;
    }

    /**
     * Primary function for showing a preview of a file.
     *
     * @public
     * @param {string|Object} fileIdOrFile - Box File ID or well-formed Box File object
     * @param {string|Function} token - Access token string or generator function
     * @param {Object} [options] - Optional preview options
     * @return {void}
     */
    show(fileIdOrFile, token, options = {}) {
        // Save a reference to the options to be re-used later.
        // Token should either be a function or a string.
        // Token can also be null or undefined for offline use case.
        // But it cannot be a random object.
        if (token === null || typeof token !== 'object') {
            // npm consumers have no CDN-served pdfjs at runtime; force the bundled npm pdfjs path.
            const finalOptions = isNpmBuild()
                ? { ...options, features: { ...(options.features || {}), useNpmPdfjs: true } }
                : options;
            this.previewOptions = { ...finalOptions, token };
        } else {
            throw new Error('Bad access token!');
        }

        // Initalize performance observers
        this.perf = new PreviewPerf();

        // Update the optional file navigation collection and caches
        // if proper valid file objects were passed in.
        this.updateCollection(options.collection);

        // Parse the preview options
        this.parseOptions(this.previewOptions);

        // /preview.js parses to locale ''. Throw only when locale is absent.
        if (getProp(this.location, 'locale') == null) {
            throw new Error('Missing preview location. Load preview.js, or pass location to show().');
        }

        // Load the preview
        this.load(fileIdOrFile);
    }

    /**
     * Destroys and hides the preview.
     *
     * @public
     * @return {void}
     */
    hide() {
        // Indicate preview is closed
        this.open = false;

        // Destroy the viewer and cleanup preview
        this.destroy();
        releaseHeldImage();

        // Destroy pefromance observers
        if (this.perf) {
            this.perf.destroy();
        }

        this.destroyComparisonBanner();

        // Clean the UI
        this.ui.cleanup();

        // Nuke the file
        this.file = undefined;
    }

    /**
     * Reloads the current preview. Cleans up existing preview and re-loads from cache.
     * Note that reload() will not do anything if either:
     *   - skipServerUpdate is true (either passed in or defined in preview options) AND cached file is not valid
     *   - skipServerUpdate is false AND there is no cached file ID
     *
     * @public
     * @param {boolean} skipServerUpdate - Whether or not to update file info from server
     * @return {void}
     */
    reload(skipServerUpdate) {
        // If not passed in, default to Preview option for skipping server update
        if (typeof skipServerUpdate === 'undefined') {
            // eslint-disable-next-line
            skipServerUpdate = this.options.skipServerUpdate;
        }

        // Reload preview without fetching updated file info from server
        if (skipServerUpdate) {
            if (!checkFileValid(this.file)) {
                return;
            }

            this.destroy();
            this.setupUI();
            this.loadViewer();

            // Fetch file info from server and reload preview
        } else {
            if (!this.file.id) {
                return;
            }

            this.load(this.file.id);
        }
    }

    /**
     * Updates files to navigate between. Collection can be of files
     * or file ids or a mix. We normalize here to file ids for easier
     * indexing and cache only the well-formed file objects if provided.
     *
     * @public
     * @param {string[]} [collection] - Updated collection of file or file IDs
     * @return {void}
     */
    updateCollection(collection) {
        const fileOrIds = Array.isArray(collection) ? collection : [];
        const files = [];
        const fileIds = [];

        fileOrIds.forEach(fileOrId => {
            if (fileOrId && isValidFileId(fileOrId)) {
                // String id found in the collection
                fileIds.push(fileOrId.toString());
            } else if (fileOrId && typeof fileOrId === 'object' && isValidFileId(fileOrId.id)) {
                // Possible well-formed file object found in the collection
                const wellFormedFileObj = { ...fileOrId, id: fileOrId.id.toString() };
                fileIds.push(wellFormedFileObj.id);
                files.push(wellFormedFileObj);
            } else {
                throw new Error('Bad collection provided!');
            }
        });

        // Update the cache with possibly well-formed file objects.
        this.updateFileCache(files);

        // Collection always uses string ids for easier indexing.
        this.collection = fileIds;

        // Since update collection is a public method, it can be
        // called anytime to update navigation. If we are showing
        // a preview already show or hide the navigation arrows.
        if (this.file) {
            this.ui.showNavigation(this.file.id, this.collection);
        }
    }

    /**
     * Updates the file cache with the provided file metadata. Can be used to
     * improve performance if file metadata can be fetched at some point before
     * a file is previewed. Note that we only do simple validation that the
     * expected properties exist before caching.
     *
     * @public
     * @param {Object[]|Object} [fileMetadata] - Array or single file metadata to cache
     * @return {void}
     */
    updateFileCache(fileMetadata = []) {
        let files = fileMetadata;
        if (!Array.isArray(files)) {
            files = [fileMetadata];
        }

        files.forEach(file => {
            if (file.watermark_info && file.watermark_info.is_watermarked) {
                return;
            }

            if (checkFileValid(file)) {
                cacheFile(this.cache, file);
            } else {
                const message = '[Preview SDK] Tried to cache invalid file';
                // eslint-disable-next-line
                console.error(`${message}: `, file);

                const err = new PreviewError(ERROR_CODE.INVALID_CACHE_ATTEMPT, message, { file });
                this.emitPreviewError(err);
            }
        });
    }

    /**
     * Returns the current viewer.
     *
     * @public
     * @return {Object|undefined} Current viewer
     */
    getCurrentViewer() {
        return this.viewer;
    }

    /**
     * Returns the current file being previewed.
     *
     * @public
     * @return {Object|null} Current file
     */
    getCurrentFile() {
        return this.file;
    }

    /**
     * Returns the current collection of files that preview is aware of.
     *
     * @public
     * @return {Object|null} Current collection
     */
    getCurrentCollection() {
        return this.collection;
    }

    /**
     * Switches between annotation and bounding box view modes.
     *
     * @private
     * @param {string} viewMode - 'annotations' or 'boundingBoxes'
     * @return {void}
     */
    setAnnotatorViewMode(viewMode) {
        const VALID_VIEW_MODES = [ANNOTATOR_VIEW_MODES.ANNOTATIONS, ANNOTATOR_VIEW_MODES.BOUNDING_BOXES];
        if (!VALID_VIEW_MODES.includes(viewMode)) {
            return;
        }

        if (this.viewer.annotator?.setViewMode) {
            // Update internal state
            this.viewer.currentAnnotatorViewMode = viewMode;
            // Update annotator
            this.viewer.annotator.setViewMode(viewMode);
            // Update toolbar to show/hide annotation buttons based on new view mode
            if (this.viewer.renderUI) {
                this.viewer.renderUI();
            }
        }
    }

    /**
     * Hides bounding box highlights by switching the annotator back to annotations view mode.
     *
     * @public
     * @return {void}
     */
    hideBoundingBoxHighlights() {
        this.setAnnotatorViewMode(ANNOTATOR_VIEW_MODES.ANNOTATIONS);
    }

    /**
     * Switches to bounding box mode, sets the given bounding boxes, selects the first one,
     * and scrolls to it. Convenience method that combines setAnnotatorViewMode, setBoundingBoxHighlights,
     * and selectBoundingBoxHighlight.
     *
     * @public
     * @param {Object[]} boundingBoxes - Array of bounding box objects with id, x, y, width, height, pageNumber
     * @return {void}
     */
    showBoundingBoxHighlights(boundingBoxes = []) {
        if (
            !this.options.enableBoundingBoxHighlights ||
            !this.viewer?.annotator ||
            !this.viewer.annotator.setViewMode ||
            !this.viewer.annotator.setBoundingBoxHighlights ||
            !this.viewer.annotator.selectBoundingBoxHighlight
        ) {
            return;
        }

        const firstBoundingBoxId = boundingBoxes[0]?.id;

        if (!firstBoundingBoxId) {
            return;
        }

        // Update the annotator view mode and set the bounding boxes
        this.setAnnotatorViewMode(ANNOTATOR_VIEW_MODES.BOUNDING_BOXES);

        // Set the bounding boxes and select the first one
        this.viewer.annotator.setBoundingBoxHighlights(boundingBoxes);
        this.viewer.annotator.selectBoundingBoxHighlight(firstBoundingBoxId);
    }

    /**
     * Returns the list of viewers that Preview supports.
     *
     * @public
     * @return {string[]} List of supported viewers
     */
    getViewers() {
        let viewers = [];
        this.loaders.forEach(loader => {
            viewers = viewers.concat(loader.getViewers());
        });
        return viewers;
    }

    /**
     * Disables one or more viewers.
     *
     * @public
     * @param {string|string[]} viewers - destroys the container contents
     * @return {void}
     */
    disableViewers(viewers) {
        if (Array.isArray(viewers)) {
            viewers.forEach(viewer => {
                this.disabledViewers[viewer] = 1;
            });
        } else if (viewers) {
            this.disabledViewers[viewers] = 1;
        }
    }

    /**
     * Enables one or more viewers.
     *
     * @public
     * @param {string|string[]} viewers - destroys the container contents
     * @return {void}
     */
    enableViewers(viewers) {
        if (Array.isArray(viewers)) {
            viewers.forEach(viewer => {
                delete this.disabledViewers[viewer];
            });
        } else if (viewers) {
            delete this.disabledViewers[viewers];
        }
    }

    /**
     * Disables keyboard shortcuts / hotkeys for Preview.
     *
     * @public
     * @return {void}
     */
    disableHotkeys() {
        this.options.useHotkeys = false;
    }

    /**
     * Enables keyboard shortcuts / hotkeys for Preview.
     *
     * @public
     * @return {void}
     */
    enableHotkeys() {
        this.options.useHotkeys = true;
    }

    /**
     * Resizes the preview.
     *
     * @public
     * @return {void}
     */
    resize() {
        if (this.viewer && typeof this.viewer.resize === 'function') {
            this.viewer.resize();
        }
    }

    /**
     * Checks if the file being previewed supports printing.
     *
     * @public
     * @return {boolean}
     */
    canPrint() {
        return !!canDownload(this.file, this.options) && checkFeature(this.viewer, 'print');
    }

    /**
     * Prints the file being previewed if the viewer supports printing.
     *
     * @public
     * @return {void}
     */
    print() {
        if (this.canPrint()) {
            this.viewer.print();
        }
    }

    /**
     * Downloads the file being previewed.
     *
     * @public
     * @return {void}
     */
    download() {
        const downloadErrorMsg = __('notification_cannot_download');
        const downloadErrorDueToPolicyMsg = __('notification_cannot_download_due_to_policy');

        if (!canDownload(this.file, this.options)) {
            this.ui.showNotification(downloadErrorMsg, null, false, 'error');
            return;
        }

        // Make sure to append any optional query params to requests
        const { apiHost, queryParams } = this.options;

        // If we should download the watermarked representation of the file, generate the representation URL, force
        // the correct content disposition, and download
        if (shouldDownloadWM(this.file, this.options)) {
            const contentUrlTemplate = getProp(this.viewer.getRepresentation(), 'content.url_template');
            if (!contentUrlTemplate) {
                this.ui.showNotification(downloadErrorMsg, null, false, 'error');
                return;
            }

            // This allows the browser to download representation content
            const params = { response_content_disposition_type: 'attachment', ...queryParams };
            const downloadUrl = appendQueryParams(
                this.viewer.createContentUrlV2(contentUrlTemplate, this.viewer.getAssetPath()),
                params,
            );

            this.api
                .get(downloadUrl, { type: 'blob', headers: this.getRequestHeaders() })
                .then(data => {
                    const blob = data instanceof Blob ? data : new Blob([data]);
                    const blobUrl = URL.createObjectURL(blob);
                    const anchor = document.createElement('a');
                    anchor.href = blobUrl;
                    anchor.download = (this.file && this.file.name) || 'download';
                    document.body.appendChild(anchor);
                    anchor.click();
                    document.body.removeChild(anchor);
                    URL.revokeObjectURL(blobUrl);
                })
                .catch(error => {
                    const code = getProp(error, 'response.data.code');
                    const msg =
                        code === ERROR_CODE_403_FORBIDDEN_BY_POLICY ? downloadErrorDueToPolicyMsg : downloadErrorMsg;
                    this.ui.showNotification(msg, null, false, 'error');
                });

            // Otherwise, get the content download URL of the original file and download
        } else {
            const getDownloadUrl = appendQueryParams(getDownloadURL(this.file.id, apiHost), queryParams);
            this.api
                .get(getDownloadUrl, { headers: this.getRequestHeaders() })
                .then(data => {
                    const downloadUrl = appendQueryParams(data.download_url, queryParams);
                    this.api.reachability.downloadWithReachabilityCheck(downloadUrl);
                })
                .catch(error => {
                    const code = getProp(error, 'response.data.code');
                    const msg =
                        code === ERROR_CODE_403_FORBIDDEN_BY_POLICY ? downloadErrorDueToPolicyMsg : downloadErrorMsg;
                    this.ui.showNotification(msg, null, false, 'error');
                });
        }

        this.emitLogEvent(PREVIEW_METRIC, {
            event_name: PREVIEW_DOWNLOAD_ATTEMPT_EVENT,
            value: this.viewer ? this.viewer.getLoadStatus() : null,
        });
    }

    /**
     * Updates the token Preview uses. Passed in parameter can either be a
     * string token or token generation function. See tokens.js.
     *
     * @public
     * @param {string|Function} tokenOrTokenFunc - Either an access token or token
     * generator function
     * @param {boolean} [reload] - Whether or not to reload the current preview
     * with the updated token, defaults to true
     * @return {void}
     */
    updateToken(tokenOrTokenFunc, reload = true) {
        this.previewOptions.token = tokenOrTokenFunc;

        if (reload) {
            this.reload(false); // Fetch file info from server and reload preview with updated token
        }
    }

    /**
     * Prefetches a file's viewer assets and content if possible so the browser
     * can cache the content and significantly improve preview load time. If
     * preload is true, we don't prefetch the file's actual content and instead
     * prefetch a lightweight representation, aka preload, of the file so that
     * can be shown while the full preview is loading. For example, a document's
     * preload representation is a jpg of the first page.
     *
     * Note that for prefetching to work, the same authentication params (token,
     * shared link, shared link password) must be used when prefetching and
     * when the actual view happens.
     *
     * @public
     * @param {Object} options - Prefetch options
     * @param {string} options.fileId - Box file ID (do not also pass a file version ID)
     * @param {string} options.fileVersionId - Box file version ID (do not also pass a file ID)
     * @param {string} options.token - Access token
     * @param {string} options.sharedLink - Shared link
     * @param {string} options.sharedLinkPassword - Shared link password
     * @param {boolean} options.preload - Is this prefetch for a preload
     * @param {string} token - Access token
     * @return {Promise<boolean|undefined>} Whether the viewer fetched the file's content, or undefined when
     * nothing was fetched or the viewer does not report it
     */
    prefetch({
        fileId,
        fileVersionId,
        token,
        sharedLink = '',
        sharedLinkPassword = '',
        preload = false,
        isDocFirstPrefetchEnabled = false,
        docFirstPagesConfig = null,
    }) {
        let file;
        let loader;
        let viewer;

        // Determining the viewer could throw an error
        try {
            file = getCachedFile(this.cache, { fileId, fileVersionId });
            loader = file ? this.getLoader(file) : null;
            viewer = loader ? loader.determineViewer(file, undefined, this.options.viewers) : null;
            if (!viewer) {
                return Promise.resolve(undefined);
            }
        } catch (err) {
            const message = `Error prefetching file ID ${fileId} - ${err}`;
            // eslint-disable-next-line
            console.error(message);

            const error = new PreviewError(ERROR_CODE.PREFETCH_FILE, message, {}, err.message);
            this.emitPreviewError(error);

            return Promise.resolve(undefined);
        }

        const options = {
            viewer,
            file,
            token,
            // Viewers may ignore this representation when prefetching a preload
            representation: loader.determineRepresentation(file, viewer),
        };

        // If we are prefetching for preload, shared link and password are not set on
        // the global this.options for the viewers to use, so we must explicitly pass
        // them in
        if (preload) {
            options.sharedLink = sharedLink;
            options.sharedLinkPassword = sharedLinkPassword;
            options.isDocFirstPrefetchEnabled = isDocFirstPrefetchEnabled;
            options.docFirstPagesConfig = docFirstPagesConfig;
        }

        const viewerInstance = new viewer.CONSTRUCTOR(this.createViewerOptions(options));
        if (typeof viewerInstance.prefetch !== 'function') {
            return Promise.resolve(undefined);
        }
        return Promise.resolve(
            viewerInstance.prefetch({
                assets: true,
                // Prefetch preload if explicitly requested or if viewer has 'preload' option set
                preload: preload || !!viewerInstance.getViewerOption('preload'),
                // Don't prefetch file's representation content if this is for preload
                content: !preload,
            }),
        );
    }

    /**
     * Prefetches static viewer assets for the specified viewers.
     *
     * @public
     * @param {string[]} [viewerNames] - Names of viewers to prefetch, defaults to none
     * @return {void}
     */
    prefetchViewers(viewerNames = []) {
        this.getViewers()
            .filter(viewer => viewerNames.includes(viewer.NAME))
            .forEach(viewer => {
                const viewerInstance = new viewer.CONSTRUCTOR(
                    this.createViewerOptions({
                        viewer,
                    }),
                );

                if (typeof viewerInstance.prefetch === 'function') {
                    viewerInstance.prefetch({
                        assets: true,
                        preload: false,
                        content: false,
                    });
                }
            });
    }

    /**
     * Prefetches static viewer assets for the specified viewers.
     *
     * @public
     * @param {string[]} [viewerNames] - Names of viewers to load assets for, defaults to none
     * @param {Object} [options] - Options forwarded to the viewer's loadViewerAssets
     * @return {void}
     */
    loadViewers(viewerNames = [], options = {}) {
        this.getViewers()
            .filter(viewer => viewerNames.includes(viewer.NAME))
            .forEach(viewer => {
                const viewerInstance = new viewer.CONSTRUCTOR(
                    this.createViewerOptions({
                        viewer,
                    }),
                );

                if (typeof viewerInstance.loadViewerAssets === 'function') {
                    viewerInstance.loadViewerAssets(options);
                }
            });
    }

    //--------------------------------------------------------------------------
    // Private
    //--------------------------------------------------------------------------

    /**
     * Initial method for loading a preview.
     *
     * @private
     * @param {string|Object} fileIdOrFile - Box File ID or well-formed Box File object
     * @return {void}
     */
    load(fileIdOrFile) {
        // Clean up any existing previews before loading
        this.destroy();

        // Indicate preview is open
        this.open = true;

        // Init performance logging
        this.logger = new Logger(this.location.locale, this.browserInfo, this.options.clientName);
        this.loadMetricsEmitted = false;

        // Clear any existing retry timeouts
        clearTimeout(this.retryTimeout);

        // Save reference to the currently shown file ID and file version ID, if any
        const currentFileId = this.file ? this.file.id : undefined;
        const currentFileVersionId = this.file && this.file.file_version ? this.file.file_version.id : undefined;

        // Save reference to file version we want to load, if any
        const fileVersionId = this.getFileOption(fileIdOrFile, FILE_OPTION_FILE_VERSION_ID) || '';

        // Check what was passed to preview.show()—string file ID or some file object
        if (typeof fileIdOrFile === 'string' || typeof fileIdOrFile === 'number') {
            const fileId = fileIdOrFile.toString();

            // If we want to load by file version ID, use that as key for cache
            const cacheKey = fileVersionId ? { fileVersionId } : { fileId };

            // If file info is not cached, create a 'bare' file object that we populate with data from the server later
            const bareFile = { id: fileId };
            if (fileVersionId) {
                bareFile.file_version = {
                    id: fileVersionId,
                };
            }

            this.file = getCachedFile(this.cache, cacheKey) || bareFile;

            // Use well-formed file object if available
        } else if (checkFileValid(fileIdOrFile)) {
            this.file = fileIdOrFile;

            // File is not a well-formed file object but has a file ID and/or file version ID (e.g. Content Explorer)
        } else if (fileIdOrFile && typeof fileIdOrFile.id === 'string') {
            /* eslint-disable camelcase */
            const { id, file_version } = fileIdOrFile;

            this.file = { id };
            if (file_version) {
                this.file.file_version = {
                    id: file_version.id,
                };
            }
            /* eslint-enable camelcase */
        } else {
            throw new PreviewError(
                ERROR_CODE.BAD_INPUT,
                __('error_generic'),
                {},
                'File is not a well-formed Box File object. See FILE_FIELDS in file.js for a list of required fields.',
            );
        }

        dropHeldImage(this.file.id);

        // Start the preview load and render timers when the user starts to perceive preview's load
        Timer.start(Timer.createTag(this.file.id, LOAD_METRIC.previewLoadTime));
        Timer.start(Timer.createTag(this.file.id, RENDER_METRIC));
        const firstRenderTag = Timer.createTag(this.file.id, FIRST_RENDER_METRIC);
        Timer.reset(firstRenderTag);
        Timer.start(firstRenderTag);

        // If file version ID is specified, increment retry count if it matches current file version ID
        if (fileVersionId) {
            if (fileVersionId === currentFileVersionId) {
                this.retryCount += 1;
            } else {
                this.retryCount = 0;
            }

            // Otherwise, increment retry count if file ID to load matches current file ID
        } else if (this.file.id === currentFileId) {
            this.retryCount += 1;

            // Otherwise, reset retry count
        } else {
            this.retryCount = 0;
        }

        // Eject any previous interceptors
        this.api.ejectInterceptors();

        // Check to see if there are http interceptors and load them
        if (this.options.responseInterceptor) {
            this.api.addResponseInterceptor(this.options.responseInterceptor);
        }

        if (this.options.requestInterceptor) {
            this.api.addRequestInterceptor(this.options.requestInterceptor);
        }

        // @TODO: This may not be the best way to detect if we are offline. Make sure this works well if we decided to
        // combine Box Elements + Preview. This could potentially break if we have Box Elements fetch the file object
        // and pass the well-formed file object directly to the preview library to render.
        const isPreviewOffline = typeof fileIdOrFile === 'object' && this.options.skipServerUpdate;
        if (isPreviewOffline) {
            this.handleTokenResponse({});
        } else {
            // Fetch access tokens before proceeding
            const requestLoadId = this.loadId;
            getTokens(this.file.id, this.previewOptions.token)
                .then(tokenMap => {
                    if (!this.open || requestLoadId !== this.loadId) {
                        return;
                    }
                    this.handleTokenResponse(tokenMap);
                })
                .catch(err => {
                    if (!this.open || requestLoadId !== this.loadId) {
                        return;
                    }
                    this.handleFetchError(err);
                });
        }
    }

    /**
     * Loads preview for the current file given access tokens.
     *
     * @private
     * @param {Object} tokenMap - Map of file ID to access token
     * @return {void}
     */
    handleTokenResponse(tokenMap) {
        // Set the authorization token
        this.options.token = tokenMap[this.file.id];

        // Do nothing if container is already setup and in the middle of retrying
        if (!(this.ui.isSetup() && this.retryCount > 0)) {
            this.setupUI();
        }

        // Load from cache if the current file is valid, otherwise load file info from server
        if (checkFileValid(this.file)) {
            // Save file in cache. This also adds the 'ORIGINAL' representation. It is required to preview files offline
            cacheFile(this.cache, this.file);
            this.loadFromCache();
        } else {
            this.loadFromServer();
        }
    }

    /**
     * Sets up preview shell and navigation and starts progress.
     *
     * @private
     * @return {void}
     */
    setupUI() {
        this.destroyComparisonBanner();

        // Setup the shell
        this.container = this.ui.setup(
            this.options,
            this.keydownHandler,
            this.navigateLeft,
            this.navigateRight,
            this.throttledMousemoveHandler,
        );

        // Set up the notification
        this.ui.setupNotification(this.options.features);

        this.updateComparisonBanner();

        // Update navigation
        this.ui.showNavigation(this.file.id, this.collection);

        // Setup loading indicator
        this.ui.showLoadingIcon(this.file.extension);
        this.ui.showLoadingIndicator();

        // Start the preview duration timer when the user starts to perceive preview's load
        const previewDurationTag = Timer.createTag(this.file.id, DURATION_METRIC);
        Timer.start(previewDurationTag);
    }

    /**
     * @public
     * @param {Object} [mode]
     * @param {boolean} [mode.isComparing] - This Preview is in a comparison (not “current pane”)
     * @param {boolean} [mode.isComparedPreview] - Compared (previous version) pane; implies isComparing
     * @return {void}
     */
    setComparisonMode(mode = {}) {
        if ('isComparedPreview' in mode) {
            this.options.isComparedPreview = !!mode.isComparedPreview;
        }
        if ('isComparing' in mode) {
            this.options.isComparing = !!mode.isComparing;
        }
        if (this.options.isComparedPreview) {
            this.options.isComparing = true;
        }
        this.updateComparisonBanner();
    }

    /**
     * @private
     * @return {void}
     */
    updateComparisonBanner() {
        const { comparisonBanner, isComparing } = this.options;
        const isComparedPreview = !!this.options.isComparedPreview;

        if (!isComparing && !isComparedPreview) {
            this.destroyComparisonBanner();
            return;
        }

        if (!this.container) {
            return;
        }

        if (!this.comparisonBannerRoot) {
            this.comparisonBannerRoot = new ComparisonBannerRoot(this.container);
        }

        const {
            currentFileVersion,
            previousFileVersion,
            onCloseComparison,
            onDelete,
            onDownload: onDownloadVersion,
            onMakeCurrent,
            onOpenFullPreview,
        } = comparisonBanner || {};

        // Videos always lower the lights; MP3 is dark only on the v2 player.
        const viewerName = getProp(this.viewer, 'options.viewer.NAME', '');
        const isOnDark =
            VIDEO_VIEWER_NAMES.indexOf(viewerName) > -1 ||
            (viewerName === 'MP3' && !!getProp(this.viewer, 'isAudioPlayerV2'));

        this.comparisonBannerRoot.render(isComparedPreview ? previousFileVersion : currentFileVersion, {
            isComparedPreview,
            isOnDark,
            locale: getProp(this.location, 'locale'),
            menuContainer: this.container,
            onCloseComparison: isComparedPreview ? onCloseComparison : undefined,
            onDelete: isComparedPreview ? onDelete : undefined,
            onDownload: isComparedPreview ? onDownloadVersion : undefined,
            onMakeCurrent: isComparedPreview ? onMakeCurrent : undefined,
            onOpenFullPreview: isComparedPreview ? onOpenFullPreview : undefined,
        });
    }

    /**
     * @private
     * @return {void}
     */
    destroyComparisonBanner() {
        if (this.comparisonBannerRoot) {
            this.comparisonBannerRoot.destroy();
            this.comparisonBannerRoot = undefined;
        }
    }

    /**
     * Parses preview options.
     *
     * @private
     * @param {Object} previewOptions - Options specified by show()
     * @return {void}
     */
    parseOptions(previewOptions) {
        const options = { ...previewOptions };

        // Reset all options
        this.options = {};

        // Container for preview
        this.options.container = options.container;

        // Shared link URL
        this.options.sharedLink = options.sharedLink;

        // Shared link password
        this.options.sharedLinkPassword = options.sharedLinkPassword;

        // Save reference to API host
        this.options.apiHost = options.apiHost ? options.apiHost.replace(/\/$/, '') : API_HOST;

        // Save reference to the app host
        this.options.appHost = options.appHost ? options.appHost.replace(/\/$/, '') : APP_HOST;

        // Show or hide the header
        this.options.header = options.header || 'light';

        // Header element for when using external header outside of the provided container
        this.options.headerElement = options.headerElement;

        // Custom logo URL
        this.options.logoUrl = options.logoUrl || '';

        // Allow autofocussing
        this.options.autoFocus = options.autoFocus !== false;

        // Whether download button should be shown
        this.options.showDownload = !!options.showDownload;

        // Whether annotations v2 should be shown
        this.options.showAnnotations = !!options.showAnnotations;

        // Whether the loading indicator should be shown
        this.options.showLoading = options.showLoading !== false;

        // Whether annotations v4 buttons should be shown in toolbar
        this.options.showAnnotationsControls = !!options.showAnnotationsControls;

        this.options.showAnnotationsDrawingCreate = !!options.showAnnotationsDrawingCreate;

        this.options.enableAnnotationsDiscoverability = !!options.enableAnnotationsDiscoverability;

        this.options.enableAnnotationsImageDiscoverability = !!options.enableAnnotationsImageDiscoverability;

        // Enable annotations-only control bar when selecting any annotation
        this.options.enableAnnotationsOnlyControls = !!options.enableAnnotationsOnlyControls;

        // Enable bounding box highlights
        this.options.enableBoundingBoxHighlights = !!options.enableBoundingBoxHighlights;

        // Enable or disable hotkeys
        this.options.useHotkeys = options.useHotkeys !== false;

        // Custom Box3D application definition
        this.options.box3dApplication = options.box3dApplication;

        // Custom BoxAnnotations definition
        this.options.boxAnnotations = options.boxAnnotations;

        if (options.annotatorToken !== undefined && typeof options.annotatorToken !== 'function') {
            throw new Error('Bad annotatorToken!');
        }
        // handleTokenResponse later narrows this.options.token to the resolved read string,
        // so the annotator needs the original { read, write } resolver to perform writes.
        this.options.annotatorToken = options.annotatorToken;

        // Save the reference to any additional custom options for viewers
        this.options.viewers = options.viewers || {};

        // Skip load from server and any server updates
        this.options.skipServerUpdate = !!options.skipServerUpdate;

        // Optional additional query params to append to requests
        this.options.queryParams = options.queryParams || {};

        // Option to patch AMD module definitions while Preview loads the third party dependencies it expects in the
        // browser global scope. Definitions will be re-enabled on the 'assetsloaded' event
        this.options.fixDependencies = !!options.fixDependencies || !!options.pauseRequireJS;

        // Option to disable 'preview' event log. Use this if you are using Preview in a way that does not constitute
        // a full preview, e.g. a content feed. Enabling this option skips the client-side log to the Events API
        // (access stats will not be incremented), but content access is still logged server-side for audit purposes
        this.options.disableEventLog = !!options.disableEventLog;

        // Sets how previews of watermarked files behave.
        // 'all' - Forces watermarked previews of supported file types regardless of collaboration or permission level,
        //         except for `Uploader`, which cannot preview.
        // 'any' - The default watermarking behavior in the Box Web Application. If the file type supports
        //         watermarking, all users except for those collaborated as an `Uploader` will see a watermarked
        //         preview. If the file type cannot be watermarked, users will see a non-watermarked preview if they
        //         are at least a `Viewer-Uploader` and no preview otherwise.
        // 'none' - Forces non-watermarked previews. If the user is not at least a `Viewer-Uploader`, no preview is
        //          shown.
        this.options.previewWMPref = options.previewWMPref || 'any';

        // Whether the download of a watermarked file should be watermarked. This option does not affect non-watermarked
        // files. If true, users will be able to download watermarked versions of supported file types as long as they
        // have preview permissions (any collaboration role except for `Uploader`).
        this.options.downloadWM = !!options.downloadWM;

        // Object with ftux experience data that can determine whether specific experiences can show
        this.options.experiences = options.experiences || {};

        // Host-supplied monitoring dimensions attached to emitted events by emitLogEvent
        this.options.accessPattern = options.accessPattern;
        this.options.previewMode = options.previewMode;
        this.options.sharedLinkAuth = options.sharedLinkAuth;
        this.options.preloadStatus = options.preloadStatus;
        this.options.clientName = options.clientName;

        // Optional resin analytics instance for tracking user interactions
        this.options.resin = options.resin;
        Preview.resin = options.resin;

        // Options that are applicable to certain file ids
        this.options.fileOptions = options.fileOptions || {};

        // isComparing = in a comparison; isComparedPreview = compared pane (implies isComparing)
        this.options.comparisonBanner = options.comparisonBanner || {};
        this.options.isComparedPreview = !!options.isComparedPreview;
        this.options.isComparing = !!options.isComparing || this.options.isComparedPreview;

        // Option to enable use of thumbnails sidebar for document types
        this.options.enableThumbnailsSidebar = !!options.enableThumbnailsSidebar;

        // Prefix any user created loaders before our default ones
        this.loaders = (options.loaders || []).concat(loaderList);

        // Add the request interceptor to the preview instance
        this.options.requestInterceptor = options.requestInterceptor;

        // Add the response interceptor to the preview instance
        this.options.responseInterceptor = options.responseInterceptor;

        // Features
        // This makes features available everywhere that features is passed in, which includes
        // all of the viewers for different files
        this.options.features = options.features || {};

        // npm consumers supply staticBaseURI / version / locale here since there is no
        // preview.js <script> tag for findScriptLocation to read.
        if (options.location) {
            this.location = { ...this.location, ...options.location };
        }

        if (isNpmBuild()) {
            setLanguage(this.location.locale);
            setMessages(options.intl && options.intl.messages);
        }

        this.options.pdfjs = options.pdfjs || {};

        // Disable or enable viewers based on viewer options
        Object.keys(this.options.viewers).forEach(viewerName => {
            const isDisabled = this.options.viewers[viewerName].disabled;

            // Explicitly check for booleans, disabled:false will override any default disabling
            if (isDisabled === true) {
                this.disableViewers(viewerName);
            } else if (isDisabled === false) {
                this.enableViewers(viewerName);
            }
        });
    }

    /**
     * Creates combined options to give to the viewer
     *
     * @private
     * @param {Object} moreOptions - Options specified by show()
     * @return {Object} combined options
     */
    createViewerOptions(moreOptions) {
        return cloneDeep({
            ...this.options,
            ...moreOptions,
            api: this.api,
            location: this.location,
            cache: this.cache,
            ui: this.ui,
            refreshToken: this.refreshToken,
        });
    }

    /**
     * Loads a preview from the cache.
     *
     * @private
     * @return {void}
     */
    loadFromCache() {
        // Log cache hit
        this.logger.setCached();

        const needsVideoReps = this.isVideoFileByExtension() && !this.hasPlayableVideoReps(this.file);
        const needsDashRep = this.canUseDash() && this.isVideoFileByExtension() && !this.hasDashRep(this.file);
        const needsTranscriptionRep =
            isFeatureEnabled(this.options.features, AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES) &&
            this.isVideoFileByExtension() &&
            !this.hasTranscriptionRep(this.file);
        const needsFilmstripV2Rep =
            this.canUseDash() &&
            this.isFilmstripV2Enabled() &&
            this.isVideoFileByExtension() &&
            !this.hasFilmstripV2Rep(this.file);
        // Captions are optional; do not treat a missing extracted_text rep like missing
        // dash/mp4. skipServerUpdate still skips this refresh; default reopen already
        // calls loadFromServer() because skipServerUpdate is false.
        const needsServerRefresh =
            !this.options.skipServerUpdate ||
            needsVideoReps ||
            needsDashRep ||
            needsTranscriptionRep ||
            needsFilmstripV2Rep;

        // Avoid mounting MP4Viewer (which downloads the full MP4 blob) when this browser supports
        // DASH but the cached file only has mp4 (e.g. from an older host lacking ManagedMediaSource
        // detection). Keep immediate mount when only Instant Preview (jpg) is cached.
        const shouldDeferForDash = needsDashRep && !needsVideoReps;
        this.deferredDashRefreshLoadId = shouldDeferForDash ? this.loadId : null;
        if (!shouldDeferForDash) {
            this.loadViewer();
        }

        if (needsServerRefresh) {
            this.loadFromServer();
        }
    }

    /**
     * Mounts the cached fallback viewer after a deferred DASH refresh fails or times out,
     * routing viewer-construction errors through triggerError() instead of rejecting unhandled.
     *
     * @private
     * @return {void}
     */
    loadFallbackViewer() {
        try {
            this.loadViewer();
        } catch (err) {
            const error =
                err instanceof PreviewError
                    ? err
                    : new PreviewError(ERROR_CODE.LOAD_VIEWER, __('error_refresh'), {}, err.message);

            this.triggerError(error);
        }
    }

    /**
     * Loads a preview from the server.
     *
     * @private
     * @return {void}
     */
    loadFromServer() {
        // Skip request if preview is closed or no file id
        // avoids no-op when e.g. user closed before a background refresh (loadFromCache)
        if (!this.open || !this.file?.id) {
            return;
        }
        const { apiHost, previewWMPref, queryParams } = this.options;
        const params = {
            watermark_preference: convertWatermarkPref(previewWMPref),
            ...queryParams,
        };

        const fileVersionId = this.getFileOption(this.file.id, FILE_OPTION_FILE_VERSION_ID) || '';
        const requestLoadId = this.loadId;
        const isDeferredForDash = this.deferredDashRefreshLoadId === requestLoadId;

        if (isDeferredForDash) {
            clearTimeout(this.dashRefreshTimeout);
            this.dashRefreshTimeout = setTimeout(() => {
                if (
                    !this.open ||
                    requestLoadId !== this.loadId ||
                    this.deferredDashRefreshLoadId !== requestLoadId ||
                    this.viewer ||
                    !this.hasPlayableVideoReps(this.file)
                ) {
                    return;
                }
                this.deferredDashRefreshLoadId = null;
                this.loadFallbackViewer();
            }, DEFERRED_DASH_REFRESH_TIMEOUT_MS);
        }

        const tag = Timer.createTag(this.file.id, LOAD_METRIC.fileInfoTime);
        Timer.start(tag);

        const fileInfoUrl = appendQueryParams(getURL(this.file.id, fileVersionId, apiHost), params);
        // When show(fileObject, token, { skipServerUpdate: true }) enters load() via the offline
        // shortcut, handleTokenResponse({}) clears options.token even though the caller supplied a
        // token. Resolve it here before refreshing from the server while keeping token-free offline
        // fallbacks intact when no token was provided.
        const needsTokenResolution = !this.options.token && Boolean(this.previewOptions.token);
        const fileInfoRequest = needsTokenResolution
            ? getTokens(this.file.id, this.previewOptions.token).then(tokenMap => {
                  if (!this.open || requestLoadId !== this.loadId) {
                      return undefined;
                  }
                  const resolvedToken = tokenMap[this.file.id];
                  this.options.token = resolvedToken;
                  return this.api.get(fileInfoUrl, { headers: this.getRequestHeaders(resolvedToken) });
              })
            : this.api.get(fileInfoUrl, { headers: this.getRequestHeaders() });

        fileInfoRequest
            .then(response => {
                if (!this.open || requestLoadId !== this.loadId) {
                    return;
                }
                if (!response && isDeferredForDash && this.deferredDashRefreshLoadId === requestLoadId) {
                    clearTimeout(this.dashRefreshTimeout);
                    if (this.hasPlayableVideoReps(this.file)) {
                        this.deferredDashRefreshLoadId = null;
                        this.loadFallbackViewer();
                    }
                    return;
                }
                this.handleFileInfoResponse(response);
                // If handleFileInfoResponse() ignored the response (e.g. cached v1 vs server v2),
                // release the deferred fallback immediately instead of leaving the loading screen stuck.
                if (
                    isDeferredForDash &&
                    this.deferredDashRefreshLoadId === requestLoadId &&
                    !this.viewer &&
                    this.hasPlayableVideoReps(this.file)
                ) {
                    clearTimeout(this.dashRefreshTimeout);
                    this.deferredDashRefreshLoadId = null;
                    this.loadFallbackViewer();
                }
            })
            .catch(err => {
                if (requestLoadId !== this.loadId) {
                    return;
                }
                clearTimeout(this.dashRefreshTimeout);
                // Captions are optional. If a cache-hit viewer is already playing dash/mp4,
                // a failed background file-info refresh must not uncache or triggerError.
                if (this.viewer && this.hasPlayableVideoReps(this.file)) {
                    return;
                }
                // If we deferred MP4Viewer to request a DASH rep and the refresh failed, fall back
                // to the cached playable representation rather than failing the preview.
                if (
                    isDeferredForDash &&
                    this.deferredDashRefreshLoadId === requestLoadId &&
                    this.hasPlayableVideoReps(this.file)
                ) {
                    this.deferredDashRefreshLoadId = null;
                    this.loadFallbackViewer();
                    return;
                }
                this.handleFetchError(err);
            });
    }

    /**
     * If the current viewer is a video preload (jpg) and the file now has a playable rep (dash/mp4),
     * either upgrade the same viewer to that rep or switch viewer (e.g. Dash → MP4, Dash → Video360).
     * Returns true if this path was taken so the caller can return.
     *
     * @private
     * @param {Object} file - File from server
     * @return {boolean} true if video preload was upgraded or viewer was switched
     */
    tryUpgradeVideoPreloadToPlayable(file) {
        // Only proceed when file has playable video reps
        if (!this.viewer || !this.hasPlayableVideoReps(file)) {
            return false;
        }
        const repName = getProp(this.viewer, 'options.representation.representation', '');
        // PRELOAD_REP_NAME is 'jpg' (instant preview). Only upgrade when we're currently showing that rep.
        if (repName !== PRELOAD_REP_NAME) {
            return false;
        }

        const loader = this.getLoader(this.file);
        if (!loader) {
            this.loadViewer();
            return true;
        }

        // The preload viewer was chosen from file info without dash/mp4, so the playable file may need
        // a different viewer (e.g. Video360, which requires dash).
        const viewer = loader.determineViewer(this.file, Object.keys(this.disabledViewers), this.options.viewers);
        if (viewer?.NAME !== getProp(this.viewer, 'options.viewer.NAME')) {
            this.loadViewer();
            return true;
        }

        this.viewer.options.file = this.file;
        this.viewer.options.representation = loader.determineRepresentation(this.file, viewer);
        this.viewer.load();
        return true;
    }

    /**
     * Throws error message depending on watermarking source
     *
     * @private
     * @param {Object} file - File object
     * @return {void}
     */
    throwPreviewBlockedByWatermarkError(file) {
        if (file.watermark_info.is_watermark_inherited) {
            throw new PreviewError(ERROR_CODE.UNSUPPORTED_FILE_TYPE, __('error_parent_watermarked'));
        }
        if (file.watermark_info.is_watermarked_by_access_policy) {
            throw new PreviewError(ERROR_CODE.UNSUPPORTED_FILE_TYPE, __('error_policy_watermarked'));
        }
    }

    /**
     * Loads the preview from server response.
     *
     * @private
     * @param {Object} response - File object response from API
     * @return {void}
     */
    handleFileInfoResponse(response) {
        let file = response;

        // Stop timer for file info time event.
        const tag = Timer.createTag(this.file.id, LOAD_METRIC.fileInfoTime);
        Timer.stop(tag);

        // If we are previewing a file version, normalize response to a well-formed file object
        if (this.getFileOption(this.file.id, FILE_OPTION_FILE_VERSION_ID)) {
            file = normalizeFileVersion(response, this.file.id);
        }

        // If preview is closed or response comes back for an incorrect file, don't do anything
        const responseFileVersionId = file.file_version.id;
        if (!this.open || (this.file?.file_version && this.file.file_version.id !== responseFileVersionId)) {
            return;
        }

        clearTimeout(this.dashRefreshTimeout);

        try {
            const wasDeferredForDashRefresh = this.deferredDashRefreshLoadId === this.loadId;
            if (wasDeferredForDashRefresh) {
                this.deferredDashRefreshLoadId = null;
            }

            // Set current file to file data from server and update file in logger
            this.file = file;
            this.logger.setFile(file);

            // Keep reference to previously cached file version
            const cachedFile = getCachedFile(this.cache, { fileVersionId: responseFileVersionId });

            // Explicitly uncache watermarked files, otherwise update cache
            const isFileWatermarked = isWatermarked(file);
            if (isFileWatermarked) {
                uncacheFile(this.cache, file);
            } else {
                cacheFile(this.cache, file);
            }

            // If we upgraded from video preload (jpg) to playable (dash/mp4) or switched viewer, we're done;
            // return so we don't run the generic cache/viewer logic below.
            if (this.tryUpgradeVideoPreloadToPlayable(file)) {
                return;
            }

            // Server file info is authoritative: a video with no dash/mp4 will never play for this
            // account (HD video is paid). Instant Preview may have mounted a jpg-only viewer from
            // cache; throw error_account instead of waiting forever on an empty player.
            if (this.isVideoFileByExtension() && !this.hasPlayableVideoReps(file)) {
                if (isFileWatermarked) {
                    this.throwPreviewBlockedByWatermarkError(file);
                }
                throw new PreviewError(ERROR_CODE.ACCOUNT, __('error_account'));
            }

            const needsTranscriptionReload =
                this.canUseDash() &&
                isFeatureEnabled(this.options.features, AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES) &&
                this.isVideoFileByExtension() &&
                !this.hasTranscriptionRep(cachedFile) &&
                this.hasTranscriptionRep(file);
            const needsFilmstripV2Reload =
                this.canUseDash() &&
                this.isFilmstripV2Enabled() &&
                this.isVideoFileByExtension() &&
                // The viewer keeps its own copy of the file, which a host's updateFileCache() doesn't reach
                !this.hasFilmstripV2Rep(this.viewer?.options?.file || cachedFile) &&
                this.hasFilmstripV2Rep(file);

            // Should load viewer for first time if:
            //   - File isn't cached OR
            //   - Cached file doesn't have a valid structure OR
            //   - Cache-hit load deferred mounting MP4Viewer while fetching a DASH rep
            if (!cachedFile || !checkFileValid(cachedFile) || wasDeferredForDashRefresh) {
                this.loadViewer();

                // Otherwise re-load viewer if:
                //   - Cached file is stale
                //   - File is newly watermarked
            } else if (cachedFile.file_version.sha1 !== file.file_version.sha1 || isFileWatermarked) {
                this.logger.setCacheStale(); // Log that cache is stale
                this.reload(true); // Reload viewer without fetching updated file info from server
            } else if (needsTranscriptionReload || needsFilmstripV2Reload) {
                // Cache was valid but lacked extracted_text or filmstrip_v2 (e.g. prefetch without the hint).
                // Server refresh now has the rep — update the already-playing viewer so
                // loadTranscription can attach captions. Only call it after loadeddata;
                // calling earlier duplicates the Auto-generated Shaka track and can throw
                // if UI is not ready. If loadeddata has not fired, the handler uses this file.
                if (this.viewer) {
                    this.viewer.options.file = this.file;
                    if (this.viewer.isLoaded()) {
                        if (needsTranscriptionReload && typeof this.viewer.loadTranscription === 'function') {
                            this.viewer.loadTranscription();
                        }
                        if (needsFilmstripV2Reload && typeof this.viewer.loadFilmStrip === 'function') {
                            this.viewer.loadFilmStrip();
                        }
                    }
                }
            }
        } catch (err) {
            const error =
                err instanceof PreviewError
                    ? err
                    : new PreviewError(ERROR_CODE.LOAD_VIEWER, __('error_refresh'), {}, err.message);

            this.triggerError(error);
        }
    }

    /**
     * Determines a viewer to use, prepare static assets and representations
     * needed by the viewer, and finally load that viewer.
     *
     * @private
     * @return {void}
     */
    loadViewer() {
        // If preview is closed don't do anything
        if (!this.open) {
            return;
        }

        // Tear down current viewer so its DOM (e.g. preload image for video) is cleared before creating the new one.
        if (this.viewer && typeof this.viewer.destroy === 'function') {
            this.viewer.destroy();
        }
        this.viewer = undefined;

        // Check if file is downloadable
        if (this.file.is_download_available === false) {
            const details = isBoxWebApp()
                ? {
                      linkText: __('link_contact_us'),
                      linkUrl: SUPPORT_URL,
                  }
                : {};
            throw new PreviewError(ERROR_CODE.NOT_DOWNLOADABLE, __('error_not_downloadable'), details);
        }

        // Check if preview permissions exist
        if (!checkPermission(this.file, PERMISSION_PREVIEW)) {
            if (this.file.watermark_info?.is_preview_blocked_by_watermark) {
                this.throwPreviewBlockedByWatermarkError(this.file);
            }
            throw new PreviewError(ERROR_CODE.PERMISSIONS_PREVIEW, __('error_permissions'));
        }

        // Determine the asset loader to use
        const loader = this.getLoader(this.file);

        // If no loader, then check to see if any of our viewers support this file type.
        // If they do, we know the account can't preview this file type. If they can't we know this file type is unsupported.
        if (!loader) {
            const isFileTypeSupported =
                !this.isExtensionGated(this.file.extension) &&
                this.getViewers().find(viewer => {
                    return viewer.EXT.indexOf(this.file.extension) > -1;
                });

            let code;
            let message;
            // If the file type is supported, then the default error is account related
            if (isFileTypeSupported) {
                code = ERROR_CODE.ACCOUNT;
                message = __('error_account');
            } else {
                code = ERROR_CODE.UNSUPPORTED_FILE_TYPE;
                message = __('error_unsupported');
            }

            throw new PreviewError(code, message);
        }

        // Determine the viewer to use
        const viewer = loader.determineViewer(this.file, Object.keys(this.disabledViewers), this.options.viewers);

        // Log the type of file
        this.logger.setType(viewer.NAME);

        // Determine the representation to use
        const representation = loader.determineRepresentation(this.file, viewer);

        // An image held from the previous file only hands off to the image viewer.
        if (viewer.NAME !== IMAGE_VIEWER_NAME) {
            releaseHeldImage();
        }

        // Instantiate the viewer
        const viewerOptions = this.createViewerOptions({
            viewer,
            representation,
            collection: this.collection,
            container: this.container,
            file: this.file,
        });
        viewerOptions.logger = this.logger; // Don't clone the logger since it needs to track metrics
        this.viewer = new viewer.CONSTRUCTOR(viewerOptions);

        // Add listeners for viewer events
        this.attachViewerListeners();

        // Setup the viewer DOM
        this.viewer.setup();

        // The banner renders before the viewer exists, so refresh it once the viewer's stage is known
        this.updateComparisonBanner();

        // Load the representation into the viewer
        this.viewer.load();

        // Once the viewer instance has been created, emit it so that clients can attach their events.
        // Viewer object will still be sent along the load event also.
        this.emit('viewer', this.viewer);

        // Reset retry count after successful load so we don't go into the retry short circuit when the same file
        // previewed again
        this.retryCount = 0;
    }

    /**
     * Returns true if this.file is a video file by extension (would use Dash/MP4 viewer).
     * Used when there is no viewer yet to decide whether to use content API for the first loadFromServer().
     *
     * @private
     * @return {boolean}
     */
    isVideoFileByExtension() {
        if (!this.file || !this.file.extension) {
            return false;
        }
        const ext = (this.file.extension || '').toLowerCase();
        return this.loaders.some(loader => {
            if (typeof loader.getViewers !== 'function') {
                return false;
            }
            const viewers = loader.getViewers();
            return viewers.some(
                viewer => VIDEO_VIEWER_NAMES.indexOf(viewer.NAME) > -1 && viewer.EXT && viewer.EXT.indexOf(ext) > -1,
            );
        });
    }

    /**
     * Returns true if file has an extracted_text transcription rep with a content URL.
     *
     * @private
     * @param {Object} file - File object
     * @return {boolean}
     */
    hasTranscriptionRep(file) {
        if (!file?.representations?.entries) {
            return false;
        }
        const extractedText = getRepresentation(file, 'extracted_text');
        return !!extractedText?.content?.url_template;
    }

    /**
     * Whether the V2 video player reads scrubber thumbnails from filmstrip_v2 instead of the legacy filmstrip.
     * Matches DashViewer#isFilmstripV2Enabled, which also needs the React controls and the Blueprint media
     * controls. Video360Viewer uses the legacy controls without Blueprint, and those only read the legacy filmstrip.
     *
     * @private
     * @return {boolean}
     */
    isFilmstripV2Enabled() {
        const { features, viewers } = this.options;
        return (
            isFeatureEnabled(features, USE_FILMSTRIP_V2) &&
            isFeatureEnabled(features, VIDEO_PLAYER_V2) &&
            isFeatureEnabled(features, BLUEPRINT_MIGRATION_MEDIA_CONTROLS) &&
            !!getProp(viewers, 'Dash.useReactControls')
        );
    }

    /**
     * Returns true if file has a filmstrip_v2 rep with a content URL.
     *
     * @private
     * @param {Object} file - File object
     * @return {boolean}
     */
    hasFilmstripV2Rep(file) {
        if (!file?.representations?.entries) {
            return false;
        }
        return !!getRepresentation(file, 'filmstrip_v2')?.content?.url_template;
    }

    /**
     * Returns true when Dash playback is available and not disabled.
     *
     * @private
     * @return {boolean}
     */
    canUseDash() {
        return Browser.canPlayDash() && !this.disabledViewers.Dash;
    }

    /**
     * Returns true if file has a dash representation.
     *
     * @private
     * @param {Object} file - File object
     * @return {boolean}
     */
    hasDashRep(file) {
        return Boolean(file?.representations?.entries?.some(e => e.representation === 'dash'));
    }

    /**
     * Returns true if file has playable video representations (dash or mp4).
     *
     * @private
     * @param {Object} file - File object
     * @return {boolean}
     */
    hasPlayableVideoReps(file) {
        return (
            file &&
            file.representations &&
            file.representations.entries &&
            file.representations.entries.some(e => e.representation === 'dash' || e.representation === 'mp4')
        );
    }

    /**
     * Attach event listeners for viewer.
     *
     * @private
     * @return {void}
     */
    attachViewerListeners() {
        // Node requires listener attached to 'error'
        this.viewer.addListener('error', this.triggerError);
        this.viewer.addListener(VIEWER_EVENT.default, this.handleViewerEvents);
        this.viewer.addListener(VIEWER_EVENT.metric, this.handleViewerMetrics);
    }

    /**
     * Handle events emitted by the viewer
     *
     * @private
     * @param {Object} [data] - Viewer event data
     * @return {void}
     */
    handleViewerEvents(data) {
        /* istanbul ignore next */
        switch (data.event) {
            case VIEWER_EVENT.download:
                this.download();
                break;
            case VIEWER_EVENT.reload:
                this.reload(); // Reload preview and fetch updated file info depending on `skipServerUpdate` option
                break;
            case VIEWER_EVENT.load:
                this.finishLoading(data.data);
                break;
            case VIEWER_EVENT.preload:
                // Dismiss the global loading spinner once the preload thumbnail is visible
                this.ui.hideLoadingIndicator();
                this.emit(data.event, data.data);
                this.emit(VIEWER_EVENT.default, data);
                break;
            case VIEWER_EVENT.mediaEndPlayNext:
                this.emit(data.event, data.data);
                this.emit(VIEWER_EVENT.default, data);
                break;
            case VIEWER_EVENT.error:
                // Do nothing since 'error' event was already caught, and will be emitted
                // as a 'preview_error' event
                break;
            default:
                // This includes 'notification' and others
                this.emit(data.event, data.data);
                this.emit(VIEWER_EVENT.default, data);
        }
    }

    /**
     * Handle metrics emitted by the viewer
     *
     * @private
     * @param {Object} [data] - Viewer metric data
     * @return {void}
     */
    handleViewerMetrics(data) {
        const firstRenderTime =
            data.event === LOAD_METRIC.firstRenderTime &&
            this.file?.id &&
            Timer.get(Timer.createTag(this.file.id, FIRST_RENDER_METRIC));

        this.emitLogEvent(PREVIEW_METRIC, {
            event_name: data.event,
            value: data.data,
            ...this.getTimingReliabilityTags([firstRenderTime]),
        });
    }

    /**
     * Finish loading a viewer - display the appropriate control buttons, re-emit the 'load' event, log
     * the preview, and prefetch the next few files.
     *
     * @private
     * @param {Object} [data] - Load event data
     * @return {void}
     */
    finishLoading(data = {}) {
        if (this.file && this.file.id) {
            const contentLoadTag = Timer.createTag(this.file.id, LOAD_METRIC.contentLoadTime);
            Timer.stop(contentLoadTag);
            const previewLoadTag = Timer.createTag(this.file.id, LOAD_METRIC.previewLoadTime);
            Timer.stop(previewLoadTag);
        }

        // Log now that loading is finished
        this.emitLoadMetrics();

        if (canDownload(this.file, this.options)) {
            this.ui.showDownloadButton(this.download);
        }

        if (this.canPrint()) {
            this.ui.showPrintButton(this.print);
        }

        const { error } = data;
        if (error) {
            // Bump up preview count
            this.count.error += 1;

            // 'load' with { error } signifies a preview error
            this.emit(VIEWER_EVENT.load, {
                error,
                metrics: this.logger.done(this.count),
                file: this.file,
            });

            // Explicit preview failure
            this.emitLogEvent(PREVIEW_METRIC, {
                event_name: 'failure',
            });

            // Hookup for phantom JS health check
            if (typeof window.callPhantom === 'function') {
                window.callPhantom(0);
            }
        } else {
            // Bump up preview count
            this.count.success += 1;

            // Finally emit the viewer instance back with a load event
            this.emit(VIEWER_EVENT.load, {
                viewer: this.viewer,
                metrics: this.logger.done(this.count),
                file: this.file,
            });

            // Explicit preview success
            this.emitLogEvent(PREVIEW_METRIC, {
                event_name: 'success',
            });

            // Emit performance metrics after rendering has settled
            setTimeout(this.emitPerfMetrics.bind(this), 3000);

            // If there wasn't an error and event logging is not disabled, use Events API to log a preview
            if (!this.options.disableEventLog) {
                this.logPreviewEvent(this.file.id, this.options);
            }

            // Hookup for phantom JS health check
            if (typeof window.callPhantom === 'function') {
                window.callPhantom(1);
            }
        }

        // Programmatically focus on the viewer after it loads
        if (this.options.autoFocus && this.viewer && this.viewer.containerEl) {
            this.viewer.containerEl.focus();
        }

        // Hide the loading indicator
        this.ui.hideLoadingIndicator();

        // Prefetch next few files
        this.prefetchNextFiles();
    }

    /**
     * Emits event in order to notify PageTracker if the Access Stats preview event was successfully reported
     *
     * @private
     * @param {boolean} success - state of the request
     * @return {void}
     */
    pageTrackerReporter(success = true) {
        if (this.viewer && typeof this.viewer.emit === 'function') {
            this.viewer.emit('preview_event_report', success);
        }
    }

    /**
     * Logs 'preview' event via the Events API. This is used for logging that a
     * preview happened for access stats, unlike the Logger, which logs preview
     * errors and performance metrics.
     *
     * @private
     * @param {string} fileId - File ID to log preview event for
     * @param {Object} options - File options, e.g. token, shared link
     * @return {void}
     */
    logPreviewEvent(fileId, options) {
        this.logRetryCount = this.logRetryCount || 0;

        const { apiHost, token, sharedLink, sharedLinkPassword } = options;
        const data = {
            event_type: 'preview',
            source: {
                type: 'file',
                id: fileId,
            },
        };
        const headers = getHeaders({}, token, sharedLink, sharedLinkPassword);

        if (this.viewer && this.viewer.getSessionId) {
            const sessionId = this.viewer.getSessionId();
            if (sessionId) {
                data.additional_information = {
                    view_session: {
                        session_id: sessionId,
                    },
                };
            }
        }

        this.api
            .post(`${apiHost}/2.0/events`, data, { headers })
            .then(() => {
                if (isFeatureEnabled(this.options.features, 'advancedContentInsights.enabled')) {
                    this.pageTrackerReporter(true);
                }
                // Reset retry count after successfully logging
                this.logRetryCount = 0;
            })
            .catch(() => {
                // Don't retry more than the retry limit
                this.logRetryCount += 1;
                if (this.logRetryCount > LOG_RETRY_COUNT) {
                    if (isFeatureEnabled(this.options.features, 'advancedContentInsights.enabled')) {
                        this.pageTrackerReporter(false);
                    }
                    this.logRetryCount = 0;
                    clearTimeout(this.logRetryTimeout);
                    return;
                }

                clearTimeout(this.logRetryTimeout);
                this.logRetryTimeout = setTimeout(() => {
                    this.logPreviewEvent(fileId, options);
                }, LOG_RETRY_TIMEOUT_MS * this.logRetryCount);
            });
    }

    /**
     * Triggers an error due to fetch.
     *
     * @private
     * @param {Object} err Error object
     * @return {void}
     */
    handleFetchError(err) {
        // If preview is closed don't do anything
        if (!this.open) {
            return;
        }

        // Nuke the cache
        uncacheFile(this.cache, this.file);

        // Check if we hit the retry limit for fetching file info
        if (this.retryCount > RETRY_COUNT) {
            let errorCode = ERROR_CODE.EXCEEDED_RETRY_LIMIT;
            let errorMessage = __('error_refresh');

            if (err.response && err.response.status === 429) {
                errorCode = ERROR_CODE.RATE_LIMIT;
                errorMessage = __('error_rate_limit');
            }

            const error = new PreviewError(errorCode, errorMessage, { fileId: this.file.id });
            this.triggerError(error);
            return;
        }

        clearTimeout(this.retryTimeout);

        // Respect 'Retry-After' header if present, otherwise retry full jitter
        let timeoutMs = Math.random() * (2 ** this.retryCount * MS_IN_S);
        if (err.headers && err.headers.get) {
            const retryAfter = err.headers.get('retry-after') || err.headers.get('Retry-After');
            const retryAfterS = parseInt(retryAfter, 10);
            if (!Number.isNaN(retryAfterS)) {
                timeoutMs = retryAfterS * MS_IN_S;
            }
        }

        this.retryTimeout = setTimeout(() => {
            this.load(this.file.id);
        }, timeoutMs);
    }

    /**
     * Instantiate the error viewer
     *
     * @private
     * @return {PreviewErrorViewer} PreviewErrorViewer instance
     */
    getErrorViewer() {
        return new PreviewErrorViewer(
            this.createViewerOptions({
                viewer: { NAME: 'Error' },
                container: this.container,
                file: this.file,
            }),
        );
    }

    /**
     * Generic error handler. Shows the error viewer with the specified error
     * message.
     *
     * @private
     * @param {Error} err - Error
     * @return {void}
     */
    triggerError(err) {
        // Always log preview errors
        this.emitPreviewError(err);

        // If preview is closed don't do anything
        const isSilent = getProp(err, 'details.silent', false);
        if (!this.open || isSilent) {
            return;
        }

        // Mark as error being processed which should prevent viewer loading
        this.open = false;

        // Nuke the cache
        uncacheFile(this.cache, this.file);

        // Destroy anything still showing
        this.destroy();

        // Setup the preview ui for next/previous buttons
        this.setupUI();

        // Instantiate the error viewer
        this.viewer = this.getErrorViewer();

        // Setup error viewer
        this.viewer.setup();

        // Add listeners for viewer events
        this.attachViewerListeners();

        // Load the error viewer
        this.viewer.load(err);
    }

    /**
     * Message, to any listeners of Preview, that an error has occurred.
     *
     * @private
     * @param {PreviewError} error - The error that occurred.
     * @return {void}
     */
    emitPreviewError(error) {
        const sanitizedError = error;

        // If we haven't supplied a code, then it was thrown by the browser
        sanitizedError.code = error.code || ERROR_CODE.BROWSER_GENERIC;

        // Strip auth from messages
        const { displayMessage, message } = sanitizedError;
        sanitizedError.displayMessage = stripAuthFromString(displayMessage);
        sanitizedError.message = stripAuthFromString(message);

        this.emitLogEvent(PREVIEW_ERROR, {
            error: sanitizedError,
            ...this.getLoadStateTags(),
        });
    }

    /**
     * Load metrics behave slightly different than other metrics, in that they have
     * higher level properties that do not fit into the general purpose "value" and "event_name".
     * A value of 0 means that the load milestone was never reached.
     *
     * @private
     * @return {void}
     */
    emitLoadMetrics() {
        if (!this.file || !this.file.id || this.loadMetricsEmitted) {
            return;
        }
        // Guard against double emission (finishLoading followed by destroy on close/back nav)
        this.loadMetricsEmitted = true;

        const { id } = this.file;

        const infoTag = Timer.createTag(id, LOAD_METRIC.fileInfoTime);
        const convertTag = Timer.createTag(id, LOAD_METRIC.convertTime);
        const downloadTag = Timer.createTag(id, LOAD_METRIC.downloadResponseTime);
        const contentLoadTag = Timer.createTag(id, LOAD_METRIC.contentLoadTime);
        const previewLoadTag = Timer.createTag(id, LOAD_METRIC.previewLoadTime);

        const infoTime = Timer.get(infoTag) || {};
        const convertTime = Timer.get(convertTag) || {};
        const downloadTime = Timer.get(downloadTag) || {};
        const contentLoadTime = Timer.get(contentLoadTag) || {};
        const previewLoadTime = Timer.get(previewLoadTag) || {};

        const loadStateTags = this.getLoadStateTags();

        this.emitLogEvent(PREVIEW_METRIC, {
            event_name: LOAD_METRIC.previewLoadEvent,
            value: previewLoadTime.elapsed || 0,
            [LOAD_METRIC.fileInfoTime]: infoTime.elapsed || 0,
            [LOAD_METRIC.convertTime]: convertTime.elapsed || 0,
            [LOAD_METRIC.downloadResponseTime]: downloadTime.elapsed || 0,
            [LOAD_METRIC.contentLoadTime]: contentLoadTime.elapsed || 0,
            ...this.getTimingReliabilityTags([infoTime, convertTime, downloadTime, contentLoadTime, previewLoadTime]),
            ...loadStateTags,
        });

        this.emitLogEvent(PREVIEW_METRIC, {
            event_name: PREVIEW_PRELOAD_OUTCOME_EVENT,
            ...loadStateTags,
        });

        Timer.reset([infoTag, convertTag, downloadTag, contentLoadTag, previewLoadTag]);
    }

    /**
     * Flags timing metrics that cannot reflect what the user waited for: a timer that ran while the tab was
     * hidden (throttled or frozen), or one longer than any real load (the device slept mid-load). The event is
     * still emitted so consumers keep their load bookkeeping, but should leave the flagged timings out.
     *
     * @private
     * @param {Object[]} times - Timer structures backing the metric
     * @return {Object} { unreliable_timing: true } if any measured time is unreliable, otherwise empty
     */
    getTimingReliabilityTags(times) {
        const isUnreliable = times.some(
            time => time && time.elapsed !== undefined && (time.wasHidden || time.elapsed > MAX_LOAD_TIME_MS),
        );
        return isUnreliable ? { unreliable_timing: true } : {};
    }

    /**
     * Emit events to log preview-specific performance metrics if they exist and are non-zero
     *
     * @private
     * @return {void}
     */
    emitPerfMetrics() {
        const { fcp, lcp } = this.perf.report();

        if (fcp) {
            this.emitLogEvent(PREVIEW_METRIC, {
                event_name: 'preview_perf_fcp',
                value: fcp,
            });
        }

        if (lcp) {
            this.emitLogEvent(PREVIEW_METRIC, {
                event_name: 'preview_perf_lcp',
                value: lcp,
            });
        }
    }

    /**
     * Emit an event that includes a standard set of preview-specific properties for logging
     *
     * @private
     * @param {string} name - event name
     * @param {Object} payload - event payload object
     */
    emitLogEvent(name, payload = {}) {
        const file = this.file || {};
        const { accessPattern, clientName, previewMode, sharedLinkAuth } = this.options || {};

        this.emit(name, {
            ...payload,
            ...this.getBlueprintMigrationTags(),
            access_pattern: accessPattern,
            client_name: clientName,
            content_type: getProp(this.viewer, 'options.viewer.NAME', ''),
            current_page_number: getProp(this.viewer, 'pdfViewer.currentPageNumber', ''),
            extension: file.extension || '',
            file_id: getProp(file, 'id', ''),
            file_size: getProp(file, 'size', ''),
            file_version_id: getProp(file, 'file_version.id', ''),
            locale: getProp(this.location, 'locale', ''),
            preview_mode: previewMode,
            rep_type: getProp(this.viewer, 'options.representation.representation', '').toLowerCase(),
            shared_link_auth: sharedLinkAuth,
            timestamp: getISOTime(),
            total_pages: getProp(this.viewer, 'pdfViewer.pdfDocument.numPages', ''),
            ...getClientLogDetails(),
        });
    }

    /**
     * Returns the state of each Blueprint migration wave for this preview session. Every metric
     * and error carries all four, including the waves that are off, so the flag-off side of a
     * rollout is measured the same way as the flag-on side rather than inferred from its absence.
     *
     * @private
     * @return {Object} Blueprint migration dimensions
     */
    getBlueprintMigrationTags() {
        const { features } = this.options || {};

        return {
            blueprint_archive: isFeatureEnabled(features, BLUEPRINT_MIGRATION_ARCHIVE),
            blueprint_controls_bar: isFeatureEnabled(features, BLUEPRINT_MIGRATION_CONTROLS_BAR),
            blueprint_media_controls: isFeatureEnabled(features, BLUEPRINT_MIGRATION_MEDIA_CONTROLS),
            blueprint_supporting_ui: isFeatureEnabled(features, BLUEPRINT_MIGRATION_SUPPORTING_UI),
        };
    }

    /**
     * Returns the prefetch/preload dimensions for this preview session. Only attached to
     * the load event, preview_preload_outcome counter, and preview_error — exactly one
     * of those fires per preview session so the dashboard denominator stays clean.
     *
     * @private
     * @return {{ preload_status: string, prefetch_status: string }}
     */
    getLoadStateTags() {
        return {
            preload_status: this.options?.preloadStatus || CACHE_STATUS.MISS,
            prefetch_status: getProp(this.logger, 'log.cache.hit', false) ? CACHE_STATUS.HIT : CACHE_STATUS.MISS,
        };
    }

    /**
     * Builds a list of required XHR headers.
     *
     * @private
     * @param {string} [token] - Access token
     * @return {Object} Headers
     */
    getRequestHeaders(token) {
        const isDash = this.canUseDash();
        let videoHint = X_REP_HINT_VIDEO_MP4;
        if (isDash) {
            videoHint = this.isFilmstripV2Enabled() ? X_REP_HINT_VIDEO_DASH_FILMSTRIP_V2 : X_REP_HINT_VIDEO_DASH;
        }

        if (isDash && isFeatureEnabled(this.options.features, AI_TRANSCRIPTION_FOR_VIDEO_SUBTITLES)) {
            videoHint += X_REP_HINT_VIDEO_DASH_EXTRACTED_TEXT;
        }

        let hints = `${X_REP_HINT_BASE}${X_REP_HINT_DOC_THUMBNAIL}${X_REP_HINT_IMAGE}${videoHint}`;
        if (isFeatureEnabled(this.options.features, AUDIO_PLAYER_V2)) {
            hints += X_REP_HINT_WAVEFORM;
        }

        const headers = {
            'X-Rep-Hints': hints,
        };

        return getHeaders(
            headers,
            token || this.options.token,
            this.options.sharedLink,
            this.options.sharedLinkPassword,
        );
    }

    /**
     * Prefetches file information and content for the next few files to
     * improve preview performance for those files.
     *
     * @private
     * @return {void}
     */
    prefetchNextFiles() {
        const { apiHost, previewWMPref, queryParams, skipServerUpdate } = this.options;
        const params = {
            watermark_preference: convertWatermarkPref(previewWMPref),
            ...queryParams,
        };

        // Don't bother prefetching when there aren't more files or we need to skip server update
        if (this.collection.length < 2 || skipServerUpdate) {
            return;
        }

        // Maintain collection of files we have already prefetched
        this.prefetchedCollection = this.prefetchedCollection || [];

        // Prefetch the next PREFETCH_COUNT files excluding ones we've already prefetched
        const currentIndex = this.collection.indexOf(this.file.id);
        const filesToPrefetch = this.collection
            .slice(currentIndex + 1, currentIndex + PREFETCH_COUNT + 1)
            .filter(fileId => this.prefetchedCollection.indexOf(fileId) === -1);

        // Check if we need to prefetch anything
        if (filesToPrefetch.length === 0) {
            return;
        }

        // Get access tokens for all files we should be prefetching
        getTokens(filesToPrefetch, this.previewOptions.token)
            .then(tokenMap => {
                filesToPrefetch.forEach(fileId => {
                    const token = tokenMap[fileId];

                    // Append optional query params
                    const fileVersionId = this.getFileOption(fileId, FILE_OPTION_FILE_VERSION_ID) || '';
                    const fileInfoUrl = appendQueryParams(getURL(fileId, fileVersionId, apiHost), params);

                    // Prefetch and cache file information and content
                    this.api
                        .get(fileInfoUrl, { headers: this.getRequestHeaders(token) })
                        .then(file => {
                            // Cache file info
                            cacheFile(this.cache, file);
                            this.prefetchedCollection.push(file.id);

                            // Prefetch assets and content for file
                            this.prefetch({
                                fileId: file.id,
                                token,
                            });
                        })
                        .catch(err => {
                            const message = `Error prefetching file ID ${fileId} - ${err}`;
                            // eslint-disable-next-line
                            console.error(message);

                            const error = new PreviewError(ERROR_CODE.PREFETCH_FILE, message, { fileId }, err.message);
                            this.emitPreviewError(error);
                        });
                });
            })
            .catch(err => {
                const message = `Error prefetching files - ${err}`;
                // eslint-disable-next-line
                console.error(message);

                const error = new PreviewError(
                    ERROR_CODE.PREFETCH_FILE,
                    message,
                    {
                        fileIds: filesToPrefetch,
                    },
                    err.message,
                );
                this.emitPreviewError(error);
            });
    }

    /**
     * Mousemove handler for navigation.
     *
     * @private
     * @return {Function} Throttled mousemove handler
     */
    getGlobalMousemoveHandler() {
        return throttle(
            () => {
                clearTimeout(this.timeoutHandler);

                if (!this.container) {
                    return;
                }

                // If a viewer is showing then we are previewing
                const isPreviewing = !!this.viewer;

                // Always assume that navigation arrows will be hidden
                this.container.classList.remove(CLASS_NAVIGATION_VISIBILITY);

                // Only show it if either we aren't previewing or if we are then the viewer
                // is not blocking the show. If we are previewing then the viewer may choose
                // to not allow navigation arrows. This is mostly useful for videos since the
                // navigation arrows may interfere with the settings menu inside video player.
                if (!isPreviewing || this.viewer.allowNavigationArrows()) {
                    this.container.classList.add(CLASS_NAVIGATION_VISIBILITY);
                }

                this.timeoutHandler = setTimeout(() => {
                    if (this.container) {
                        this.container.classList.remove(CLASS_NAVIGATION_VISIBILITY);
                    }
                }, MOUSEMOVE_THROTTLE_MS);
            },
            MOUSEMOVE_THROTTLE_MS - 500,
            true,
        );
    }

    /**
     * Updates experiences option after props have changed in parent app
     *
     * @public
     * @param {Object} experiences - new experiences value
     * @return {void}
     */
    updateExperiences(experiences) {
        if (this.viewer && this.viewer.updateExperiences) {
            this.viewer.updateExperiences(experiences);
        }
    }

    /**
     * Updates advanced content insights options after props have changed in parent app
     *
     * @public
     * @param {Object} newOptions - new content insights options value
     * @return {void}
     */
    updateContentInsightsOptions(newOptions) {
        this.options.features = { ...this.options.features, advancedContentInsights: newOptions };
        if (this.viewer && this.viewer.pageTracker) {
            this.previewOptions = {
                ...this.previewOptions,
                features: { ...this.previewOptions.features, advancedContentInsights: newOptions },
            };
            this.viewer.pageTracker.updateOptions(newOptions);
        }
    }

    /**
     * Shows a preview of a file at the specified index in the current collection.
     *
     * @public
     * @param {number} index - Index of file to preview
     * @return {void}
     */
    navigateToIndex(index) {
        if (!Array.isArray(this.collection) || this.collection.length < 2) {
            return;
        }

        const fileId = this.collection[index];
        this.emit('navigate', fileId);
        this.count.navigation += 1;
        this.load(fileId);
    }

    /**
     * Shows a preview of the previous file.
     *
     * @public
     * @return {void}
     */
    navigateLeft() {
        const currentIndex = this.collection.indexOf(this.file.id);
        const newIndex = currentIndex === 0 ? 0 : currentIndex - 1;
        if (newIndex !== currentIndex) {
            this.navigateToIndex(newIndex);
        }
    }

    /**
     * Shows a preview of the next file.
     *
     * @public
     * @return {void}
     */
    navigateRight() {
        const currentIndex = this.collection.indexOf(this.file.id);
        const newIndex = currentIndex === this.collection.length - 1 ? this.collection.length - 1 : currentIndex + 1;
        if (newIndex !== currentIndex) {
            this.navigateToIndex(newIndex);
        }
    }

    /**
     * Determines the appropriate viewer loader to use based on file information.
     *
     * @private
     * @param {Object} file - Box file to preview
     * @return {Object|null} Matching loader
     */
    getLoader(file) {
        if (this.isExtensionGated(file?.extension)) {
            return undefined;
        }

        return this.loaders.find(loader =>
            loader.canLoad(file, Object.keys(this.disabledViewers), this.options.viewers),
        );
    }

    /**
     * Whether previewing this extension is still behind a feature flag that is off.
     *
     * @private
     * @param {string} [extension] - File extension
     * @return {boolean} True if the extension must not be previewed
     */
    isExtensionGated(extension) {
        return extension === 'dxf' && !isFeatureEnabled(this.options.features, DXF_PREVIEW);
    }

    /**
     * Global keydown handler for preview.
     *
     * @private
     * @param {Event} event - keydown event
     * @return {void}
     */
    keydownHandler(event) {
        const { target } = event;

        // If keyboard shortcuts / hotkeys are disabled, ignore
        if (!this.options.useHotkeys) {
            return;
        }

        // Ignore key events when we are inside certain fields
        if (
            !target ||
            (KEYDOWN_EXCEPTIONS.indexOf(target.nodeName) > -1 && !isHotkeyFromReadOnlyPdfFormField(event)) ||
            (target.nodeName === 'DIV' && !!target.getAttribute('contenteditable'))
        ) {
            return;
        }

        let consumed = false;
        const key = decodeKeydown(event);

        if (!key) {
            return;
        }

        if (this.viewer && typeof this.viewer.onKeydown === 'function') {
            consumed = !!this.viewer.onKeydown(key, event);
        }

        if (!consumed) {
            switch (key) {
                case 'ArrowLeft':
                    this.navigateLeft();
                    consumed = true;
                    break;
                case 'ArrowRight':
                    this.navigateRight();
                    consumed = true;
                    break;
                default:
                // no-op
            }
        }

        if (consumed) {
            event.preventDefault();
            event.stopPropagation();
        }
    }

    /**
     * Helper to get specific file option for a file.
     *
     * @param {string|Object} fileIdOrFile - File ID or file object to get file version ID for
     * @param {string} optionName - Name of option, e.g. fileVersionId
     * @return {Object|undefined} Specific file option
     */
    getFileOption(fileIdOrFile, optionName) {
        const fileId = typeof fileIdOrFile === 'string' ? fileIdOrFile : fileIdOrFile.id;
        return getProp(this.previewOptions, `fileOptions.${fileId}.${optionName}`);
    }

    /**
     * Refresh the access token
     *
     * @private
     * @return {Promise<string|Error>}
     */
    refreshToken = () => {
        if (typeof this.previewOptions.token !== 'function') {
            return Promise.reject(new Error('Token is not a function and cannot be refreshed.'));
        }
        return getTokens(this.file.id, this.previewOptions.token).then(
            tokenOrTokenMap => tokenOrTokenMap[this.file.id],
        );
    };
}

if (!isNpmBuild()) {
    global.Box = global.Box || {};
    global.Box.Preview = Preview;
}
export default Preview;
