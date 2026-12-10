import FilmstripV2Loader, {
    FILMSTRIP_V2_METRIC,
    FilmstripV2Manifest,
    getSheetForTime,
    getTileRect,
    isConstrainedConnection,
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
const SHEET_BYTES = SHEET_WIDTH * SHEET_HEIGHT * 4;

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
            ${'sheets'}         | ${2.5}
            ${'rows'}           | ${7.5}
        `('should reject $field of $value', ({ field, value }) => {
            expect(validateManifest({ ...MANIFEST, [field]: value })).toBeUndefined();
        });

        test('should reject a manifest with more sheets than its frames fill', () => {
            expect(validateManifest({ ...MANIFEST, duration: 63.99999, sheets: 2 })).toBeUndefined();
            expect(validateManifest({ ...MANIFEST, duration: 64, sheets: 2 })).toBeDefined();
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

        test('should place a time just short of a sheet boundary on the first frame of the next sheet', () => {
            expect(getTileRect(MANIFEST, 63.99999, SHEET_WIDTH)).toMatchObject({ sheet: 2, x: 0, y: 0 });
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

        test('should share one manifest request between concurrent calls', async () => {
            const fetchJson = jest.fn(() => Promise.resolve(MANIFEST));
            const { loader } = createLoader({ fetchJson });

            const [first, second] = await Promise.all([loader.load(), loader.load()]);

            expect(first).toEqual(MANIFEST);
            expect(second).toEqual(MANIFEST);
            expect(fetchJson).toHaveBeenCalledTimes(1);
        });

        test('should wait for the rep to convert before fetching the manifest', async () => {
            const repReady = deferred<void>();
            const fetchJson = jest.fn(() => Promise.resolve(MANIFEST));
            const { loader } = createLoader({ fetchJson, repReady: repReady.promise });

            const load = loader.load();
            await flush();
            expect(fetchJson).not.toHaveBeenCalled();

            repReady.resolve();
            await expect(load).resolves.toEqual(MANIFEST);
            expect(fetchJson).toHaveBeenCalledTimes(1);
        });

        test('should report a failed conversion without fetching the manifest', async () => {
            const onMetric = jest.fn();
            const fetchJson = jest.fn(() => Promise.resolve(MANIFEST));
            const { loader } = createLoader({ fetchJson, onMetric, repReady: Promise.reject(new Error('error')) });

            await expect(loader.load()).resolves.toBeUndefined();
            expect(loader.unavailableReason).toBe('conversion_error');
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.unavailable, { reason: 'conversion_error' });
            expect(fetchJson).not.toHaveBeenCalled();
        });

        test('should not fetch the manifest when destroyed while the rep converts', async () => {
            const repReady = deferred<void>();
            const fetchJson = jest.fn(() => Promise.resolve(MANIFEST));
            const { loader } = createLoader({ fetchJson, repReady: repReady.promise });

            const load = loader.load();
            loader.destroy();
            repReady.resolve();

            await expect(load).resolves.toBeUndefined();
            expect(fetchJson).not.toHaveBeenCalled();
        });

        test('should settle without a conversion error when destroyed while the rep never settles', async () => {
            const onMetric = jest.fn();
            const fetchJson = jest.fn(() => Promise.resolve(MANIFEST));
            const { loader } = createLoader({ fetchJson, onMetric, repReady: new Promise(() => {}) });

            const load = loader.load();
            loader.destroy();

            await expect(load).resolves.toBeUndefined();
            expect(loader.unavailableReason).toBeUndefined();
            expect(onMetric).not.toHaveBeenCalled();
            expect(fetchJson).not.toHaveBeenCalled();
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

        test('should drop the wait for a sheet when the hover moves back to a decoded sheet', async () => {
            const { fetchBlobUrl, loader } = createLoader();
            await loader.load();
            await loader.loadSheet(1);
            jest.useFakeTimers();

            loader.requestSheetAt(70);
            jest.advanceTimersByTime(50);
            loader.requestSheetAt(0);
            jest.advanceTimersByTime(100);

            expect(fetchBlobUrl).toHaveBeenCalledTimes(1);
            expect(fetchBlobUrl).toHaveBeenCalledWith('https://dl.box.com/filmstrip_v2/1.webp', expect.anything());
        });

        test('should keep the wait for a hovered sheet while the playhead requests another', async () => {
            jest.useFakeTimers();
            const { fetchBlobUrl, loader } = createLoader();
            await loader.load();

            loader.requestSheetAt(70);
            loader.requestSheetAt(0, { immediate: true });
            jest.advanceTimersByTime(100);

            expect(fetchBlobUrl.mock.calls.map(([url]) => url)).toEqual([
                'https://dl.box.com/filmstrip_v2/1.webp',
                'https://dl.box.com/filmstrip_v2/2.webp',
            ]);
        });

        test('should keep decoded sheets within maxDecodedBytes but keep every download', async () => {
            const { fetchBlobUrl, loader } = createLoader({
                fetchJson: () => Promise.resolve({ ...MANIFEST, duration: 640, sheets: 10 }),
                maxDecodedBytes: 2 * SHEET_BYTES,
            });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            loader.requestSheetAt(64, { immediate: true });
            await flush();

            // Reading sheet 1 makes sheet 2 the least recently used
            expect(loader.getTile(0)).toBeDefined();
            loader.requestSheetAt(128, { immediate: true });
            await flush();

            expect(Array.from(loader.sheets.keys())).toEqual([1, 3]);
            expect(loader.decodedBytes).toBe(2 * SHEET_BYTES);
            expect(revokeObjectURL).not.toHaveBeenCalled();

            // A downloaded sheet decodes again without the debounce or another download
            loader.requestSheetAt(70);
            await flush();

            expect(loader.getTile(70)).toBeDefined();
            expect(fetchBlobUrl).toHaveBeenCalledTimes(3);
        });

        test('should reuse a decoded sheet instead of decoding it again', async () => {
            const loadImage = jest.fn(() => Promise.resolve(createImage()));
            const { loader } = createLoader({ loadImage, maxDecodedBytes: 2 * SHEET_BYTES });
            await loader.load();

            await loader.loadSheet(1);
            await loader.loadSheet(1);
            await loader.loadSheet(2);

            expect(loadImage).toHaveBeenCalledTimes(2);
            expect(loader.decodedBytes).toBe(2 * SHEET_BYTES);
            expect(Array.from(loader.sheets.keys())).toEqual([1, 2]);
        });

        test('should keep the newest sheet decoded even when it alone is over budget', async () => {
            const { loader } = createLoader({ maxDecodedBytes: 1 });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();

            expect(loader.getTile(0)).toBeDefined();
        });

        test('should report a sheet that fails and retry it with the same URL', async () => {
            const onMetric = jest.fn();
            const createUrl = jest.fn((asset: string) => `https://dl.box.com/${asset}?_cache_buster=${Math.random()}`);
            const fetchBlobUrl = jest.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValue('blob:1');
            const { loader } = createLoader({ createUrl, fetchBlobUrl, onMetric });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, { preload: false, sheet: 1 });

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            expect(loader.getTile(0)).toBeDefined();
            expect(fetchBlobUrl.mock.calls[0][0]).toBe(fetchBlobUrl.mock.calls[1][0]);
        });

        test('should drop the download of a sheet that fails to decode so it downloads again', async () => {
            const onMetric = jest.fn();
            const { fetchBlobUrl, loader } = createLoader({
                loadImage: jest.fn().mockRejectedValueOnce(new Error('decode')).mockResolvedValue(createImage()),
                onMetric,
            });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            await flush();

            expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://dl.box.com/filmstrip_v2/1.webp');
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, { reason: 'decode', sheet: 1 });
            expect(loader.getTile(0)).toBeUndefined();
            expect(loader.hasSheetAt(0)).toBe(false);

            loader.requestSheetAt(0, { immediate: true });
            await flush();

            expect(fetchBlobUrl).toHaveBeenCalledTimes(2);
            expect(loader.getTile(0)).toBeDefined();
        });

        test('should drop a sheet too small for its tiles so it downloads again', async () => {
            const onMetric = jest.fn();
            const shortImage = { naturalHeight: 2 * 90, naturalWidth: SHEET_WIDTH } as unknown as HTMLImageElement;
            const onSheetReady = jest.fn();
            const { fetchBlobUrl, loader } = createLoader({
                loadImage: jest.fn().mockResolvedValueOnce(shortImage).mockResolvedValue(createImage()),
                onMetric,
                onSheetReady,
            });
            await loader.load();

            loader.requestSheetAt(20, { immediate: true });
            await flush();

            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, { reason: 'size', sheet: 1 });
            expect(onSheetReady).not.toHaveBeenCalled();
            expect(loader.hasSheetAt(20)).toBe(false);

            loader.requestSheetAt(20, { immediate: true });
            await flush();

            expect(fetchBlobUrl).toHaveBeenCalledTimes(2);
            expect(loader.getTile(20)).toBeDefined();
        });

        test('should accept a last sheet with only the rows its frames need', async () => {
            const lastSheet = { naturalHeight: 3 * 90, naturalWidth: SHEET_WIDTH } as unknown as HTMLImageElement;
            const { loader } = createLoader({ loadImage: jest.fn(() => Promise.resolve(lastSheet)) });
            await loader.load();

            loader.requestSheetAt(150, { immediate: true });
            await flush();

            expect(loader.getTile(150)).toMatchObject({ x: 6 * 160, y: 2 * 90 });
        });

        test('should not fetch a hovered sheet when the hover metric destroys the loader', async () => {
            jest.useFakeTimers();
            const { fetchBlobUrl, loader } = createLoader();
            loader.onMetric = event => {
                if (event === FILMSTRIP_V2_METRIC.hovered) {
                    loader.destroy();
                }
            };
            await loader.load();

            loader.requestSheetAt(70);
            jest.advanceTimersByTime(100);

            expect(fetchBlobUrl).not.toHaveBeenCalled();
        });
    });

    describe('preload', () => {
        // Five sheets
        const FIVE_SHEETS = { ...MANIFEST, duration: 300, sheets: 5 };
        // Keeps a hover's own sheet request from firing during the test, so only the preload downloads
        const HOVER_WITHOUT_FETCH = { debounceMs: 60_000 };
        const sheetOf = (url: string): number => Number(/(\d+)\.webp/.exec(url)?.[1]);

        const createTrackedFetch = () => {
            const state = { inFlight: 0, maxInFlight: 0 };
            const fetchBlobUrl = jest.fn((url: string) => {
                state.inFlight += 1;
                state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
                return wait(1).then(() => {
                    state.inFlight -= 1;
                    return `blob:${url}`;
                });
            });
            return { fetchBlobUrl, state };
        };

        const trackPreloadDone = () => {
            const done = deferred<void>();
            const onMetric = jest.fn((event: string) => {
                if (event === FILMSTRIP_V2_METRIC.preloadDone) {
                    done.resolve();
                }
            });
            return { onMetric, preloadDone: done.promise };
        };

        test.each`
            sheets | preloadMaxSheets | expected
            ${5}   | ${6}             | ${true}
            ${6}   | ${6}             | ${true}
            ${7}   | ${6}             | ${false}
            ${120} | ${undefined}     | ${true}
            ${121} | ${undefined}     | ${false}
            ${1}   | ${0}             | ${false}
        `(
            'should return $expected from canPreload() for $sheets sheets with preloadMaxSheets $preloadMaxSheets',
            async ({ expected, preloadMaxSheets, sheets }) => {
                const { loader } = createLoader({
                    fetchJson: () => Promise.resolve({ ...MANIFEST, duration: sheets * 64, sheets }),
                    preloadMaxSheets,
                });
                expect(loader.canPreload()).toBe(false);

                await loader.load();

                expect(loader.canPreload()).toBe(expected);
            },
        );

        test('should download every sheet nearest the time first, one at a time, without decoding', async () => {
            const { onMetric, preloadDone } = trackPreloadDone();
            const loadImage = jest.fn(() => Promise.resolve(createImage()));
            const { fetchBlobUrl, state } = createTrackedFetch();
            const { loader } = createLoader({
                fetchBlobUrl,
                fetchJson: () => Promise.resolve(FIVE_SHEETS),
                loadImage,
                onMetric,
            });
            await loader.load();

            loader.startPreload(130);
            await preloadDone;

            expect(fetchBlobUrl.mock.calls.map(([url]) => sheetOf(url))).toEqual([3, 2, 4, 1, 5]);
            expect(state.maxInFlight).toBe(1);
            expect(loadImage).not.toHaveBeenCalled();
            expect(loader.isPreloadDone).toBe(true);
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.preloadDone, {
                duration_ms: expect.any(Number),
                sheets: 5,
            });
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetLoaded, {
                duration_ms: expect.any(Number),
                preload: true,
                sheet: 3,
            });
        });

        test('should download preloadConcurrency sheets at once', async () => {
            const { onMetric, preloadDone } = trackPreloadDone();
            const { fetchBlobUrl, state } = createTrackedFetch();
            const { loader } = createLoader({
                fetchBlobUrl,
                fetchJson: () => Promise.resolve(FIVE_SHEETS),
                onMetric,
                preloadConcurrency: 2,
            });
            await loader.load();

            loader.startPreload(0);
            await preloadDone;

            expect(fetchBlobUrl).toHaveBeenCalledTimes(5);
            expect(state.maxInFlight).toBe(2);
        });

        test('should fill every slot after resuming while one of its downloads is still running', async () => {
            const downloads = new Map<number, ReturnType<typeof deferred<string>>>();
            const fetchBlobUrl = jest.fn((url: string) => {
                const download = deferred<string>();
                downloads.set(sheetOf(url), download);
                return download.promise;
            });
            const { loader } = createLoader({
                fetchBlobUrl,
                fetchJson: () => Promise.resolve(FIVE_SHEETS),
                preloadConcurrency: 2,
            });
            await loader.load();

            loader.startPreload(0);
            loader.pausePreload();
            downloads.get(1)?.resolve('blob:1');
            await flush();

            // Sheet 2 is still downloading, so the resume fills the free slot with sheet 3
            loader.startPreload(64);

            expect(fetchBlobUrl.mock.calls.map(([url]) => sheetOf(url))).toEqual([1, 2, 3]);
        });

        test('should start more downloads right away when the concurrency rises', async () => {
            const fetchBlobUrl = jest.fn(() => new Promise<string>(() => {}));
            const { loader } = createLoader({ fetchBlobUrl, fetchJson: () => Promise.resolve(FIVE_SHEETS) });
            await loader.load();

            loader.startPreload(0);
            expect(fetchBlobUrl).toHaveBeenCalledTimes(1);

            loader.setPreloadConcurrency(2);
            expect(fetchBlobUrl).toHaveBeenCalledTimes(2);
        });

        test.each([0, -1, NaN])('should treat a concurrency of %s as 1', concurrency => {
            const { loader } = createLoader({ preloadConcurrency: concurrency });

            expect(loader.preloadConcurrency).toBe(1);
        });

        test('should move the preload to the hovered area', async () => {
            const downloads: { resolve: (url: string) => void; url: string }[] = [];
            const fetchBlobUrl = jest.fn((url: string) => {
                const download = deferred<string>();
                downloads.push({ resolve: download.resolve, url });
                return download.promise;
            });
            const { loader } = createLoader({
                ...HOVER_WITHOUT_FETCH,
                fetchBlobUrl,
                fetchJson: () => Promise.resolve(FIVE_SHEETS),
            });
            await loader.load();

            loader.startPreload(0);
            loader.requestSheetAt(299);
            downloads[0].resolve('blob:1');
            await flush();

            expect(sheetOf(downloads[1].url)).toBe(5);

            downloads[1].resolve('blob:5');
            await flush();

            expect(sheetOf(downloads[2].url)).toBe(4);
            loader.destroy();
        });

        test('should sort from the playhead again when the preload resumes after a hover', async () => {
            const downloads: { resolve: (url: string) => void; url: string }[] = [];
            const fetchBlobUrl = jest.fn((url: string) => {
                const download = deferred<string>();
                downloads.push({ resolve: download.resolve, url });
                return download.promise;
            });
            const { loader } = createLoader({
                ...HOVER_WITHOUT_FETCH,
                fetchBlobUrl,
                fetchJson: () => Promise.resolve(FIVE_SHEETS),
            });
            await loader.load();

            loader.startPreload(0);
            loader.requestSheetAt(299);
            loader.pausePreload();
            downloads[0].resolve('blob:1');
            await flush();
            loader.startPreload(0);

            expect(sheetOf(downloads[1].url)).toBe(2);
            loader.destroy();
        });

        test('should stop starting downloads when paused and resume from the new time', async () => {
            const downloads: { resolve: (url: string) => void; url: string }[] = [];
            const fetchBlobUrl = jest.fn((url: string) => {
                const download = deferred<string>();
                downloads.push({ resolve: download.resolve, url });
                return download.promise;
            });
            const { loader } = createLoader({ fetchBlobUrl, fetchJson: () => Promise.resolve(FIVE_SHEETS) });
            await loader.load();

            loader.startPreload(0);
            loader.pausePreload();
            downloads[0].resolve('blob:1');
            await flush();

            expect(fetchBlobUrl).toHaveBeenCalledTimes(1);

            loader.startPreload(299);

            expect(fetchBlobUrl).toHaveBeenCalledTimes(2);
            expect(sheetOf(downloads[1].url)).toBe(5);
        });

        test('should share a download already started for the playhead', async () => {
            const { onMetric, preloadDone } = trackPreloadDone();
            const { fetchBlobUrl, loader } = createLoader({ fetchJson: () => Promise.resolve(FIVE_SHEETS), onMetric });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            loader.startPreload(0);
            await preloadDone;

            expect(fetchBlobUrl).toHaveBeenCalledTimes(5);
            expect(fetchBlobUrl.mock.calls.map(([url]) => sheetOf(url))).toEqual([1, 2, 3, 4, 5]);
        });

        test('should do nothing for a filmstrip over preloadMaxSheets', async () => {
            const { fetchBlobUrl, loader } = createLoader({
                fetchJson: () => Promise.resolve(FIVE_SHEETS),
                preloadMaxSheets: 4,
            });
            await loader.load();

            loader.startPreload(0);
            await flush();

            expect(fetchBlobUrl).not.toHaveBeenCalled();
        });

        test('should finish past a sheet that fails and leave it for on-demand requests', async () => {
            const { onMetric, preloadDone } = trackPreloadDone();
            const fetchBlobUrl = jest.fn((url: string) =>
                url.endsWith('2.webp') ? Promise.reject(new Error('500')) : Promise.resolve(`blob:${url}`),
            );
            const { loader } = createLoader({ fetchBlobUrl, onMetric });
            await loader.load();

            loader.startPreload(0);
            await preloadDone;

            expect(loader.isPreloadDone).toBe(true);
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, { preload: true, sheet: 2 });
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.preloadDone, {
                duration_ms: expect.any(Number),
                sheets: 2,
            });

            loader.startPreload(0);
            expect(fetchBlobUrl).toHaveBeenCalledTimes(3);
        });

        test('should free the slot of a sheet whose download throws before it starts', async () => {
            const { onMetric, preloadDone } = trackPreloadDone();
            let hasThrown = false;
            const createUrl = (asset: string) => {
                if (asset === '1.webp' && !hasThrown) {
                    hasThrown = true;
                    throw new Error('url');
                }
                return `https://dl.box.com/filmstrip_v2/${asset}`;
            };
            const { fetchBlobUrl, loader } = createLoader({ createUrl, onMetric });
            await loader.load();

            loader.startPreload(0);
            await preloadDone;

            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, { preload: true, sheet: 1 });
            expect(fetchBlobUrl.mock.calls.map(([url]) => url)).toEqual([
                'https://dl.box.com/filmstrip_v2/2.webp',
                'https://dl.box.com/filmstrip_v2/3.webp',
            ]);

            loader.requestSheetAt(0, { immediate: true });
            await flush();

            expect(loader.getTile(0)).toBeDefined();
        });
    });

    describe('hover metric', () => {
        test('should report the first hover once, and not playhead or seek requests', async () => {
            const onMetric = jest.fn();
            const { loader } = createLoader({ onMetric });
            await loader.load();

            loader.requestSheetAt(0, { immediate: true });
            expect(onMetric).not.toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.hovered, expect.anything());

            loader.requestSheetAt(10);
            loader.requestSheetAt(100);

            const hovers = onMetric.mock.calls.filter(([event]) => event === FILMSTRIP_V2_METRIC.hovered);
            expect(hovers).toEqual([
                [FILMSTRIP_V2_METRIC.hovered, { duration: MANIFEST.duration, is_preload_done: false, sheets: 3 }],
            ]);
        });
    });

    describe('isConstrainedConnection()', () => {
        test.each`
            connection                      | expected
            ${undefined}                    | ${false}
            ${{ effectiveType: '4g' }}      | ${false}
            ${{ effectiveType: '3g' }}      | ${true}
            ${{ effectiveType: 'slow-2g' }} | ${true}
            ${{ saveData: true }}           | ${true}
        `('should return $expected for $connection', ({ connection, expected }) => {
            expect(isConstrainedConnection(connection)).toBe(expected);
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
