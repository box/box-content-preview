import {
    holdImage,
    MAX_HOLD_MS,
    MOTION_MS,
    releaseHeldImage,
    revealImage,
    showThumbnail,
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

    const getOverlay = () => hostEl.querySelector('.bp-image-navigation-transition');

    const hold = (fileId = '1') => {
        const previous = createViewer();
        const isHeld = holdImage({ fileId, hostEl, ...previous });
        return { isHeld, previous };
    };

    beforeEach(() => {
        jest.useFakeTimers();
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

        test('should only dissolve after rapid navigation, even without a thumbnail', async () => {
            const { previous } = hold('1');
            holdImage({ fileId: '2', hostEl, ...createViewer({ src: 'blob:http://localhost/never-shown' }) });

            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...createViewer({ rect: NEXT_IMAGE }) });
            await flushDecode();

            expect(previous.imageEl.style).toMatchObject({ opacity: '0', transform: 'translateX(0px)' });
            expect(getOverlay().style.clipPath).toBe('inset(0px)');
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

    describe('showThumbnail()', () => {
        const getDisplaySize = () => 600;

        const holdRapidly = () => {
            const { previous } = hold('1');
            holdImage({ fileId: '2', hostEl, ...createViewer({ src: 'blob:http://localhost/never-shown' }) });
            return previous;
        };

        const show = (fileId, url = `http://localhost/thumbnail-${fileId}`) =>
            showThumbnail({ fileId, getDisplaySize, hostEl, url });

        beforeEach(() => {
            jest.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(320);
            jest.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(160);
        });

        test('should leave the held image when the user did not navigate rapidly', async () => {
            const { previous } = hold('1');

            show('2');
            await flushDecode();

            expect(getOverlay().firstElementChild).toBe(previous.imageEl);
        });

        test('should show the next thumbnail at once when the previous image never showed', async () => {
            const previous = holdRapidly();

            show('3');
            await flushDecode();

            const thumbnail = getOverlay().firstElementChild;
            expect(thumbnail.src).toBe('http://localhost/thumbnail-3');
            expect(previous.imageEl.isConnected).toBe(false);
            expect(getOverlay().style).toMatchObject({ height: '300px', left: '200px', top: '250px', width: '600px' });
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/image');
        });

        test('should show the next thumbnail when navigating during a slide', async () => {
            hold('1');
            const next = createViewer({ rect: NEXT_IMAGE, src: 'blob:http://localhost/next' });
            revealImage({ collection: COLLECTION, fileId: '2', hostEl, ...next });
            await flushDecode();
            holdImage({ fileId: '2', hostEl, ...next });

            show('3');
            await flushDecode();

            expect(getOverlay().firstElementChild.src).toBe('http://localhost/thumbnail-3');
        });

        test('should dissolve the thumbnail into its loaded image without a slide', async () => {
            holdRapidly();
            show('3');
            await flushDecode();
            const thumbnail = getOverlay().firstElementChild;

            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...createViewer({ rect: NEXT_IMAGE }) });
            await flushDecode();

            expect(thumbnail.style).toMatchObject({ opacity: '0', transform: 'translateX(0px)' });
        });

        test('should show only the latest thumbnail', async () => {
            holdRapidly();

            show('3');
            show('4');
            await flushDecode();

            expect(getOverlay().querySelectorAll('img')).toHaveLength(1);
            expect(getOverlay().firstElementChild.src).toBe('http://localhost/thumbnail-4');
        });

        test('should drop a thumbnail still decoding when navigating on to a file without one', async () => {
            const previous = holdRapidly();

            show('3');
            holdImage({ fileId: '3', hostEl, ...createViewer({ src: 'blob:http://localhost/never-shown' }) });
            await flushDecode();

            expect(getOverlay().firstElementChild).toBe(previous.imageEl);

            show('4');
            await flushDecode();

            expect(getOverlay().firstElementChild.src).toBe('http://localhost/thumbnail-4');
        });

        test('should not replace the image once the loaded image is revealing', async () => {
            const previous = holdRapidly();

            show('3');
            revealImage({ collection: COLLECTION, fileId: '3', hostEl, ...createViewer({ rect: NEXT_IMAGE }) });
            await flushDecode();

            expect(getOverlay().firstElementChild).toBe(previous.imageEl);
        });

        test('should ignore another host element', async () => {
            const previous = holdRapidly();

            showThumbnail({ fileId: '3', getDisplaySize, hostEl: document.createElement('div'), url: 'x' });
            await flushDecode();

            expect(getOverlay().firstElementChild).toBe(previous.imageEl);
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
});
