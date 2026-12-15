import {
    dropHeldImage,
    holdImage,
    MAX_HOLD_MS,
    MOTION_MS,
    RAPID_NAVIGATION_MS,
    releaseHeldImage,
    revealImage,
} from '../imageNavigationTransition';

const VIEWER = { height: 800, left: 0, top: 0, width: 1000 };
const IMAGE = { height: 600, left: 200, top: 100, width: 600 };
const NEXT_IMAGE = { height: 300, left: 300, top: 250, width: 400 };
const COLLECTION = ['1', '2', '3'];

const mockRect = (element, rect) => {
    element.getBoundingClientRect = () => rect;
};

const createViewer = ({ rect = IMAGE, src = 'blob:http://localhost/image' } = {}) => {
    const viewerEl = document.createElement('div');
    const imageEl = document.createElement('img');
    imageEl.src = src;
    Object.defineProperty(imageEl, 'naturalWidth', { value: rect.width });
    viewerEl.appendChild(imageEl);
    document.body.appendChild(viewerEl);
    mockRect(viewerEl, VIEWER);
    mockRect(imageEl, rect);
    return { imageEl, viewerEl };
};

const flushDecode = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
};

describe('lib/viewers/image/imageNavigationTransition', () => {
    let hostEl;
    let now = 0;

    const getOverlay = () => hostEl.querySelector('.bp-image-navigation-transition');

    const hold = (fileId = '1') => {
        const previous = createViewer();
        const isHeld = holdImage({ fileId, hostEl, ...previous });
        return { isHeld, previous };
    };

    beforeEach(() => {
        jest.useFakeTimers();
        // Each test starts long after the previous test's navigation.
        now += 10 * RAPID_NAVIGATION_MS;
        jest.spyOn(performance, 'now').mockImplementation(() => now);
        jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
        HTMLImageElement.prototype.decode = jest.fn().mockResolvedValue(undefined);
        window.matchMedia = jest.fn().mockReturnValue({ matches: false });
        hostEl = document.createElement('div');
        document.body.appendChild(hostEl);
    });

    afterEach(() => {
        releaseHeldImage();
        jest.runOnlyPendingTimers();
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    describe('holdImage()', () => {
        test('should move the image into an overlay on the host element, clipped to the viewer', () => {
            const previous = createViewer({ rect: { height: 1200, left: -100, top: -200, width: 1200 } });

            expect(holdImage({ fileId: '1', hostEl, ...previous })).toBe(true);

            const overlay = getOverlay();
            expect(overlay.style).toMatchObject({ height: '800px', left: '0px', top: '0px', width: '1000px' });
            expect(overlay).toHaveAttribute('aria-hidden', 'true');
            expect(previous.imageEl.parentElement).toBe(overlay);
            expect(previous.imageEl.style).toMatchObject({ left: '-100px', top: '-200px', width: '1200px' });
        });

        test('should not hold an image that has not loaded', () => {
            const previous = createViewer();
            previous.imageEl.classList.add('bp-is-invisible');

            expect(holdImage({ fileId: '1', hostEl, ...previous })).toBe(false);
            expect(getOverlay()).toBeNull();
        });

        test('should not hold an image without a host element', () => {
            expect(holdImage({ fileId: '1', hostEl: null, ...createViewer() })).toBe(false);
        });

        test('should not hold a rotated image', () => {
            expect(holdImage({ fileId: '1', hostEl, isRotated: true, ...createViewer() })).toBe(false);
            expect(getOverlay()).toBeNull();
        });

        test('should end a slide in progress when the image it reveals is rotated and navigated away from', async () => {
            hold('1');
            const next = createViewer({ rect: NEXT_IMAGE, src: 'blob:http://localhost/next' });
            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();

            expect(holdImage({ fileId: '2', hostEl, isRotated: true, ...next })).toBe(false);
            expect(getOverlay()).toBeNull();
            expect(next.viewerEl.style.opacity).toBe('');

            const { isHeld } = hold('3');
            expect(isHeld).toBe(true);
        });

        test('should fade the image out alone when no image viewer takes over in time', () => {
            const { previous } = hold();

            jest.advanceTimersByTime(MAX_HOLD_MS);

            expect(previous.imageEl.style.opacity).toBe('0');

            jest.advanceTimersByTime(MOTION_MS);

            expect(getOverlay()).toBeNull();
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/image');
        });

        test('should keep the image on screen when navigating again before the next one shows', () => {
            const { previous } = hold('1');

            expect(holdImage({ fileId: '2', hostEl, ...createViewer({ src: 'blob:http://localhost/next' }) })).toBe(
                false,
            );
            expect(hostEl.querySelectorAll('.bp-image-navigation-transition')).toHaveLength(1);
            expect(previous.imageEl.parentElement).toBe(getOverlay());
        });

        test('should replace an image held in another host element', () => {
            const { previous } = hold('1');
            const otherHostEl = document.createElement('div');
            document.body.appendChild(otherHostEl);

            expect(holdImage({ fileId: '2', hostEl: otherHostEl, ...createViewer() })).toBe(true);
            expect(previous.imageEl.isConnected).toBe(false);
            expect(otherHostEl.querySelector('.bp-image-navigation-transition')).not.toBeNull();
        });
    });

    describe('revealImage()', () => {
        test.each`
            direction     | nextFileId | outgoingEnd
            ${'next'}     | ${'2'}     | ${'translateX(-150px)'}
            ${'previous'} | ${'0'}     | ${'translateX(150px)'}
        `('should slide into the $direction image', async ({ nextFileId, outgoingEnd }) => {
            const { previous } = hold('1');
            const next = createViewer({ rect: NEXT_IMAGE, src: 'blob:http://localhost/next' });

            revealImage({ collection: ['0', ...COLLECTION], fileId: nextFileId, hostEl, ...next });
            await flushDecode();

            const overlay = getOverlay();
            const incoming = overlay.lastElementChild;
            expect(overlay.style).toMatchObject({ height: '300px', left: '300px', top: '250px', width: '400px' });
            expect(overlay.style.clipPath).toBe('inset(0px)');
            expect(incoming).not.toBe(next.imageEl);
            expect(incoming.src).toBe('blob:http://localhost/next');
            expect(incoming.style).toMatchObject({ opacity: '1', transform: 'translateX(0px)' });
            expect(previous.imageEl.style).toMatchObject({ opacity: '0', transform: outgoingEnd });
            expect(next.viewerEl.style.opacity).toBe('0');
        });

        test('should hand off to the viewer once the slide ends', async () => {
            hold('1');
            const next = createViewer({ rect: NEXT_IMAGE, src: 'blob:http://localhost/next' });
            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();

            jest.advanceTimersByTime(MOTION_MS);

            expect(getOverlay()).toBeNull();
            expect(next.viewerEl.style.opacity).toBe('');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/image');
            expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:http://localhost/next');
        });

        test('should only dissolve when the user prefers reduced motion', async () => {
            window.matchMedia.mockReturnValue({ matches: true });
            const { previous } = hold('1');

            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...createViewer({ rect: NEXT_IMAGE }) });
            await flushDecode();

            expect(previous.imageEl.style).toMatchObject({ opacity: '0', transform: 'translateX(0px)' });
        });

        test('should show the image at once when navigating again before the next image shows', () => {
            hold('1');
            holdImage({ fileId: '2', hostEl, ...createViewer({ src: 'blob:http://localhost/never-shown' }) });
            const next = createViewer({ rect: NEXT_IMAGE });

            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...next });

            expect(getOverlay()).toBeNull();
            expect(next.viewerEl.style.opacity).toBe('');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/image');
        });

        test('should show the image at once when navigating again during a slide', async () => {
            hold('1');
            const next = createViewer({ rect: NEXT_IMAGE, src: 'blob:http://localhost/next' });
            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();
            now += RAPID_NAVIGATION_MS;
            holdImage({ fileId: '2', hostEl, ...next });
            const last = createViewer({ rect: IMAGE });

            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...last });

            expect(getOverlay()).toBeNull();
            expect(last.viewerEl.style.opacity).toBe('');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/next');
        });

        test('should show the image at once when navigating again soon after an instant swap', () => {
            hold('1');
            holdImage({ fileId: '2', hostEl, ...createViewer({ src: 'blob:http://localhost/never-shown' }) });
            const shown = createViewer({ src: 'blob:http://localhost/shown' });
            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...shown });
            now += RAPID_NAVIGATION_MS - 1;
            holdImage({ fileId: '3', hostEl, ...shown });
            const next = createViewer({ rect: NEXT_IMAGE });

            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });

            expect(getOverlay()).toBeNull();
            expect(next.viewerEl.style.opacity).toBe('');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/shown');
            expect(jest.getTimerCount()).toBe(0);
        });

        test('should show the image at once when navigating again soon after a slide ends', async () => {
            hold('1');
            const next = createViewer({ rect: NEXT_IMAGE, src: 'blob:http://localhost/next' });
            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();
            jest.advanceTimersByTime(MOTION_MS);
            now += RAPID_NAVIGATION_MS - 1;
            holdImage({ fileId: '2', hostEl, ...next });
            const last = createViewer({ rect: IMAGE });

            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...last });

            expect(getOverlay()).toBeNull();
            expect(last.viewerEl.style.opacity).toBe('');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/next');
        });

        test('should slide again after a pause in navigation', async () => {
            hold('1');
            holdImage({ fileId: '2', hostEl, ...createViewer({ src: 'blob:http://localhost/never-shown' }) });
            const shown = createViewer({ src: 'blob:http://localhost/shown' });
            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...shown });
            now += RAPID_NAVIGATION_MS;
            holdImage({ fileId: '3', hostEl, ...shown });
            const next = createViewer({ rect: NEXT_IMAGE });

            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();

            expect(getOverlay()).not.toBeNull();
            expect(next.viewerEl.style.opacity).toBe('0');
        });

        test('should not slide for a file outside the collection', async () => {
            const { previous } = hold('1');

            revealImage({ collection: COLLECTION, fileId: '9', hostEl, ...createViewer({ rect: NEXT_IMAGE }) });
            await flushDecode();

            expect(previous.imageEl.style.transform).toBe('translateX(0px)');
        });

        test('should do nothing when no image is held', async () => {
            const next = createViewer({ rect: NEXT_IMAGE });

            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();

            expect(getOverlay()).toBeNull();
            expect(next.viewerEl.style.opacity).toBe('');
        });

        test('should not slide in from an image held in another host element', async () => {
            const { previous } = hold('1');
            const next = createViewer({ rect: NEXT_IMAGE });

            revealImage({ collection: COLLECTION, fileId: '2', hostEl: document.createElement('div'), ...next });
            await flushDecode();

            expect(next.viewerEl.style.opacity).toBe('');
            expect(previous.imageEl.style.transform).toBe('translateX(0px)');
            expect(getOverlay().childElementCount).toBe(1);
        });

        test('should not take over once the held image is fading out alone', async () => {
            hold('1');
            jest.advanceTimersByTime(MAX_HOLD_MS);
            const next = createViewer({ rect: NEXT_IMAGE });

            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();

            expect(next.viewerEl.style.opacity).toBe('');
        });
    });

    describe('releaseHeldImage()', () => {
        test('should fade the held image out alone', () => {
            const { previous } = hold();

            releaseHeldImage();

            expect(previous.imageEl.style.opacity).toBe('0');

            jest.advanceTimersByTime(MOTION_MS);

            expect(getOverlay()).toBeNull();
        });
    });

    describe('dropHeldImage()', () => {
        test('should remove the held image at once when the same file loads again', () => {
            hold('1');

            dropHeldImage('1');

            expect(getOverlay()).toBeNull();
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/image');

            const { isHeld } = hold('2');
            expect(isHeld).toBe(true);
        });

        test('should keep the held image for another file', () => {
            const { previous } = hold('1');

            dropHeldImage('2');

            expect(previous.imageEl.parentElement).toBe(getOverlay());
            expect(previous.imageEl.style.opacity).toBe('1');
        });
    });
});
