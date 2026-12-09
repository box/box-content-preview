import FilmstripV2Loader, {
    FILMSTRIP_V2_METRIC,
    FilmstripV2Manifest,
    getSheetForTime,
    getTileRect,
    Options,
    validateManifest,
} from '../FilmstripV2Loader';

// 8x8 tiles at 1 fps (64 s per sheet), 160x90 tiles, 150 s of video over three sheets
const MANIFEST: FilmstripV2Manifest = {
    columns: 8,
    duration: 150,
    frame_height: 90,
    frames_per_sheet: 64,
    interval: 1,
    rows: 8,
    sheet_duration: 64,
    sheets: 3,
    version: 2,
};
const SHEET_WIDTH = 8 * 160;
const SHEET_HEIGHT = 8 * 90;

const createImage = (): HTMLImageElement =>
    ({ naturalHeight: SHEET_HEIGHT, naturalWidth: SHEET_WIDTH }) as unknown as HTMLImageElement;

const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, reject, resolve };
};

describe('lib/viewers/media/FilmstripV2Loader', () => {
    let revokeObjectURL: jest.Mock;

    beforeEach(() => {
        revokeObjectURL = jest.fn();
        global.URL.revokeObjectURL = revokeObjectURL;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const createLoader = (options: Partial<Options> = {}) => {
        const fetchBlobUrl = jest.fn((url: string) => Promise.resolve(`blob:${url}`));
        const loader = new FilmstripV2Loader({
            createUrl: asset => `https://dl.box.com/filmstrip_v2/${asset}`,
            fetchBlobUrl,
            fetchJson: jest.fn(() => Promise.resolve(MANIFEST)),
            loadImage: jest.fn(() => Promise.resolve(createImage())),
            ...options,
        });
        return { fetchBlobUrl, loader };
    };

    const wait = (ms = 0) =>
        new Promise(resolve => {
            setTimeout(resolve, ms);
        });
    const flush = () => wait();

    describe('validateManifest()', () => {
        test('should accept a version 2 manifest', () => {
            expect(validateManifest(MANIFEST)).toEqual(MANIFEST);
        });

        test('should derive frames_per_sheet when it is missing', () => {
            const { frames_per_sheet: framesPerSheet, ...manifest } = MANIFEST;
            expect(validateManifest(manifest)?.frames_per_sheet).toBe(64);
        });

        test.each`
            field               | value
            ${'version'}        | ${1}
            ${'columns'}        | ${0}
            ${'interval'}       | ${-1}
            ${'sheet_duration'} | ${'64'}
            ${'sheets'}         | ${undefined}
        `('should reject $field of $value', ({ field, value }) => {
            expect(validateManifest({ ...MANIFEST, [field]: value })).toBeUndefined();
        });

        test('should reject a payload that is not an object', () => {
            expect(validateManifest(null)).toBeUndefined();
            expect(validateManifest('manifest')).toBeUndefined();
        });
    });

    describe('getTileRect()', () => {
        test.each`
            time    | sheet | x       | y
            ${0}    | ${1}  | ${0}    | ${0}
            ${9.5}  | ${1}  | ${160}  | ${90}
            ${63.9} | ${1}  | ${1120} | ${630}
            ${64}   | ${2}  | ${0}    | ${0}
            ${130}  | ${3}  | ${320}  | ${0}
        `('should place $time s on sheet $sheet at $x,$y', ({ time, sheet, x, y }) => {
            expect(getTileRect(MANIFEST, time, SHEET_WIDTH)).toEqual({ height: 90, sheet, width: 160, x, y });
        });

        test('should clamp to the last frame of the short last sheet', () => {
            // The last sheet starts at 128 s, so 150 s of video leaves 23 frames on it
            expect(getTileRect(MANIFEST, 150, SHEET_WIDTH)).toMatchObject({ sheet: 3, x: 6 * 160, y: 2 * 90 });
            expect(getTileRect(MANIFEST, 500, SHEET_WIDTH)).toMatchObject({ sheet: 3, x: 6 * 160, y: 2 * 90 });
        });

        test('should clamp a time before the start to the first frame', () => {
            expect(getTileRect(MANIFEST, -5, SHEET_WIDTH)).toMatchObject({ sheet: 1, x: 0, y: 0 });
        });

        test('should keep a time at the end of an exactly full video on the last sheet', () => {
            const manifest = { ...MANIFEST, duration: 128, sheets: 2 };
            expect(getSheetForTime(manifest, 128)).toBe(2);
            expect(getTileRect(manifest, 128, SHEET_WIDTH)).toMatchObject({ sheet: 2, x: 7 * 160, y: 7 * 90 });
        });

        test('should not lose a frame to float error', () => {
            const manifest = { ...MANIFEST, interval: 0.1, sheet_duration: 6.4 };
            expect(getTileRect(manifest, 0.3, SHEET_WIDTH).x).toBe(3 * 160);
        });
    });

    describe('load()', () => {
        test('should load and keep the manifest', async () => {
            const onMetric = jest.fn();
            const { loader } = createLoader({ onMetric });

            await expect(loader.load()).resolves.toEqual(MANIFEST);
            expect(loader.manifest).toEqual(MANIFEST);
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.manifestLoaded, expect.any(Object));
        });

        test('should report an invalid manifest', async () => {
            const onMetric = jest.fn();
            const { loader } = createLoader({ fetchJson: () => Promise.resolve({ version: 2 }), onMetric });

            await expect(loader.load()).resolves.toBeUndefined();
            expect(loader.unavailableReason).toBe('invalid_manifest');
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.unavailable, { reason: 'invalid_manifest' });
        });

        test.each`
            name                   | fetchJson
            ${'a rejected fetch'}  | ${() => Promise.reject(new Error('404'))}
            ${'an empty response'} | ${() => Promise.resolve(undefined)}
        `('should report $name as a failed load', async ({ fetchJson }) => {
            const { loader } = createLoader({ fetchJson });

            await expect(loader.load()).resolves.toBeUndefined();
            expect(loader.unavailableReason).toBe('load_failed');
        });
    });

    describe('sheets', () => {
        test('should load only the sheet for a time and return its tile', async () => {
            const onSheetReady = jest.fn();
            const { fetchBlobUrl, loader } = createLoader({ onSheetReady });
            await loader.load();

            expect(loader.getTile(70)).toBeUndefined();

            loader.requestSheetAt(70, { immediate: true });
            await flush();

            expect(fetchBlobUrl).toHaveBeenCalledTimes(1);
            expect(fetchBlobUrl).toHaveBeenCalledWith('https://dl.box.com/filmstrip_v2/2.webp', expect.anything());
            expect(onSheetReady).toHaveBeenCalledWith(2);
            expect(loader.getTile(70)).toMatchObject({
                height: 90,
                url: 'blob:https://dl.box.com/filmstrip_v2/2.webp',
                width: 160,
                x: 6 * 160,
                y: 0,
            });
        });

        test('should share one request between repeated and concurrent calls for a sheet', async () => {
            const blobUrl = deferred<string>();
            const fetchBlobUrl = jest.fn(() => blobUrl.promise);
            const { loader } = createLoader({ fetchBlobUrl });
            await loader.load();

            loader.requestSheetAt(1, { immediate: true });
            loader.requestSheetAt(2, { immediate: true });
            loader.requestSheetAt(10);
            blobUrl.resolve('blob:1');
            await flush();
            loader.requestSheetAt(20, { immediate: true });

            expect(fetchBlobUrl).toHaveBeenCalledTimes(1);
        });

        test('should only fetch the sheet a fast sweep settles on', async () => {
            jest.useFakeTimers();
            const { fetchBlobUrl, loader } = createLoader();
            await loader.load();

            [10, 70, 135, 80].forEach(time => {
                loader.requestSheetAt(time);
                jest.advanceTimersByTime(50);
            });
            expect(fetchBlobUrl).not.toHaveBeenCalled();

            // Moving within the same sheet doesn't restart the wait
            loader.requestSheetAt(90);
            jest.advanceTimersByTime(50);

            expect(fetchBlobUrl).toHaveBeenCalledTimes(1);
            expect(fetchBlobUrl).toHaveBeenCalledWith('https://dl.box.com/filmstrip_v2/2.webp', expect.anything());
        });

        test('should keep at most maxSheets and revoke the least recently used one', async () => {
            const { loader } = createLoader({
                fetchJson: () => Promise.resolve({ ...MANIFEST, duration: 640, sheets: 10 }),
                maxSheets: 2,
            });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            loader.requestSheetAt(64, { immediate: true });
            await flush();

            // Reading sheet 1 makes sheet 2 the least recently used
            expect(loader.getTile(0)).toBeDefined();
            loader.requestSheetAt(128, { immediate: true });
            await flush();

            expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://dl.box.com/filmstrip_v2/2.webp');
            expect(Array.from(loader.sheets.keys())).toEqual([1, 3]);
        });

        test('should build each sheet URL once', async () => {
            const createUrl = jest.fn((asset: string) => `https://dl.box.com/${asset}?_cache_buster=${Math.random()}`);
            const { fetchBlobUrl, loader } = createLoader({
                createUrl,
                fetchJson: () => Promise.resolve({ ...MANIFEST, duration: 640, sheets: 10 }),
                maxSheets: 1,
            });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            loader.requestSheetAt(64, { immediate: true });
            await flush();
            loader.requestSheetAt(0, { immediate: true });
            await flush();

            expect(fetchBlobUrl.mock.calls[0][0]).toBe(fetchBlobUrl.mock.calls[2][0]);
            expect(createUrl).toHaveBeenCalledTimes(3); // manifest.json, 1.webp, 2.webp
        });

        test('should report a sheet that fails and allow it to be requested again', async () => {
            const onMetric = jest.fn();
            const fetchBlobUrl = jest.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValue('blob:1');
            const { loader } = createLoader({ fetchBlobUrl, onMetric });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, { sheet: 1 });

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            expect(loader.getTile(0)).toBeDefined();
        });

        test('should revoke the blob URL of a sheet that fails to decode', async () => {
            const { loader } = createLoader({ loadImage: () => Promise.reject(new Error('decode')) });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();

            expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://dl.box.com/filmstrip_v2/1.webp');
            expect(loader.getTile(0)).toBeUndefined();
        });
    });

    describe('destroy()', () => {
        test('should abort requests, cancel the debounce, and revoke every sheet', async () => {
            const secondSheet = deferred<string>();
            const signals: AbortSignal[] = [];
            const fetchBlobUrl = jest.fn((url: string, signal: AbortSignal) => {
                signals.push(signal);
                return url.endsWith('2.webp') ? secondSheet.promise : Promise.resolve(`blob:${url}`);
            });
            const onSheetReady = jest.fn();
            const { loader } = createLoader({ debounceMs: 10, fetchBlobUrl, onSheetReady });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            loader.requestSheetAt(64, { immediate: true });
            loader.requestSheetAt(130);

            loader.destroy();
            secondSheet.resolve('blob:2');
            await wait(30);

            expect(signals[1].aborted).toBe(true);
            // The debounced third sheet never fetches
            expect(fetchBlobUrl).toHaveBeenCalledTimes(2);
            expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://dl.box.com/filmstrip_v2/1.webp');
            expect(revokeObjectURL).toHaveBeenCalledWith('blob:2');
            expect(onSheetReady).toHaveBeenCalledTimes(1);
            expect(loader.sheets.size).toBe(0);
        });
    });
});
