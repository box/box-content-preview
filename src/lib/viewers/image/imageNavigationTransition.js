import { CLASS_IMAGE_NAVIGATION_TRANSITION, CLASS_INVISIBLE } from '../../constants';

// How long the held image waits for the next image viewer before it fades out alone.
export const MAX_HOLD_MS = 500;
export const FADE_MS = 100;
export const MOTION_MS = 140;
// Share of the viewer width each image travels.
const TRAVEL_RATIO = 0.15;
const EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';
const IMAGE_TRANSITION = `opacity ${FADE_MS}ms ${EASING}, transform ${MOTION_MS}ms ${EASING}`;

/**
 * The image of the viewer that was just destroyed, or during rapid navigation a later file's
 * thumbnail, kept on screen until the next image viewer loads. Each file gets a new Preview
 * instance, so the hand-off has to outlive both.
 *
 * @type {Object|null}
 */
let held = null;

const toBox = ({ height, left, top, width }) => ({ height, left, top, width });

const intersect = (a, b) => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const width = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - left);
    const height = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - top);
    return { height, left, top, width };
};

const place = (element, { height, left, top, width }) => {
    Object.assign(element.style, {
        height: `${height}px`,
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
    });
};

// The `inset()` that clips a box at `to` down to the box at `from`.
const insetFrom = (from, to) =>
    `inset(${from.top - to.top}px ${to.left + to.width - from.left - from.width}px ` +
    `${to.top + to.height - from.top - from.height}px ${from.left - to.left}px)`;

const prefersReducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// 1 when moving forward in the collection, -1 when moving back, 0 when either file is not in it.
const getDirection = (collection, fromId, toId) => {
    const from = collection.indexOf(fromId);
    const to = collection.indexOf(toId);
    return from < 0 || to < 0 ? 0 : Math.sign(to - from);
};

const finish = transition => {
    clearTimeout(transition.timeout);
    transition.overlay.remove();
    if (transition.revealedEl) {
        transition.revealedEl.style.opacity = '';
    }
    if (transition.blobUrl) {
        URL.revokeObjectURL(transition.blobUrl);
    }
    if (held === transition) {
        held = null;
    }
};

const fadeAlone = transition => {
    if (transition.isFading) {
        return;
    }
    clearTimeout(transition.timeout);
    transition.isFading = true;
    transition.outgoing.style.opacity = '0';
    transition.timeout = setTimeout(() => finish(transition), MOTION_MS);
};

/**
 * Keeps a destroyed image viewer's image on screen until the next image viewer loads. Call before
 * the viewer empties its DOM. Returns whether the image was taken, which makes the transition
 * responsible for revoking its blob URL.
 *
 * @param {Object} options
 * @param {string} options.fileId - ID of the file the image shows
 * @param {HTMLElement} options.hostEl - Element the preview container was set up in, which keeps the overlay
 * @param {HTMLImageElement} options.imageEl - The viewer's image
 * @param {boolean} [options.isRotated] - Whether the image is rotated, which the overlay cannot show
 * @param {HTMLElement} options.viewerEl - The element the image scrolls in
 * @return {boolean}
 */
export function holdImage({ fileId, hostEl, imageEl, isRotated = false, viewerEl }) {
    // During rapid navigation the next viewer may not have shown its image yet: keep the one on screen.
    if (held && held.hostEl === hostEl && !held.incoming && !held.isFading) {
        clearTimeout(held.timeout);
        held.fileId = fileId;
        held.isRapid = true;
        // Drops a thumbnail still decoding for the file navigated away from.
        held.thumbnailRequest += 1;
        const transition = held;
        transition.timeout = setTimeout(() => fadeAlone(transition), MAX_HOLD_MS);
        return false;
    }
    const isInterrupting = !!held && held.hostEl === hostEl && !!held.incoming;
    if (held) {
        finish(held);
    }
    if (!hostEl || isRotated || imageEl.classList.contains(CLASS_INVISIBLE) || !imageEl.naturalWidth) {
        return false;
    }

    const imageBox = toBox(imageEl.getBoundingClientRect());
    const viewer = toBox(viewerEl.getBoundingClientRect());
    const box = intersect(imageBox, viewer);
    if (!box.width || !box.height) {
        return false;
    }

    const overlay = document.createElement('div');
    overlay.className = CLASS_IMAGE_NAVIGATION_TRANSITION;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.clipPath = 'inset(0px)';
    place(overlay, box);

    imageEl.removeAttribute('class');
    place(imageEl, { ...imageBox, left: imageBox.left - box.left, top: imageBox.top - box.top });
    Object.assign(imageEl.style, { opacity: '1', transform: 'translateX(0px)', transition: IMAGE_TRANSITION });
    overlay.appendChild(imageEl);
    hostEl.appendChild(overlay);

    const transition = {
        blobUrl: imageEl.src.startsWith('blob:') ? imageEl.src : null,
        box,
        fileId,
        hostEl,
        isFading: false,
        isRapid: isInterrupting,
        outgoing: imageEl,
        overlay,
        thumbnailRequest: 0,
        timeout: 0,
        viewer,
        viewerWidth: viewer.width,
    };
    transition.timeout = setTimeout(() => fadeAlone(transition), MAX_HOLD_MS);
    held = transition;
    return true;
}

const isRapidHold = (transition, hostEl) =>
    !!transition && transition.hostEl === hostEl && transition.isRapid && !transition.incoming && !transition.isFading;

/**
 * During rapid navigation, replaces the held image with the next file's thumbnail as soon as that
 * file's image viewer starts loading, so each file shows while the user steps through. The swap is
 * instant, and revealImage then dissolves the thumbnail into the loaded image without a slide.
 * Does nothing unless the user navigated again before the previous image showed, or during a slide.
 *
 * @param {Object} options
 * @param {Function} options.getDisplaySize - Longest side to show the thumbnail at, from its natural size
 * @param {HTMLElement} options.hostEl - Element the preview container was set up in
 * @param {string} options.url - Thumbnail URL, owned by the host
 * @return {void}
 */
export function showThumbnail({ getDisplaySize, hostEl, url }) {
    const transition = held;
    if (!isRapidHold(transition, hostEl)) {
        return;
    }
    transition.thumbnailRequest += 1;
    const request = transition.thumbnailRequest;

    const thumbnail = new Image();
    thumbnail.src = url;
    thumbnail
        .decode()
        .catch(() => undefined)
        .then(() => {
            const { naturalHeight: height, naturalWidth: width } = thumbnail;
            // A newer file, the loaded image, or the end of the hold may have taken over meanwhile.
            if (
                held !== transition ||
                transition.thumbnailRequest !== request ||
                !isRapidHold(transition, hostEl) ||
                !width ||
                !height
            ) {
                return;
            }

            const { viewer } = transition;
            const scale = Math.min(
                getDisplaySize({ height, width }) / Math.max(width, height),
                viewer.width / width,
                viewer.height / height,
            );
            const size = { height: height * scale, width: width * scale };
            const box = {
                ...size,
                left: viewer.left + (viewer.width - size.width) / 2,
                top: viewer.top + (viewer.height - size.height) / 2,
            };

            thumbnail.alt = '';
            place(thumbnail, { ...size, left: 0, top: 0 });
            Object.assign(thumbnail.style, {
                opacity: '1',
                transform: 'translateX(0px)',
                transition: IMAGE_TRANSITION,
            });
            place(transition.overlay, box);
            transition.outgoing.replaceWith(thumbnail);
            if (transition.blobUrl) {
                URL.revokeObjectURL(transition.blobUrl);
            }

            clearTimeout(transition.timeout);
            Object.assign(transition, { blobUrl: null, box, outgoing: thumbnail });
            transition.timeout = setTimeout(() => fadeAlone(transition), MAX_HOLD_MS);
        });
}

/**
 * Slides the held image out and a loaded image viewer's image in, while the overlay reshapes from
 * one image's box to the other's. Only dissolves after rapid navigation, with reduced motion, or for
 * a file outside the collection. Does nothing when no image is held in `hostEl`, so a preview never
 * animates in from another preview's image, as in version comparison.
 *
 * @param {Object} options
 * @param {string[]} options.collection - File IDs the user navigates through
 * @param {string} options.fileId - ID of the file the image shows
 * @param {HTMLElement} options.hostEl - Element the preview container was set up in
 * @param {HTMLImageElement} options.imageEl - The viewer's image, laid out at its loaded size
 * @param {HTMLElement} options.viewerEl - The element the image scrolls in, hidden while the copy animates in
 * @return {void}
 */
export function revealImage({ collection, fileId, hostEl, imageEl, viewerEl }) {
    const transition = held;
    if (!transition || transition.hostEl !== hostEl || transition.incoming || transition.isFading) {
        return;
    }
    clearTimeout(transition.timeout);

    const imageBox = toBox(imageEl.getBoundingClientRect());
    const to = intersect(imageBox, toBox(viewerEl.getBoundingClientRect()));
    if (!to.width || !to.height) {
        fadeAlone(transition);
        return;
    }

    const incoming = imageEl.cloneNode();
    incoming.removeAttribute('class');
    incoming.removeAttribute('style');
    transition.incoming = incoming;
    transition.revealedEl = viewerEl;
    viewerEl.style.opacity = '0';

    const isStill = transition.isRapid || prefersReducedMotion();
    const direction = isStill ? 0 : getDirection(collection || [], transition.fileId, fileId);
    const shift = direction * transition.viewerWidth * TRAVEL_RATIO;
    const { box: from, outgoing, overlay } = transition;

    const animate = () => {
        if (held !== transition) {
            return;
        }
        place(overlay, to);
        Object.assign(outgoing.style, {
            left: `${parseFloat(outgoing.style.left) + from.left - to.left}px`,
            top: `${parseFloat(outgoing.style.top) + from.top - to.top}px`,
        });
        place(incoming, { ...imageBox, left: imageBox.left - to.left, top: imageBox.top - to.top });
        Object.assign(incoming.style, { opacity: '0', transform: `translateX(${shift}px)`, transition: 'none' });
        overlay.appendChild(incoming);
        overlay.style.transition = 'none';
        overlay.style.clipPath = shift ? insetFrom(from, to) : 'inset(0px)';
        // Commits the start state, so the styles below transition from it.
        overlay.getBoundingClientRect();

        overlay.style.transition = `clip-path ${MOTION_MS}ms ${EASING}`;
        overlay.style.clipPath = 'inset(0px)';
        Object.assign(incoming.style, { opacity: '1', transform: 'translateX(0px)', transition: IMAGE_TRANSITION });
        Object.assign(outgoing.style, { opacity: '0', transform: `translateX(${-shift}px)` });
        transition.timeout = setTimeout(() => finish(transition), MOTION_MS);
    };

    incoming
        .decode()
        .catch(() => undefined)
        .then(animate);
}

/**
 * Fades the held image out alone, for a next file that does not open in the image viewer.
 *
 * @return {void}
 */
export function releaseHeldImage() {
    if (held && !held.incoming) {
        fadeAlone(held);
    }
}
