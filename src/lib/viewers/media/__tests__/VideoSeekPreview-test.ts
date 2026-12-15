import VideoSeekPreview from '../VideoSeekPreview';
import type { FilmstripV2Tile } from '../filmstripV2';

describe('lib/viewers/media/VideoSeekPreview', () => {
    let containerEl: HTMLDivElement;
    let frames: FrameRequestCallback[];
    let mediaEl: HTMLVideoElement;
    let onHide: jest.Mock;
    let onShow: jest.Mock;
    let preview: VideoSeekPreview;

    const loadFilmstrip = (): void => {
        preview.setFilmstrip('blob:http://localhost/filmstrip', 2);
        const imageEl = preview.imageEl as HTMLImageElement;
        Object.defineProperty(imageEl, 'naturalWidth', { configurable: true, value: 16000 });
        Object.defineProperty(imageEl, 'naturalHeight', { configurable: true, value: 180 });
        imageEl.dispatchEvent(new Event('load'));
    };

    const setBuffered = (ranges: [number, number][]): void => {
        Object.defineProperty(mediaEl, 'buffered', {
            configurable: true,
            value: {
                end: (i: number) => ranges[i][1],
                length: ranges.length,
                start: (i: number) => ranges[i][0],
            },
        });
    };

    const setMediaProp = (name: string, value: unknown): HTMLVideoElement =>
        Object.defineProperty(mediaEl, name, { configurable: true, value });

    const seek = (currentTime: number, { advance = true } = {}): void => {
        mediaEl.currentTime = currentTime;
        mediaEl.dispatchEvent(new Event('seeking'));
        if (advance) {
            jest.advanceTimersByTime(80);
        }
    };

    const flushFrames = (): void => frames.splice(0).forEach(cb => cb(0));

    beforeEach(() => {
        jest.useFakeTimers();
        frames = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => frames.push(cb));
        containerEl = document.body.appendChild(document.createElement('div'));
        mediaEl = containerEl.appendChild(document.createElement('video'));
        Object.defineProperty(mediaEl, 'currentTime', { configurable: true, value: 0, writable: true });
        setMediaProp('paused', false);

        onHide = jest.fn();
        onShow = jest.fn();
        preview = new VideoSeekPreview({ mediaEl, onHide, onShow });
    });

    afterEach(() => {
        preview.destroy();
        containerEl.remove();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    describe('seeking', () => {
        test('should not show before the filmstrip loads, for buffered targets, or for seeks that finish quickly', () => {
            seek(30);
            expect(preview.isVisible()).toBe(false);

            loadFilmstrip();
            setBuffered([[0, 20]]);
            seek(5);
            expect(preview.isVisible()).toBe(false);

            seek(60, { advance: false });
            mediaEl.dispatchEvent(new Event('seeked'));
            jest.advanceTimersByTime(100);
            expect(preview.isVisible()).toBe(false);
            expect(onShow).not.toHaveBeenCalled();
        });

        test('should draw the target frame from the sprite and call onShow once', () => {
            loadFilmstrip();
            const context = preview.canvasEl.getContext('2d') as CanvasRenderingContext2D;
            jest.spyOn(context, 'drawImage');

            seek(30);
            seek(206); // frame 103: row 1, column 3

            expect(context.drawImage).toHaveBeenLastCalledWith(preview.imageEl, 3 * 160, 90, 160, 90, 0, 0, 160, 90);
            expect(preview.isVisible()).toBe(true);
            expect(onShow).toHaveBeenCalledTimes(1);
        });

        test('should hide immediately when a seek lands in the buffered range', () => {
            loadFilmstrip();
            preview.showFrame(60);
            setBuffered([[50, 70]]);

            seek(60, { advance: false });

            expect(preview.isVisible()).toBe(false);
            expect(preview.el).toHaveClass('bp-is-immediate');
            expect(onHide).toHaveBeenCalledTimes(1);
        });

        test('should dim on the next frame and undim once the target is buffered', () => {
            loadFilmstrip();

            seek(30);
            expect(preview.el).not.toHaveClass('bp-is-dimmed');
            flushFrames();
            expect(preview.el).toHaveClass('bp-is-dimmed');

            mediaEl.dispatchEvent(new Event('canplay'));
            expect(preview.el).toHaveClass('bp-is-dimmed');

            setBuffered([[25, 35]]);
            mediaEl.dispatchEvent(new Event('canplay'));
            expect(preview.el).not.toHaveClass('bp-is-dimmed');
            expect(preview.isVisible()).toBe(true);
        });
    });

    describe('seeked', () => {
        test('should undim and hide once the next video frame is presented', () => {
            let presentFrame: () => void = () => {};
            mediaEl.requestVideoFrameCallback = jest.fn(callback => {
                presentFrame = () => callback(0, {} as VideoFrameCallbackMetadata);
                return 7;
            });
            loadFilmstrip();
            seek(30);
            flushFrames();

            mediaEl.dispatchEvent(new Event('seeked'));
            expect(preview.el).not.toHaveClass('bp-is-dimmed');
            expect(preview.isVisible()).toBe(true);

            presentFrame();
            jest.advanceTimersByTime(100);
            expect(preview.isVisible()).toBe(false);
            expect(onHide).toHaveBeenCalledTimes(1);
        });

        test('should hide on the next animation frame when paused', () => {
            setMediaProp('paused', true);
            loadFilmstrip();
            seek(30);
            flushFrames();

            mediaEl.dispatchEvent(new Event('seeked'));
            expect(preview.isVisible()).toBe(true);
            flushFrames();
            expect(preview.isVisible()).toBe(false);
        });

        test('should fall back to a timeout when no frame callback fires', () => {
            loadFilmstrip();
            seek(30);

            mediaEl.dispatchEvent(new Event('seeked'));
            jest.advanceTimersByTime(100);

            expect(preview.isVisible()).toBe(false);
        });

        test('should cancel a pending hide when another seek starts', () => {
            mediaEl.requestVideoFrameCallback = jest.fn(() => 7);
            mediaEl.cancelVideoFrameCallback = jest.fn();
            loadFilmstrip();
            seek(30);

            mediaEl.dispatchEvent(new Event('seeked'));
            seek(60, { advance: false });
            jest.advanceTimersByTime(100);

            expect(mediaEl.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
            expect(preview.isVisible()).toBe(true);
        });
    });

    describe('scrubbing', () => {
        test('should stay visible while dragging even when a seek finishes', () => {
            loadFilmstrip();
            seek(30);
            mediaEl.dispatchEvent(new Event('seeked'));

            preview.startScrub();
            preview.showFrame(60);
            mediaEl.dispatchEvent(new Event('seeked'));
            jest.advanceTimersByTime(250);

            expect(preview.isVisible()).toBe(true);
        });

        test('should ignore a late seeking event from an earlier drag position', () => {
            loadFilmstrip();
            setBuffered([[0, 20]]);
            preview.startScrub();
            mediaEl.currentTime = 10;
            preview.showFrame(60);

            mediaEl.dispatchEvent(new Event('seeking'));

            expect(preview.isVisible()).toBe(true);
        });

        test('should wait for the committed seek before hiding after the drag ends', () => {
            loadFilmstrip();
            preview.startScrub();
            preview.showFrame(60);
            seek(60);

            setMediaProp('seeking', true);
            preview.endScrub();
            jest.advanceTimersByTime(250);
            expect(preview.isVisible()).toBe(true);

            mediaEl.dispatchEvent(new Event('seeked'));
            jest.advanceTimersByTime(250);
            expect(preview.isVisible()).toBe(false);
        });

        test('should hide after the drag ends when no seek is in flight', () => {
            loadFilmstrip();
            preview.startScrub();
            preview.showFrame(60);

            setMediaProp('seeking', false);
            preview.endScrub();
            jest.advanceTimersByTime(250);

            expect(preview.isVisible()).toBe(false);
        });
    });

    describe('filmstrip_v2 sheets', () => {
        const sheetTile: FilmstripV2Tile = {
            height: 90,
            image: new Image(),
            url: 'blob:sheet',
            width: 160,
            x: 480,
            y: 90,
        };
        let tile: FilmstripV2Tile | undefined;
        let sheets: { getTile: jest.Mock; isSheetUnavailableAt: jest.Mock; requestSheetAt: jest.Mock };

        beforeEach(() => {
            tile = undefined;
            sheets = {
                getTile: jest.fn(() => tile),
                isSheetUnavailableAt: jest.fn(() => false),
                requestSheetAt: jest.fn(),
            };
            preview.setFilmstripSheets(sheets);
        });

        test('should draw the target frame from its sheet', () => {
            tile = sheetTile;
            const context = preview.canvasEl.getContext('2d') as CanvasRenderingContext2D;
            jest.spyOn(context, 'drawImage');

            seek(70);

            expect(sheets.getTile).toHaveBeenCalledWith(70);
            expect(context.drawImage).toHaveBeenLastCalledWith(sheetTile.image, 480, 90, 160, 90, 0, 0, 160, 90);
            expect(preview.isVisible()).toBe(true);
        });

        test('should request a missing sheet right away and show it if the seek is still waiting', () => {
            setMediaProp('seeking', true);
            seek(70);

            expect(preview.isVisible()).toBe(false);
            expect(sheets.requestSheetAt).toHaveBeenCalledWith(70, { immediate: true });

            tile = sheetTile;
            preview.handleSheetReady();

            expect(preview.isVisible()).toBe(true);
            expect(onShow).toHaveBeenCalledTimes(1);
        });

        test('should keep waiting on a missing sheet after hiding a visible frame for the new seek', () => {
            setMediaProp('seeking', true);
            tile = sheetTile;
            seek(30);
            expect(preview.isVisible()).toBe(true);

            tile = undefined;
            seek(70, { advance: false });
            expect(preview.isVisible()).toBe(false);

            tile = sheetTile;
            preview.handleSheetReady();
            expect(preview.isVisible()).toBe(true);
        });

        test('should not show a sheet that loads after the seek finished', () => {
            seek(70);

            tile = sheetTile;
            preview.handleSheetReady();

            expect(preview.isVisible()).toBe(false);
        });

        test('should hide mid-drag once a seek started before the sheet loaded lands on its frame', () => {
            setMediaProp('paused', true);
            preview.startScrub();
            expect(preview.showFrame(70)).toBe(false);
            mediaEl.currentTime = 70;

            tile = sheetTile;
            preview.handleSheetReady();
            expect(preview.isVisible()).toBe(true);

            mediaEl.dispatchEvent(new Event('seeked'));
            flushFrames();

            expect(preview.isVisible()).toBe(false);
        });

        test('should replace an older frame mid-drag with the one waiting on the sheet, then hide when its seek lands', () => {
            setMediaProp('paused', true);
            preview.startScrub();
            tile = sheetTile;
            preview.showFrame(30);
            tile = undefined;
            expect(preview.showFrame(70)).toBe(false);
            expect(preview.isVisible()).toBe(true);
            mediaEl.currentTime = 70;

            tile = sheetTile;
            preview.handleSheetReady();
            expect(sheets.getTile).toHaveBeenLastCalledWith(70);
            expect(preview.frameTime).toBe(70);

            mediaEl.dispatchEvent(new Event('seeked'));
            flushFrames();

            expect(preview.isVisible()).toBe(false);
        });

        test('should hide an older frame mid-drag when the seek lands before the awaited sheet loads', () => {
            setMediaProp('paused', true);
            preview.startScrub();
            tile = sheetTile;
            preview.showFrame(30);
            tile = undefined;
            preview.showFrame(70);
            mediaEl.currentTime = 70;

            mediaEl.dispatchEvent(new Event('seeked'));
            flushFrames();
            expect(preview.isVisible()).toBe(false);

            setBuffered([[65, 75]]);
            tile = sheetTile;
            preview.handleSheetReady();
            expect(preview.isVisible()).toBe(false);
        });

        test('should not cover buffered video with a sheet requested before the drag reached it', () => {
            preview.startScrub();
            preview.showFrame(700);
            preview.showVideo();

            tile = sheetTile;
            preview.handleSheetReady();

            expect(preview.isVisible()).toBe(false);
        });

        test('should stop waiting on a sheet once the drag draws another frame', () => {
            preview.startScrub();
            preview.showFrame(70);

            tile = sheetTile;
            preview.showFrame(30);
            preview.handleSheetReady();

            expect(preview.frameTime).toBe(30);
            expect(sheets.getTile).not.toHaveBeenLastCalledWith(70);
        });

        test('should stay visible mid-drag when a seek lands away from the drawn frame', () => {
            setMediaProp('paused', true);
            preview.startScrub();
            mediaEl.currentTime = 30;
            tile = sheetTile;
            preview.showFrame(70);

            mediaEl.dispatchEvent(new Event('seeked'));
            flushFrames();
            jest.advanceTimersByTime(250);

            expect(preview.isVisible()).toBe(true);
        });
    });

    test('destroy() should remove the overlay and stop listening to the video', () => {
        loadFilmstrip();

        preview.destroy();
        seek(30);

        expect(containerEl.contains(preview.el)).toBe(false);
        expect(onShow).not.toHaveBeenCalled();
    });

    describe('real frames', () => {
        const createFrame = (): HTMLCanvasElement =>
            Object.assign(document.createElement('canvas'), { height: 720, width: 1280 });
        const isSharp = (): boolean => preview.el.classList.contains('bp-is-sharp');
        const createPreview = (getFrame: (time: number) => HTMLCanvasElement | undefined): void => {
            preview.destroy();
            preview = new VideoSeekPreview({ getFrame, mediaEl, onHide, onShow });
        };

        test('should draw the real frame unblurred, and the filmstrip where none is ready', () => {
            const frame = createFrame();
            createPreview(time => (time === 30 ? frame : undefined));

            expect(preview.showFrame(30)).toBe(true);
            expect(isSharp()).toBe(true);
            expect(preview.canvasEl.width).toBe(1280);

            loadFilmstrip();
            expect(preview.showFrame(10)).toBe(true);
            expect(isSharp()).toBe(false);
            expect(preview.canvasEl.height).toBe(90);
        });

        test('should redraw the visible frame once its real frame is ready', () => {
            let frame: HTMLCanvasElement | undefined;
            createPreview(() => frame);
            loadFilmstrip();
            preview.showFrame(30);

            frame = createFrame();
            preview.redraw();

            expect(isSharp()).toBe(true);
            expect(preview.canvasEl.width).toBe(1280);
        });

        test('should not redraw while hidden', () => {
            const getFrame = jest.fn();
            createPreview(getFrame);

            preview.redraw();

            expect(getFrame).not.toHaveBeenCalled();
        });
    });
});
