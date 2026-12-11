import { setImmediate as flushImmediate } from 'timers';
import FilmstripV2Loader, { Options } from '../FilmstripV2Loader';
import { FILMSTRIP_V2_METRIC } from '../constants';
import type { FilmstripV2Manifest } from '../types';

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

describe('lib/viewers/media/filmstripV2/FilmstripV2Loader', () => {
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
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.unavailable, {
                attempts: 1,
                reason: 'invalid_manifest',
            });
        });

        test.each`
            name                   | fetchJson
            ${'a rejected fetch'}  | ${() => Promise.reject(new Error('404'))}
            ${'an empty response'} | ${() => Promise.resolve(undefined)}
        `('should report $name as a failed load', async ({ fetchJson }) => {
            const { loader } = createLoader({ fetchJson, manifestRetryDelaysMs: [0, 0] });

            await expect(loader.load()).resolves.toBeUndefined();
            expect(loader.unavailableReason).toBe('load_failed');
        });

        describe('retries', () => {
            const httpError = (status: number) => Object.assign(new Error(`${status}`), { response: { status } });

            // Node's setImmediate, which the fake timers leave alone
            const settle = () =>
                new Promise(resolve => {
                    flushImmediate(resolve);
                });
            // Lets each attempt settle, then runs out the delay before the next one
            const runRetries = (delaysMs: number[]) =>
                delaysMs.reduce(
                    (previous, delayMs) =>
                        previous.then(() => {
                            jest.advanceTimersByTime(delayMs);
                            return settle();
                        }),
                    settle(),
                );

            beforeEach(() => {
                jest.useFakeTimers();
            });

            test.each`
                failures | attempts
                ${1}     | ${2}
                ${2}     | ${3}
            `(
                'should load the manifest on attempt $attempts after 1 and then 3 seconds',
                async ({ attempts, failures }) => {
                    const onMetric = jest.fn();
                    const fetchJson = jest.fn((): Promise<unknown> => Promise.resolve(MANIFEST));
                    for (let i = 0; i < failures; i += 1) {
                        fetchJson.mockReturnValueOnce(Promise.resolve(undefined));
                    }
                    const { loader } = createLoader({ fetchJson, onMetric });

                    const promise = loader.load();
                    await settle();
                    expect(fetchJson).toHaveBeenCalledTimes(1);
                    jest.advanceTimersByTime(999);
                    await settle();
                    expect(fetchJson).toHaveBeenCalledTimes(1);
                    await runRetries([1, 3000].slice(0, failures));

                    await expect(promise).resolves.toEqual(MANIFEST);
                    expect(fetchJson).toHaveBeenCalledTimes(attempts);
                    expect(onMetric).toHaveBeenCalledWith(
                        FILMSTRIP_V2_METRIC.manifestLoaded,
                        expect.objectContaining({ attempts }),
                    );
                },
            );

            test.each`
                name                     | error
                ${'no response'}         | ${undefined}
                ${'a 500'}               | ${httpError(500)}
                ${'a 503'}               | ${httpError(503)}
                ${'a 429'}               | ${httpError(429)}
                ${'an error, no status'} | ${new Error('network')}
            `('should give up after 3 attempts with $name', async ({ error }) => {
                const onMetric = jest.fn();
                const fetchJson = jest.fn(() => (error ? Promise.reject(error) : Promise.resolve(undefined)));
                const { loader } = createLoader({ fetchJson, onMetric });

                const promise = loader.load();
                await runRetries([1000, 3000]);

                await expect(promise).resolves.toBeUndefined();
                expect(fetchJson).toHaveBeenCalledTimes(3);
                expect(loader.unavailableReason).toBe('load_failed');
                expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.unavailable, {
                    attempts: 3,
                    reason: 'load_failed',
                });
            });

            test.each([403, 404])('should not retry a %i', async status => {
                const onMetric = jest.fn();
                const fetchJson = jest.fn(() => Promise.reject(httpError(status)));
                const { loader } = createLoader({ fetchJson, onMetric });

                await expect(loader.load()).resolves.toBeUndefined();

                expect(fetchJson).toHaveBeenCalledTimes(1);
                expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.unavailable, {
                    attempts: 1,
                    reason: 'load_failed',
                });
            });

            test('should not retry an invalid manifest', async () => {
                const fetchJson = jest.fn(() => Promise.resolve({ version: 2 }));
                const { loader } = createLoader({ fetchJson });

                await expect(loader.load()).resolves.toBeUndefined();

                expect(fetchJson).toHaveBeenCalledTimes(1);
                expect(loader.unavailableReason).toBe('invalid_manifest');
            });

            test('should stop retrying without reporting when destroyed during a retry delay', async () => {
                const onMetric = jest.fn();
                const fetchJson = jest.fn(() => Promise.resolve(undefined));
                const { loader } = createLoader({ fetchJson, onMetric });

                const promise = loader.load();
                await settle();
                loader.destroy();

                await expect(promise).resolves.toBeUndefined();
                await runRetries([1000, 3000]);
                expect(fetchJson).toHaveBeenCalledTimes(1);
                expect(onMetric).not.toHaveBeenCalled();
                expect(jest.getTimerCount()).toBe(0);
            });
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

        test('should not return the manifest again after destroy', async () => {
            const { loader } = createLoader();
            await loader.load();

            loader.destroy();

            await expect(loader.load()).resolves.toBeUndefined();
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

        test('should decode a sheet again when another sheet evicts it before its load settles', async () => {
            const loadImage = jest.fn(() => Promise.resolve(createImage()));
            const onSheetReady = jest.fn();
            const { loader } = createLoader({ loadImage, maxDecodedBytes: SHEET_BYTES, onSheetReady });
            onSheetReady.mockImplementation(sheet => {
                if (sheet === 2) {
                    loader.requestSheetAt(0, { immediate: true });
                }
            });
            await loader.load();

            loader.loadSheet(1);
            loader.loadSheet(2);
            await flush();

            expect(loadImage).toHaveBeenCalledTimes(3);
            expect(loader.getTile(0)).toBeDefined();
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
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, {
                preload: false,
                gave_up: false,
                sheet: 1,
            });

            loader.requestSheetAt(0, { immediate: true });
            await flush();
            expect(loader.getTile(0)).toBeDefined();
            expect(loader.isSheetUnavailableAt(0)).toBe(false);
            expect(fetchBlobUrl.mock.calls[0][0]).toBe(fetchBlobUrl.mock.calls[1][0]);
        });

        describe('after 3 failures', () => {
            const failSheet1 = jest.fn((url: string) =>
                url.endsWith('/1.webp') ? Promise.reject(new Error('500')) : Promise.resolve(`blob:${url}`),
            );

            const failThreeTimes = async (loader: FilmstripV2Loader) => {
                await loader.load();
                for (let i = 0; i < 3; i += 1) {
                    loader.requestSheetAt(0, { immediate: true });
                    await flush(); // eslint-disable-line no-await-in-loop
                }
            };

            beforeEach(() => {
                failSheet1.mockClear();
            });

            test('should report giving up on the sheet once and mark it unavailable', async () => {
                const onMetric = jest.fn();
                const onSheetUnavailable = jest.fn();
                const { loader } = createLoader({ fetchBlobUrl: failSheet1, onMetric, onSheetUnavailable });

                await failThreeTimes(loader);

                const failures = onMetric.mock.calls.filter(([event]) => event === FILMSTRIP_V2_METRIC.sheetFailed);
                expect(failures.map(([, data]) => data.gave_up)).toEqual([false, false, true]);
                expect(onSheetUnavailable).toHaveBeenCalledTimes(1);
                expect(onSheetUnavailable).toHaveBeenCalledWith(1);
                expect(loader.isSheetUnavailableAt(0)).toBe(true);
                expect(loader.isSheetUnavailableAt(70)).toBe(false);
            });

            test('should not download the sheet again for a seek or a hover', async () => {
                const { loader } = createLoader({ debounceMs: 0, fetchBlobUrl: failSheet1 });
                await failThreeTimes(loader);

                loader.requestSheetAt(10, { immediate: true });
                loader.requestSheetAt(20);
                await wait(10);

                expect(failSheet1).toHaveBeenCalledTimes(3);
                expect(loader.getTile(10)).toBeUndefined();
            });

            test('should skip the sheet in the preload', async () => {
                const onMetric = jest.fn();
                const { loader } = createLoader({ fetchBlobUrl: failSheet1, onMetric });
                await failThreeTimes(loader);

                loader.startPreload(0);
                await flush();

                expect(failSheet1.mock.calls.slice(3).map(([url]) => url)).toEqual([
                    'https://dl.box.com/filmstrip_v2/2.webp',
                    'https://dl.box.com/filmstrip_v2/3.webp',
                ]);
                expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.preloadDone, expect.any(Object));
            });

            test('should count decode failures with download failures', async () => {
                const onSheetUnavailable = jest.fn();
                const fetchBlobUrl = jest
                    .fn()
                    .mockRejectedValueOnce(new Error('500'))
                    .mockResolvedValue('blob:https://dl.box.com/filmstrip_v2/1.webp');
                const { loader } = createLoader({
                    fetchBlobUrl,
                    loadImage: jest.fn(() => Promise.reject(new Error('decode'))),
                    onSheetUnavailable,
                });

                await failThreeTimes(loader);
                loader.requestSheetAt(0, { immediate: true });
                await flush();

                expect(fetchBlobUrl).toHaveBeenCalledTimes(3);
                expect(onSheetUnavailable).toHaveBeenCalledWith(1);
            });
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
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, {
                reason: 'decode',
                gave_up: false,
                sheet: 1,
            });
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

            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, {
                reason: 'size',
                gave_up: false,
                sheet: 1,
            });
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
            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, {
                preload: true,
                gave_up: false,
                sheet: 2,
            });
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

            expect(onMetric).toHaveBeenCalledWith(FILMSTRIP_V2_METRIC.sheetFailed, {
                preload: true,
                gave_up: false,
                sheet: 1,
            });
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

        test('should not start a sheet download after destroy', async () => {
            const createUrl = jest.fn((asset: string) => `https://dl.box.com/filmstrip_v2/${asset}`);
            const { fetchBlobUrl, loader } = createLoader({ createUrl });
            await loader.load();

            loader.destroy();

            await expect(loader.loadSheet(1)).resolves.toBeUndefined();
            expect(createUrl).toHaveBeenCalledTimes(1);
            expect(fetchBlobUrl).not.toHaveBeenCalled();
        });
    });
});
