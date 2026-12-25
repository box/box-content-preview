import React from 'react';
import getProp from 'lodash/get';
import AnnotationControlsFSM, { AnnotationInput, AnnotationMode, AnnotationState } from '../../AnnotationControlsFSM';
import ImageBaseViewer from './ImageBaseViewer';
import ImageControls from './ImageControls';
import ImageControlsV2 from './ImageControlsV2';
import { holdImage, revealImage } from './imageNavigationTransition';
import prepareRotation from '../controls/rotate/prepareRotation';
import {
    ANNOTATOR_EVENT,
    BLUEPRINT_MIGRATION_CONTROLS_BAR,
    CLASS_ANNOTATIONS_IMAGE_FTUX_CURSOR_SEEN,
    CLASS_INVISIBLE,
    DISCOVERABILITY_ATTRIBUTE,
    IMAGE_FTUX_CURSOR_SEEN_KEY,
    IMAGE_NAVIGATION_TRANSITION,
    STATUS_ERROR,
    STATUS_NONE,
    STATUS_PENDING,
} from '../../constants';
import { LOAD_METRIC, FIRST_RENDER_METRIC, VIEWER_EVENT } from '../../events';
import Timer from '../../Timer';
import './Image.scss';

// box-annotations mounts these beside the image and rotates them to match it
const ANNOTATION_LAYER_SELECTOR = ':scope > .ba-Layer';
const CSS_CLASS_IMAGE = 'bp-image';
const IMAGE_PADDING = 15;
const IMAGE_ZOOM_SCALE = 1.2;
const PLACEHOLDER_DISPLAY_SIZE = 920;
const PLACEHOLDER_FADE_MS = 500;
const PLACEHOLDER_REP = 'jpg_320x320';
const PLACEHOLDER_REP_SIZE = 320;
// Higher than most JPEGs use, so the estimate errs small: the image rep then shows below 100%
// instead of zoomed past it.
const PLACEHOLDER_BYTES_PER_PIXEL = 0.5;
const CONVERTING_STATES = [STATUS_NONE, STATUS_PENDING];
const REP_PATH_PATTERN = /representations\/[^/]+/;
const NO_PLACEHOLDER_EXTENSIONS = ['svg', 'gif', 'tif', 'tiff'];
// File option a host sets once it has preloaded the current version's image rep.
const FILE_OPTION_IMAGE_REP_PRELOADED = 'isImageRepPreloaded';

class ImageViewer extends ImageBaseViewer {
    /** @inheritdoc */
    constructor(options) {
        super(options);
        this.api = options.api;

        // Bind context for callbacks
        this.applyCursorFtux = this.applyCursorFtux.bind(this);
        this.finishLoading = this.finishLoading.bind(this);
        this.getViewportDimensions = this.getViewportDimensions.bind(this);
        this.handleAnnotationColorChange = this.handleAnnotationColorChange.bind(this);
        this.handleAnnotationControlsClick = this.handleAnnotationControlsClick.bind(this);
        this.handleAnnotationCreateEvent = this.handleAnnotationCreateEvent.bind(this);
        this.handleAssetAndRepLoad = this.handleAssetAndRepLoad.bind(this);
        this.handleImageDownloadError = this.handleImageDownloadError.bind(this);
        this.handleZoomEvent = this.handleZoomEvent.bind(this);
        this.rotateLeft = this.rotateLeft.bind(this);
        this.updateDiscoverabilityResinTag = this.updateDiscoverabilityResinTag.bind(this);
        this.updateExperiences = this.updateExperiences.bind(this);
        this.updatePannability = this.updatePannability.bind(this);

        this.annotationControlsFSM = new AnnotationControlsFSM(
            this.isDiscoverabilityEnabled() ? AnnotationState.REGION_TEMP : AnnotationState.NONE,
        );

        this.annotationControlsFSM.subscribe(this.applyCursorFtux);
        this.annotationControlsFSM.subscribe(this.updateDiscoverabilityResinTag);

        if (this.isMobile) {
            this.handleOrientationChange = this.handleOrientationChange.bind(this);
        }
    }

    /**
     * [destructor]
     *
     * @return {void}
     */
    destroy() {
        clearTimeout(this.placeholderFadeTimer);
        if (this.placeholderEl) {
            URL.revokeObjectURL(this.placeholderEl.src);
            this.placeholderEl.remove();
            this.placeholderEl = null;
        }
        if (this.pendingFullImageUrl) {
            URL.revokeObjectURL(this.pendingFullImageUrl);
            this.pendingFullImageUrl = null;
        }

        if (this.isDiscoverabilityEnabled()) {
            this.removeListener('zoom', this.handleZoomEvent);
        }

        // The transition revokes a held image's blob URL once it is off screen.
        const isHeld =
            !!this.imageEl &&
            this.isNavigationTransitionEnabled() &&
            holdImage({
                fileId: getProp(this.options, 'file.id'),
                hostEl: this.getNavigationTransitionHostEl(),
                imageEl: this.imageEl,
                isRotated: this.currentRotationAngle % 360 !== 0,
                viewerEl: this.wrapperEl,
            });

        // Blob URLs stay allocated until revoked.
        if (!isHeld && this.imageEl && this.imageEl.src && this.imageEl.src.startsWith('blob:')) {
            URL.revokeObjectURL(this.imageEl.src);
        }

        super.destroy();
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

        this.wrapperEl = this.createViewer(document.createElement('div'));
        this.wrapperEl.classList.add(CSS_CLASS_IMAGE);

        this.imageEl = this.wrapperEl.appendChild(document.createElement('img'));
        this.imageEl.setAttribute('data-page-number', 1);

        // hides image tag until content is loaded
        this.imageEl.classList.add(CLASS_INVISIBLE);

        this.currentRotationAngle = 0;

        const fileName = getProp(this.options, 'file.name');
        this.imageEl.setAttribute('alt', fileName);

        if (this.isDiscoverabilityEnabled()) {
            this.addListener('zoom', this.handleZoomEvent);
        }

        this.updateDiscoverabilityResinTag();
    }

    /**
     * Loads an Image.
     *
     * @return {Promise}
     */
    load() {
        super.load();

        const { representation, viewer } = this.options;
        const template = representation.content.url_template;

        this.bindDOMListeners();

        const contentUrl = this.createContentUrlV2(template, viewer.ASSET);
        const state = representation.status?.state;
        // An SVG with only a viewBox decodes to a zero size, which the placeholder swap cannot use.
        const isSvg = this.options.file.extension === 'svg';
        if (
            (this.featureEnabled('imageProgressiveLoad.enabled') && state !== STATUS_ERROR && !isSvg) ||
            (this.featureEnabled('imageConversionPlaceholder.enabled') && CONVERTING_STATES.includes(state))
        ) {
            // A preloaded rep comes from the browser cache, so the 320 is not needed.
            return this.isImageRepPreloaded() && !CONVERTING_STATES.includes(state)
                ? this.loadPreloadedImageRep(contentUrl).catch(this.handleAssetError)
                : this.loadWithPlaceholder(contentUrl);
        }

        return this.getRepStatus()
            .getPromise()
            .then(() => this.loadContent(contentUrl))
            .catch(this.handleAssetError);
    }

    /**
     * Fetches the image rep and renders it.
     *
     * @param {string} contentUrl - Content URL of the image rep
     * @return {Promise}
     */
    loadContent(contentUrl) {
        this.startLoadTimer();
        return this.fetchContentAsBlobUrl(contentUrl).then(blobUrl => {
            if (this.isDestroyed()) {
                URL.revokeObjectURL(blobUrl);
                return;
            }
            this.imageEl.src = blobUrl;
            super.handleAssetAndRepLoad();
        });
    }

    /**
     * Whether to slide between images on collection navigation.
     *
     * @return {boolean}
     */
    isNavigationTransitionEnabled() {
        return this.featureEnabled(IMAGE_NAVIGATION_TRANSITION);
    }

    /**
     * The element .bp-container was set up in, which the next Preview in the same pane reuses.
     *
     * @return {HTMLElement|undefined}
     */
    getNavigationTransitionHostEl() {
        return this.rootEl?.parentElement?.parentElement;
    }

    /**
     * Whether the host marked this file's image rep as preloaded. The host preloads the current
     * version only, so the flag is ignored when fileVersionId requests another version.
     *
     * @return {boolean}
     */
    isImageRepPreloaded() {
        const fileOptions = getProp(this.options, ['fileOptions', getProp(this.options, 'file.id')]);
        return fileOptions?.[FILE_OPTION_IMAGE_REP_PRELOADED] === true && !fileOptions.fileVersionId;
    }

    /**
     * Shows a preloaded image rep directly, without the 320. It is sized as the 320 flow would show
     * it: its own size, capped at PLACEHOLDER_DISPLAY_SIZE. Falls back to the 320 flow if the image
     * rep fails to load.
     *
     * @param {string} contentUrl - Content URL of the image rep
     * @return {Promise}
     */
    loadPreloadedImageRep(contentUrl) {
        this.startLoadTimer();
        return this.fetchDecodedImage(contentUrl).then(
            fullImage => {
                this.showImageRep(fullImage);
                return undefined;
            },
            // Only a failed fetch falls back; errors while rendering go to the caller's handleAssetError.
            () => (this.isDestroyed() ? undefined : this.loadWithPlaceholder(contentUrl)),
        );
    }

    /**
     * Shows the decoded image rep without a placeholder, at its own size capped at
     * PLACEHOLDER_DISPLAY_SIZE. Revokes it instead when the viewer was destroyed. Callers start the
     * load timer.
     *
     * @param {Object} fullImage - blobUrl, width and height of the decoded image rep
     * @return {void}
     */
    showImageRep({ blobUrl, height, width }) {
        if (this.isDestroyed()) {
            URL.revokeObjectURL(blobUrl);
            return;
        }
        this.displaySizeCap = Math.min(PLACEHOLDER_DISPLAY_SIZE, Math.max(width, height));
        this.imageEl.src = blobUrl;
        super.handleAssetAndRepLoad();
    }

    /**
     * Whether to request the image rep together with the 320 rather than after it. Only with
     * progressive load on, when the rep has a 320, the image rep is ready, and the 320 comes from
     * the network because the host passed no placeholder for this file.
     *
     * @param {string|null} placeholderUrl - Content URL of the 320, or null when the rep has none
     * @return {boolean}
     */
    shouldFetchImageRepWithPlaceholder(placeholderUrl) {
        return (
            !!placeholderUrl &&
            this.featureEnabled('imageProgressiveLoad.enabled') &&
            this.isRepresentationReady(this.options.representation) &&
            !this.isHostPlaceholderForFile(this.getViewerOption('placeholder'))
        );
    }

    /**
     * Shows the 320 thumbnail, zoomed to at most PLACEHOLDER_DISPLAY_SIZE, then swaps in the image rep
     * once it is ready. Requests both together when shouldFetchImageRepWithPlaceholder allows it.
     * Otherwise the image rep is requested after the 320, and when the 320 is not available the
     * viewer waits for the image rep with the host's loading indicator.
     *
     * @param {string} contentUrl - Content URL of the image rep
     * @return {Promise}
     */
    loadWithPlaceholder(contentUrl) {
        const { representation } = this.options;
        const repTemplate = representation.content.url_template;
        // The ORIGINAL rep (SVG, GIF) downloads the file itself, so it has no 320 to switch to.
        const placeholderUrl = REP_PATH_PATTERN.test(repTemplate)
            ? this.createContentUrlV2(repTemplate.replace(REP_PATH_PATTERN, `representations/${PLACEHOLDER_REP}`))
            : null;

        if (this.shouldFetchImageRepWithPlaceholder(placeholderUrl)) {
            return this.loadWithPlaceholderInParallel(contentUrl, placeholderUrl);
        }

        // Passing the representation keeps conversionpending from reaching the host, which would
        // show its loading indicator over the placeholder.
        const repReady = this.getRepStatus(representation).getPromise();
        let isRepReady = false;
        repReady.then(
            () => {
                isRepReady = true;
            },
            () => undefined,
        );

        return this.getPlaceholderImage(placeholderUrl)
            .then(
                placeholder => {
                    if (this.isDestroyed()) {
                        URL.revokeObjectURL(placeholder.blobUrl);
                        return;
                    }
                    this.showPlaceholder(placeholder);
                    this.swapInImageRep(repReady.then(() => this.fetchDecodedImage(contentUrl)));
                },
                () => {
                    if (!isRepReady) {
                        this.emit(VIEWER_EVENT.conversionPending);
                    }
                    return repReady.then(() => this.loadContent(contentUrl));
                },
            )
            .catch(this.handleAssetError);
    }

    /**
     * Requests the 320 and the image rep together, and shows whichever arrives first. A 320 that
     * arrives first is swapped for the image rep as usual; one that arrives after the image rep is
     * dropped. When the 320 fails, the image rep is shown once it arrives, and the load fails only
     * if the image rep fails too.
     *
     * @param {string} contentUrl - Content URL of the image rep
     * @param {string} placeholderUrl - Content URL of the 320
     * @return {Promise} Resolves once the 320 is shown or dropped, or, when it fails, once the image
     * rep request settles
     */
    loadWithPlaceholderInParallel(contentUrl, placeholderUrl) {
        const imageRepRequest = this.fetchDecodedImage(contentUrl);
        // The image shown first: 'placeholder' or 'imageRep'. A failed request leaves it unset.
        let shownImage = null;

        const loading = this.getPlaceholderImage(placeholderUrl)
            .then(
                placeholder => {
                    if (shownImage || this.isDestroyed()) {
                        URL.revokeObjectURL(placeholder.blobUrl);
                        return undefined;
                    }
                    this.showPlaceholder(placeholder);
                    shownImage = 'placeholder';
                    this.swapInImageRep(imageRepRequest);
                    return undefined;
                },
                // The image rep is shown below; the load fails only if its request fails too.
                () => imageRepRequest.then(() => undefined),
            )
            .catch(this.handleAssetError);

        imageRepRequest.then(
            fullImage => {
                if (shownImage === 'placeholder') {
                    return;
                }
                shownImage = 'imageRep';
                if (!this.isDestroyed()) {
                    this.startLoadTimer();
                }
                try {
                    this.showImageRep(fullImage);
                } catch (err) {
                    this.handleAssetError(err);
                }
            },
            () => undefined,
        );

        return loading;
    }

    /**
     * Shows the decoded 320. With progressive load on, it is zoomed to the size the image rep is
     * expected to have; otherwise to PLACEHOLDER_DISPLAY_SIZE.
     *
     * @param {Object} placeholder - blobUrl, width and height of the decoded 320
     * @return {void}
     */
    showPlaceholder(placeholder) {
        this.displaySizeCap = this.featureEnabled('imageProgressiveLoad.enabled')
            ? this.estimatePlaceholderDisplaySize(placeholder)
            : PLACEHOLDER_DISPLAY_SIZE;
        this.startLoadTimer();
        this.imageEl.src = placeholder.blobUrl;
        super.handleAssetAndRepLoad();
    }

    /**
     * Swaps the image rep in over the 320 once its request resolves and the viewer has loaded. A
     * failed request is logged and keeps the 320 on screen.
     *
     * @param {Promise<Object>} imageRepRequest - Resolves to the decoded image rep
     * @return {void}
     */
    swapInImageRep(imageRepRequest) {
        imageRepRequest
            .then(fullImage => {
                if (this.isDestroyed()) {
                    URL.revokeObjectURL(fullImage.blobUrl);
                    return undefined;
                }
                // destroy() removes the load listener, so it revokes this if the wait never ends.
                this.pendingFullImageUrl = fullImage.blobUrl;
                return this.waitForViewerLoad().then(() => this.swapInFullImage(fullImage));
            })
            .catch(err => {
                console.warn('Image rep failed to load after the placeholder', err); // eslint-disable-line no-console
            });
    }

    /**
     * Estimates the longest side the image rep will have, so the placeholder is not zoomed past
     * it. A 320 smaller than 320px is the image's full size. A full 320 is estimated from the file
     * size, within PLACEHOLDER_REP_SIZE and PLACEHOLDER_DISPLAY_SIZE.
     *
     * @param {Object} placeholder - width and height of the decoded placeholder
     * @return {number} Longest side to show the placeholder at
     */
    estimatePlaceholderDisplaySize({ height, width }) {
        const longestSide = Math.max(width, height);
        if (longestSide < PLACEHOLDER_REP_SIZE) {
            return longestSide;
        }
        const fileSize = getProp(this.options, 'file.size');
        if (!fileSize) {
            return PLACEHOLDER_DISPLAY_SIZE;
        }
        const estimatedPixels = fileSize / PLACEHOLDER_BYTES_PER_PIXEL;
        const estimatedSide = Math.sqrt((estimatedPixels * longestSide) / Math.min(width, height));
        return Math.round(Math.min(PLACEHOLDER_DISPLAY_SIZE, Math.max(PLACEHOLDER_REP_SIZE, estimatedSide)));
    }

    /**
     * Fetches an image and decodes it. Rejects when the response is not an image, for example
     * when the rep has not been generated.
     *
     * @param {string} url - Content URL
     * @return {Promise<Object>} blobUrl, width and height of the decoded image
     */
    fetchDecodedImage(url) {
        return this.fetchContentAsBlobUrl(url).then(blobUrl => this.decodeBlobUrl(blobUrl));
    }

    /**
     * Whether the placeholder viewer option is for the file and version being previewed. Without
     * a version, it is taken to be the current version's, so it is only used when no other
     * version was requested.
     *
     * @param {Object} [hostPlaceholder] - fileId, optional fileVersionId, and url
     * @return {boolean}
     */
    isHostPlaceholderForFile(hostPlaceholder) {
        const fileId = getProp(this.options, 'file.id');
        if (!hostPlaceholder?.url || !fileId || String(hostPlaceholder.fileId) !== String(fileId)) {
            return false;
        }
        if (hostPlaceholder.fileVersionId) {
            return String(hostPlaceholder.fileVersionId) === String(getProp(this.options, 'file.file_version.id'));
        }
        return !getProp(this.options, ['fileOptions', fileId, 'fileVersionId']);
    }

    /**
     * Gets the placeholder shown before the image rep. Uses the image the host passed in the
     * placeholder viewer option, such as a thumbnail it already loaded, when imageProgressiveLoad
     * is on and it is for the file being previewed, and fetches the 320 otherwise.
     *
     * @param {string|null} placeholderUrl - Content URL of the 320, or null when the rep has none
     * @return {Promise<Object>} blobUrl, width and height of the decoded placeholder
     */
    getPlaceholderImage(placeholderUrl) {
        const fetchRepPlaceholder = () =>
            placeholderUrl
                ? this.fetchDecodedImage(placeholderUrl)
                : Promise.reject(new Error('Representation has no 320'));
        const hostPlaceholder = this.getViewerOption('placeholder');
        if (!this.featureEnabled('imageProgressiveLoad.enabled') || !this.isHostPlaceholderForFile(hostPlaceholder)) {
            return fetchRepPlaceholder();
        }

        // The host owns its URL and may revoke it, so decode a copy that this viewer can revoke.
        return fetch(hostPlaceholder.url)
            .then(response => {
                if (!response.ok) {
                    throw new Error(`Host placeholder fetch failed: ${response.status}`);
                }
                return response.blob();
            })
            .then(blob => this.decodeBlobUrl(URL.createObjectURL(blob)))
            .catch(fetchRepPlaceholder);
    }

    /**
     * Decodes an image blob URL. Rejects, and revokes the URL, when it is not an image.
     *
     * @param {string} blobUrl - Blob URL of the image
     * @return {Promise<Object>} blobUrl, width and height of the decoded image
     */
    decodeBlobUrl(blobUrl) {
        const decoder = new Image();
        decoder.src = blobUrl;
        return decoder
            .decode()
            .catch(() => undefined)
            .then(() => {
                if (!decoder.naturalWidth) {
                    URL.revokeObjectURL(blobUrl);
                    throw new Error('Response is not a decodable image');
                }
                return { blobUrl, height: decoder.naturalHeight, width: decoder.naturalWidth };
            });
    }

    /**
     * Resolves once the viewer has emitted load, immediately if it already has. finishLoading sets
     * the original size and zoom asynchronously, so swapping in the image rep before then would let
     * it overwrite the image rep's size with the placeholder's.
     *
     * @return {Promise}
     */
    waitForViewerLoad() {
        if (this.isLoaded()) {
            return Promise.resolve();
        }
        return new Promise(resolve => {
            this.once(VIEWER_EVENT.load, resolve);
        });
    }

    /**
     * Swaps the image rep into the img element at the size the placeholder is shown at, including
     * any zoom applied in the meantime, and recomputes the zoom scale against the image rep. A copy
     * of the placeholder fades out on top so the image sharpens in place.
     *
     * @param {Object} fullImage - blobUrl, width and height of the decoded image rep
     * @return {void}
     */
    swapInFullImage({ blobUrl, height, width }) {
        this.pendingFullImageUrl = null;
        if (this.isDestroyed()) {
            URL.revokeObjectURL(blobUrl);
            return;
        }
        const { imageEl } = this;
        const placeholderSrc = imageEl.src;

        const placeholderEl = document.createElement('img');
        placeholderEl.src = placeholderSrc;
        placeholderEl.alt = '';
        placeholderEl.setAttribute('aria-hidden', 'true');
        Object.assign(placeholderEl.style, {
            height: imageEl.style.height,
            left: imageEl.style.left,
            pointerEvents: 'none',
            top: imageEl.style.top,
            transform: imageEl.style.transform,
            transition: `opacity ${PLACEHOLDER_FADE_MS}ms ease-in-out`,
            width: imageEl.style.width,
        });
        imageEl.after(placeholderEl);
        this.placeholderEl = placeholderEl;

        // Keep the new source from re-running the load sequence, which would reset the zoom.
        imageEl.removeEventListener('load', this.finishLoading);
        const { clientHeight: placeholderHeight, clientWidth: placeholderWidth } = imageEl;
        imageEl.src = blobUrl;
        imageEl.setAttribute('originalWidth', width);
        imageEl.setAttribute('originalHeight', height);
        this.setScale(parseFloat(imageEl.style.width) || undefined, parseFloat(imageEl.style.height) || undefined);

        // Only one of width and height is set, so an image rep with a different aspect ratio
        // renders at a different size than the placeholder. Re-center it then.
        if (this.featureEnabled('imageProgressiveLoad.enabled')) {
            imageEl
                .decode()
                .catch(() => undefined)
                .then(() => {
                    if (
                        this.isDestroyed() ||
                        (imageEl.clientWidth === placeholderWidth && imageEl.clientHeight === placeholderHeight)
                    ) {
                        return;
                    }
                    this.adjustImageZoomPadding();
                    this.updatePannability();
                });
        }

        // eslint-disable-next-line no-unused-expressions
        placeholderEl.offsetWidth;
        placeholderEl.style.opacity = '0';

        this.placeholderFadeTimer = setTimeout(() => {
            placeholderEl.remove();
            this.placeholderEl = null;
            URL.revokeObjectURL(placeholderSrc);
            imageEl.addEventListener('load', this.finishLoading);
        }, PLACEHOLDER_FADE_MS);
    }

    /**
     * Loads the image to be viewed
     *
     * @override
     * @return {void}
     */
    handleAssetAndRepLoad(downloadUrl) {
        this.startLoadTimer();
        this.imageEl.src = downloadUrl;
        super.handleAssetAndRepLoad();
    }

    finishLoading() {
        // Run once: each call adds a controls bar, and the 2048 swap can fire load again.
        if (this.isLoaded()) {
            return undefined;
        }
        this.hidePreviewMask();
        this.emitFirstRenderMetric();

        if (this.isNavigationTransitionEnabled()) {
            this.once(VIEWER_EVENT.load, () =>
                revealImage({
                    collection: this.options.collection,
                    fileId: getProp(this.options, 'file.id'),
                    hostEl: this.getNavigationTransitionHostEl(),
                    imageEl: this.imageEl,
                    viewerEl: this.wrapperEl,
                }),
            );
        }

        return super.finishLoading();
    }

    /**
     * Emits first render time metric.
     * Overrides base implementation to use BaseViewer's emitMetric(event, data) format.
     *
     * @protected
     * @return {void}
     */
    emitFirstRenderMetric() {
        if (this.isDestroyed() || this.firstRenderEmitted) {
            return;
        }

        const { file } = this.options;
        const tag = Timer.createTag(file.id, FIRST_RENDER_METRIC);
        const time = Timer.stop(tag);

        if (time && time.elapsed) {
            this.emitMetric(LOAD_METRIC.firstRenderTime, time.elapsed);
            this.firstRenderEmitted = true;
        }
    }

    /**
     * Prefetches assets for an image.
     *
     * @param {boolean} [options.content] - Whether or not to prefetch rep content
     * @return {Promise<boolean|undefined>} Whether the image rep was fetched, or undefined when no fetch was attempted
     */
    prefetch({ content = true, preload = false } = {}) {
        const { file, representation, viewer } = this.options;
        const isWatermarked = file && file.watermark_info && file.watermark_info.is_watermarked;

        if ((content || preload) && !isWatermarked && this.isRepresentationReady(representation)) {
            const template = representation.content.url_template;

            const contentUrl = this.createContentUrlV2(template, viewer.ASSET);
            const isFetched = this.api
                .get(contentUrl, { type: 'blob', headers: this.appendAuthHeader() })
                .then(() => true)
                .catch(err => {
                    console.warn('Image prefetch failed', err); // eslint-disable-line no-console
                    return false;
                });

            // Warm the 320 that loadWithPlaceholder paints first. The ORIGINAL rep (SVG, GIF, TIF)
            // has no 320 to switch to.
            if (
                this.featureEnabled('imageProgressiveLoad.enabled') &&
                !NO_PLACEHOLDER_EXTENSIONS.includes(file.extension) &&
                REP_PATH_PATTERN.test(template)
            ) {
                const placeholderUrl = this.createContentUrlV2(
                    template.replace(REP_PATH_PATTERN, `representations/${PLACEHOLDER_REP}`),
                );
                this.api.get(placeholderUrl, { type: 'blob', headers: this.appendAuthHeader() }).catch(err => {
                    console.warn('Image placeholder prefetch failed', err); // eslint-disable-line no-console
                });
            }

            return isFetched;
        }

        return Promise.resolve(undefined);
    }

    /**
     * Can the viewer currently be panned
     *
     * @private
     * @return {void}
     */
    updatePannability() {
        if (!this.imageEl) {
            return;
        }

        if (this.isRotated()) {
            this.isPannable =
                this.imageEl.height > this.wrapperEl.clientWidth || this.imageEl.width > this.wrapperEl.clientHeight;
        } else {
            this.isPannable =
                this.imageEl.width > this.wrapperEl.clientWidth || this.imageEl.height > this.wrapperEl.clientHeight;
        }

        this.didPan = false;
        this.updateCursor();
    }

    /**
     * Rotate image anti-clockwise by 90 degrees
     *
     * @param {MouseEvent} [event] Rotate control click, omitted for shortcuts
     * @return {void}
     */
    rotateLeft(event) {
        const animate = prepareRotation(this.imageEl, event);
        this.currentRotationAngle = ((this.currentRotationAngle - 90) % 3600) % 360;
        this.imageEl.setAttribute('data-rotation-angle', this.currentRotationAngle);
        this.imageEl.style.transform = `rotate(${this.currentRotationAngle}deg)`;
        this.emit('rotate');

        // Re-adjust image position after rotation
        this.handleOrientationChange();
        this.setScale(this.imageEl.offsetwidth, this.imageEl.offsetHeight);
        animate?.(Array.from(this.imageEl.parentNode?.querySelectorAll(ANNOTATION_LAYER_SELECTOR) ?? []));
    }

    /**
     * Handles keyboard events for the image
     *
     * @param {string} key - Keydown key
     * @param {KeyboardEvent} [event] - Keydown event
     * @return {boolean} Consumed or not
     */
    onKeydown(key, event) {
        // This bare key belongs to the Blueprint controls bar, whose menu lists it; the older bar has no such shortcut
        if (
            this.controls &&
            (key === 'r' || key === 'R') &&
            !event?.altKey &&
            this.featureEnabled(BLUEPRINT_MIGRATION_CONTROLS_BAR)
        ) {
            this.rotateLeft();
            return true;
        }

        return super.onKeydown(key, event);
    }

    // Annotation overrides
    getInitialAnnotationMode() {
        return this.isDiscoverabilityEnabled() ? AnnotationMode.REGION : AnnotationMode.NONE;
    }

    /**
     * Gets the width & height after the transforms are applied.
     * When an image is rotated, the width & height of an image, e.g. offsetWidth & offsetHeight,
     * are the values before transforms are applied, so if the image is rotated we need to swap the
     * width & height
     *
     * @private
     * @param {number} [width] - The width in px
     * @param {number} [height] - The height in px
     * @param {boolean} [isRotated] - if the image has a transform rotate applied to it
     * @return {Object} the width & height of the image after tranformations
     */
    getTransformWidthAndHeight(width, height, isRotated) {
        if (isRotated) {
            return {
                width: height,
                height: width,
            };
        }
        return {
            width,
            height,
        };
    }

    /**
     * Gets the viewport dimensions.
     *
     * @return {Object} the width & height of the viewport
     */
    getViewportDimensions() {
        return {
            width: this.wrapperEl.clientWidth - 2 * IMAGE_PADDING,
            height: this.wrapperEl.clientHeight - 2 * IMAGE_PADDING,
        };
    }

    /**
     * Sets mode to be AnnotationMode.NONE if the zoomed image overflows the viewport.
     *
     * @return {void}
     */
    handleZoomEvent({ newScale, type }) {
        const [width, height] = newScale;

        // type is undefined on initial render, we only want below logic to execute on user initiated actions
        if (!type) {
            return;
        }

        const viewport = this.getViewportDimensions();

        // We only set AnnotationMode to be NONE if the image overflows the viewport and the state is not explicit region creation
        const currentState = this.annotationControlsFSM.getState();
        if (currentState === AnnotationState.REGION_TEMP && (width > viewport.width || height > viewport.height)) {
            this.annotator.toggleAnnotationMode(AnnotationMode.NONE);
            this.processAnnotationModeChange(this.annotationControlsFSM.transition(AnnotationInput.CANCEL));
        }
    }

    /**
     * Handles zoom
     *
     * @private
     * @param {string} [type] - Type of zoom in|out|reset
     * @return {void}
     */
    zoom(type) {
        let newWidth;
        let newHeight;
        let height;
        let width;
        const isRotated = this.isRotated();

        // From this point on, only 1 dimension will be modified. Either it will be width or it will be height.
        // The other one will remain null and eventually get cleared out. The image should automatically use the proper value
        // for the dimension that was cleared out.
        if (type === 'in' || type === 'out') {
            ({ width, height } = this.getTransformWidthAndHeight(
                this.imageEl.offsetWidth,
                this.imageEl.offsetHeight,
                isRotated,
            ));

            // Since we are taking offsetWidth, we only need to apply the zoom to the width
            // as clearing the height will preserve the aspect ratio
            newWidth = type === 'in' ? width * IMAGE_ZOOM_SCALE : width / IMAGE_ZOOM_SCALE;
        } else {
            // This can be triggered by initial render as well as reset
            // When it is an initial render or reset, take the original dimensions of the image
            const origHeight = parseInt(this.imageEl.getAttribute('originalHeight'), 10);
            const origWidth = parseInt(this.imageEl.getAttribute('originalWidth'), 10);
            ({ width, height } = this.getTransformWidthAndHeight(origWidth, origHeight, isRotated));
            const modifyWidthInsteadOfHeight = width >= height;

            const viewport = this.getViewportDimensions();

            // A converting image fits its longest side to displaySizeCap, zooming the placeholder up
            // and the image rep down to it, within the viewport.
            if (this.displaySizeCap) {
                const ratio = Math.min(
                    viewport.width / width,
                    viewport.height / height,
                    this.displaySizeCap / Math.max(width, height),
                );
                if (modifyWidthInsteadOfHeight) {
                    newWidth = width * ratio;
                } else {
                    newHeight = height * ratio;
                }

                // If the image is overflowing the viewport, figure out by how much
                // Then take that aspect that reduces the image the maximum (hence min ratio) to fit both width and height
            } else if (width > viewport.width || height > viewport.height) {
                const ratio = Math.min(viewport.width / width, viewport.height / height);
                if (modifyWidthInsteadOfHeight) {
                    newWidth = width * ratio;
                } else {
                    newHeight = height * ratio;
                }

                // If the image is smaller than the new viewport, zoom up to a
                // max of the original file size
            } else if (modifyWidthInsteadOfHeight) {
                newWidth = Math.min(viewport.width, origWidth);
            } else {
                newHeight = Math.min(viewport.height, origHeight);
            }
        }

        // If the image has been rotated, we need to swap the width and height
        // because when setting width or height, transforms / rotates are ignored.
        if (isRotated) {
            const temp = newWidth;
            newWidth = newHeight;
            newHeight = temp;
        }

        // Set the new dimensions. This ignores rotates, hence we need to swap the dimensions above (if zooming).
        // Only one of the below will be set, while the other will get cleared out to let the browser
        // adjust it automatically based on the images aspect ratio.
        this.imageEl.style.width = newWidth ? `${newWidth}px` : '';
        this.imageEl.style.height = newHeight ? `${newHeight}px` : '';

        // Adjust image position after transformations
        this.adjustImageZoomPadding();

        // Give the browser some time to render before updating pannability
        setTimeout(this.updatePannability, 50);

        this.setScale(newWidth, newHeight);

        this.emit('zoom', {
            newScale: [newWidth || width, newHeight || height],
            canZoomIn: true,
            canZoomOut: true,
            type,
        });
    }

    /**
     * Scales and repositions image with rotation. Only one argument
     * (either height or width) is required for the scale calculations.
     *
     * @private
     * @param {number} width - The scale width
     * @param {number} height - The scale height
     * @return {void}
     */
    setScale(width, height) {
        this.scale = width
            ? width / this.imageEl.getAttribute('originalWidth')
            : height / this.imageEl.getAttribute('originalHeight');
        this.rotationAngle = (this.currentRotationAngle % 3600) % 360;
        this.renderUI();

        this.emit('scale', {
            scale: this.scale,
            rotationAngle: this.rotationAngle,
        });
    }

    loadUI() {
        super.loadUI();

        this.annotationControlsFSM.subscribe(() => this.renderUI());
        this.renderUI();
    }

    /**
     * Updates experiences option after props have changed in parent app
     *
     * @protected
     * @param {Object} experiences - new experiences prop
     * @return {void}
     */
    updateExperiences(experiences) {
        this.experiences = experiences;

        this.renderUI();
    }

    renderUI() {
        if (!this.controls) {
            return;
        }

        const canAnnotate = this.areNewAnnotationsEnabled() && this.hasAnnotationCreatePermission();
        const canDraw = canAnnotate && this.options.showAnnotationsDrawingCreate;
        const Controls = this.featureEnabled(BLUEPRINT_MIGRATION_CONTROLS_BAR) ? ImageControlsV2 : ImageControls;

        this.controls.render(
            <Controls
                annotationColor={this.annotationModule.getColor()}
                annotationMode={this.annotationControlsFSM.getMode()}
                experiences={this.experiences}
                hasAnnotationsOnlyControls={this.hasAnnotationsOnlyControls()}
                hasDrawing={canDraw}
                hasHighlight={false}
                hasRegion={canAnnotate}
                onAnnotationColorChange={this.handleAnnotationColorChange}
                onAnnotationModeClick={this.handleAnnotationControlsClick}
                onAnnotationModeEscape={this.handleAnnotationControlsEscape}
                onFullscreenToggle={this.toggleFullscreen}
                onRotateLeft={this.rotateLeft}
                onZoomIn={this.zoomIn}
                onZoomOut={this.zoomOut}
                scale={this.scale}
            />,
        );
    }

    /**
     * Determines if Image file has been rotated 90 or 270 degrees to the left
     *
     * @return {boolean} Whether image has been rotated -90 or -270 degrees
     */
    isRotated() {
        return Math.abs(this.currentRotationAngle) % 180 === 90;
    }

    /**
     * Determines the left and top padding for the image file on zoom and
     * re-positions the image accordingly
     *
     * @private
     * @return {void}
     */
    adjustImageZoomPadding() {
        let leftPadding = 0;
        let topPadding = 0;
        let largerWidth = 0;
        let largerHeight = 0;
        const imageDimensions = this.imageEl.getBoundingClientRect();
        const wrapperDimensions = this.wrapperEl.getBoundingClientRect();
        const viewport = {
            width: this.wrapperEl.clientWidth - IMAGE_PADDING,
            height: this.wrapperEl.clientHeight - IMAGE_PADDING,
        };

        if (this.isRotated()) {
            largerWidth =
                wrapperDimensions.width > this.imageEl.clientHeight
                    ? wrapperDimensions.width
                    : this.imageEl.clientHeight;
            largerHeight =
                wrapperDimensions.height > this.imageEl.clientWidth
                    ? wrapperDimensions.height
                    : this.imageEl.clientWidth;
        } else {
            largerWidth =
                wrapperDimensions.width > this.imageEl.clientWidth ? wrapperDimensions.width : this.imageEl.clientWidth;
            largerHeight =
                wrapperDimensions.height > this.imageEl.clientHeight
                    ? wrapperDimensions.height
                    : this.imageEl.clientHeight;
        }

        leftPadding = (largerWidth - this.imageEl.clientWidth) / 2;
        topPadding = (largerHeight - this.imageEl.clientHeight) / 2;

        this.imageEl.style.left = `${leftPadding}px`;
        this.imageEl.style.top = `${topPadding}px`;

        // Fix the scroll position of the image to be centered
        this.wrapperEl.scrollLeft = (imageDimensions.width - viewport.width) / 2;
        this.wrapperEl.scrollTop = (imageDimensions.height - viewport.height) / 2;
    }

    //--------------------------------------------------------------------------
    // Event Listeners
    //--------------------------------------------------------------------------

    /**
     * Passes the error and download URL to the download error handler.
     *
     * @param {Error} err - Download error
     * @return {void}
     */
    handleImageDownloadError(err) {
        this.handleDownloadError(err, this.imageEl.src);
    }

    /**
     * Binds DOM listeners for image viewer.
     *
     * @protected
     * @return {void}
     */
    bindDOMListeners() {
        super.bindDOMListeners();

        this.imageEl.addEventListener('load', this.finishLoading);
        this.imageEl.addEventListener('error', this.handleImageDownloadError);

        if (this.isMobile) {
            this.imageEl.addEventListener('orientationchange', this.handleOrientationChange);
        }
    }

    /**
     * Unbinds DOM listeners for image viewer.
     *
     * @protected
     * @return {void}
     */
    unbindDOMListeners() {
        super.unbindDOMListeners();

        if (this.imageEl) {
            this.imageEl.removeEventListener('load', this.finishLoading);
            this.imageEl.removeEventListener('error', this.handleImageDownloadError);
        }

        if (this.isMobile) {
            this.imageEl.removeEventListener('orientationchange', this.handleOrientationChange);
        }
    }

    /**
     * Adjust padding on image rotation/zoom of images when the view port
     * orientation changes from landscape to portrait and vice versa. Especially
     * important for mobile devices because rotating the device doesn't triggers
     * rotateLeft()
     *
     * @return {void}
     */
    handleOrientationChange() {
        this.adjustImageZoomPadding();
        this.recalculateInitialRect();

        this.scale = this.imageEl.clientWidth / this.imageEl.getAttribute('originalWidth');
        this.rotationAngle = (this.currentRotationAngle % 3600) % 360;
        this.emit('scale', {
            scale: this.scale,
            rotationAngle: this.rotationAngle,
        });
    }

    /**
     * Recomputes initialWidth and initialRect for the current rotation by
     * temporarily sizing the image to its fit-to-viewport dimensions.
     *
     * @private
     * @return {void}
     */
    recalculateInitialRect() {
        const savedWidth = this.imageEl.style.width;
        const savedHeight = this.imageEl.style.height;
        const savedLeft = this.imageEl.style.left;
        const savedTop = this.imageEl.style.top;
        const savedScrollLeft = this.wrapperEl.scrollLeft;
        const savedScrollTop = this.wrapperEl.scrollTop;

        const isRotated = this.isRotated();
        const origHeight = parseInt(this.imageEl.getAttribute('originalHeight'), 10);
        const origWidth = parseInt(this.imageEl.getAttribute('originalWidth'), 10);
        const { width, height } = this.getTransformWidthAndHeight(origWidth, origHeight, isRotated);
        const modifyWidthInsteadOfHeight = width >= height;
        const viewport = this.getViewportDimensions();

        let resetWidth;
        let resetHeight;
        if (width > viewport.width || height > viewport.height) {
            const ratio = Math.min(viewport.width / width, viewport.height / height);
            if (modifyWidthInsteadOfHeight) {
                resetWidth = width * ratio;
            } else {
                resetHeight = height * ratio;
            }
        } else if (modifyWidthInsteadOfHeight) {
            resetWidth = Math.min(viewport.width, origWidth);
        } else {
            resetHeight = Math.min(viewport.height, origHeight);
        }

        if (isRotated) {
            const temp = resetWidth;
            resetWidth = resetHeight;
            resetHeight = temp;
        }

        this.imageEl.style.width = resetWidth ? `${resetWidth}px` : '';
        this.imageEl.style.height = resetHeight ? `${resetHeight}px` : '';
        this.adjustImageZoomPadding();

        this.initialWidth = this.imageEl.offsetWidth;
        this.initialRect = this.getInitialImageRect();

        this.imageEl.style.width = savedWidth;
        this.imageEl.style.height = savedHeight;
        this.imageEl.style.left = savedLeft;
        this.imageEl.style.top = savedTop;
        this.wrapperEl.scrollLeft = savedScrollLeft;
        this.wrapperEl.scrollTop = savedScrollTop;
    }

    handleAnnotationColorChange(color) {
        this.annotationModule.setColor(color);
        this.annotator.emit(ANNOTATOR_EVENT.setColor, color);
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
        const nextMode = this.annotationControlsFSM.transition(AnnotationInput.CLICK, mode);
        this.annotator.toggleAnnotationMode(nextMode);
        this.processAnnotationModeChange(nextMode);
    }

    handleAnnotationCreateEvent({ annotation: { id } = {}, meta: { status } = {} }) {
        if (status !== 'success') {
            return;
        }

        this.annotator.emit('annotations_active_set', id);
    }

    initAnnotations() {
        super.initAnnotations();

        if (this.areNewAnnotationsEnabled()) {
            this.annotator.addListener('annotations_create', this.handleAnnotationCreateEvent);
        }
    }

    updateDiscoverabilityResinTag() {
        if (!this.containerEl) {
            return;
        }

        const isDiscoverable = this.annotationControlsFSM.getState() === AnnotationState.REGION_TEMP;
        const isUsingDiscoverability = this.isDiscoverabilityEnabled() && isDiscoverable;

        // For tracking purposes, set property to true when the annotation controls are in a state
        // in which the default discoverability experience is enabled
        this.containerEl.setAttribute(DISCOVERABILITY_ATTRIBUTE, isUsingDiscoverability);
    }

    /**
     * Hides the create region cursor popup for an image
     *
     * @protected
     * @return {void}
     */
    applyCursorFtux() {
        if (!this.containerEl || this.annotationControlsFSM.getState() !== AnnotationState.REGION) {
            return;
        }

        if (this.cache.get(IMAGE_FTUX_CURSOR_SEEN_KEY)) {
            this.containerEl.classList.add(CLASS_ANNOTATIONS_IMAGE_FTUX_CURSOR_SEEN);
        } else {
            this.cache.set(IMAGE_FTUX_CURSOR_SEEN_KEY, true, true);
        }
    }
}

export default ImageViewer;
