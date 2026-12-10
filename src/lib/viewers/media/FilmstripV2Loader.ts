export const FILMSTRIP_V2_REP = 'filmstrip_v2';

export const FILMSTRIP_V2_METRIC = {
    hovered: 'filmstrip_v2_hovered',
    manifestLoaded: 'filmstrip_v2_manifest_loaded',
    preloadDone: 'filmstrip_v2_preload_done',
    sheetFailed: 'filmstrip_v2_sheet_failed',
    sheetLoaded: 'filmstrip_v2_sheet_loaded',
    unavailable: 'filmstrip_v2_unavailable',
};

export type FilmstripV2UnavailableReason = 'conversion_error' | 'invalid_manifest' | 'load_failed' | 'missing';

const BYTES_PER_PIXEL = 4;
const DEFAULT_DEBOUNCE_MS = 100;
// About six decoded 1280x720 sheets, at about 3.5 MB each
const DEFAULT_MAX_DECODED_BYTES = 24 * 1024 * 1024;
const DEFAULT_PRELOAD_CONCURRENCY = 1;
// About 2 hours of video at 64 s per sheet
const DEFAULT_PRELOAD_MAX_SHEETS = 120;
// Absorbs float error so e.g. 0.3 / 0.1 lands on frame 3, not 2
const EPSILON = 1e-6;
const MANIFEST_ASSET = 'manifest.json';
const MANIFEST_VERSION = 2;

export type FilmstripV2Manifest = {
    columns: number;
    duration: number;
    frame_height: number;
    frames_per_sheet: number;
    interval: number;
    rows: number;
    sheet_duration: number;
    sheets: number;
    version: number;
};

export type FilmstripV2Tile = {
    height: number;
    /** Decoded sprite sheet */
    image: HTMLImageElement;
    /** Blob URL of the sheet */
    url: string;
    width: number;
    x: number;
    y: number;
};

/** What the hover card and the seek overlay read tiles from */
export type FilmstripSheetSource = {
    getTile: (time: number) => FilmstripV2Tile | undefined;
    requestSheetAt: (time: number, options?: { immediate?: boolean }) => void;
};

export type Options = {
    /** Builds the content URL for one asset of the rep */
    createUrl: (asset: string) => string;
    debounceMs?: number;
    fetchBlobUrl: (url: string, signal: AbortSignal) => Promise<string>;
    fetchJson: (url: string, signal: AbortSignal) => Promise<unknown>;
    loadImage?: (url: string) => Promise<HTMLImageElement>;
    /** Memory budget for decoded sheets. Downloaded sheets stay compressed outside it. */
    maxDecodedBytes?: number;
    onMetric?: (event: string, data: Record<string, unknown>) => void;
    /** Called once a sheet can be drawn */
    onSheetReady?: (sheet: number) => void;
    /** Sheets downloaded at once while preloading, until setPreloadConcurrency() changes it */
    preloadConcurrency?: number;
    /** Filmstrips of up to this many sheets download every sheet; 0 turns preloading off */
    preloadMaxSheets?: number;
    /** Settles once the rep is converted. A rejection means the conversion failed. */
    repReady?: Promise<unknown>;
};

type Sheet = { bytes: number; image: HTMLImageElement; url: string };

type NetworkInformation = { effectiveType?: string; saveData?: boolean };

const SLOW_CONNECTION_TYPES = ['slow-2g', '2g', '3g'];

/** Whether the browser reports Data Saver or a slow connection, where preloading would compete with the video */
export function isConstrainedConnection(
    connection: NetworkInformation | undefined = (navigator as Navigator & { connection?: NetworkInformation })
        .connection,
): boolean {
    return !!connection && (!!connection.saveData || SLOW_CONNECTION_TYPES.includes(connection.effectiveType ?? ''));
}

const isPositive = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;

const isPositiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** Frames on a 1-based sheet. The last sheet stops where the video does. */
function getFramesOnSheet(manifest: FilmstripV2Manifest, sheet: number): number {
    const sheetStart = (sheet - 1) * manifest.sheet_duration;
    return Math.min(
        manifest.frames_per_sheet,
        Math.floor((manifest.duration - sheetStart) / manifest.interval + EPSILON) + 1,
    );
}

export function validateManifest(raw: unknown): FilmstripV2Manifest | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }

    const manifest = raw as Partial<FilmstripV2Manifest>;
    const counts = [manifest.columns, manifest.frame_height, manifest.rows, manifest.sheets];
    const durations = [manifest.duration, manifest.interval, manifest.sheet_duration];

    if (manifest.version !== MANIFEST_VERSION || !counts.every(isPositiveInteger) || !durations.every(isPositive)) {
        return undefined;
    }

    const result = {
        ...(manifest as FilmstripV2Manifest),
        frames_per_sheet: isPositiveInteger(manifest.frames_per_sheet)
            ? manifest.frames_per_sheet
            : (manifest.columns as number) * (manifest.rows as number),
    };

    // A last sheet with no frames on it would give the end of the video a tile off the sheet
    return getFramesOnSheet(result, result.sheets) > 0 ? result : undefined;
}

const clampTime = (manifest: FilmstripV2Manifest, time: number): number =>
    Math.min(Math.max(Number.isFinite(time) ? time : 0, 0), manifest.duration);

/** 1-based sheet holding the frame for a time */
export function getSheetForTime(manifest: FilmstripV2Manifest, time: number): number {
    const sheet = Math.floor(clampTime(manifest, time) / manifest.sheet_duration + EPSILON) + 1;
    return Math.min(Math.max(sheet, 1), manifest.sheets);
}

/** Whether a sheet image is big enough to hold every tile the manifest places on it */
export function isSheetComplete(manifest: FilmstripV2Manifest, sheet: number, width: number, height: number): boolean {
    const rows = Math.ceil(getFramesOnSheet(manifest, sheet) / manifest.columns);
    return width >= manifest.columns && height >= rows * manifest.frame_height;
}

/** Tile position on its sheet, following the onboarding spec's lookup formula */
export function getTileRect(
    manifest: FilmstripV2Manifest,
    time: number,
    sheetWidth: number,
): { height: number; sheet: number; width: number; x: number; y: number } {
    const { columns, frame_height: height, interval } = manifest;
    const sheet = getSheetForTime(manifest, time);
    const sheetStart = (sheet - 1) * manifest.sheet_duration;
    // A time just short of a sheet boundary rounds to the next sheet, which would make its index -1
    const index = Math.min(
        Math.max(0, Math.floor((clampTime(manifest, time) - sheetStart) / interval + EPSILON)),
        getFramesOnSheet(manifest, sheet) - 1,
    );
    const width = Math.floor(sheetWidth / columns);

    return {
        height,
        sheet,
        width,
        x: (index % columns) * width,
        y: Math.floor(index / columns) * height,
    };
}

function decodeImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Filmstrip sheet failed to decode'));
        image.src = url;
    });
}

function whenAborted(signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        if (signal.aborted) {
            resolve();
            return;
        }
        signal.addEventListener('abort', () => resolve(), { once: true });
    });
}

/**
 * Loads the filmstrip_v2 manifest once, then downloads sprite sheets as times on them are requested, or all of
 * them through the preload for a filmstrip of up to preloadMaxSheets. Downloaded sheets stay compressed until
 * shown; only the most recently shown sheets stay decoded.
 */
export default class FilmstripV2Loader implements FilmstripSheetSource {
    abortController = new AbortController();

    /** Sheets the preload is downloading, each counted once against preloadConcurrency */
    activePreloads = new Set<number>();

    /** Downloaded sheets, kept compressed until destroy */
    blobUrls = new Map<number, string>();

    createUrl: Options['createUrl'];

    debounceMs: number;

    /** Sheet waiting out the debounce */
    debouncedSheet?: number;

    debounceTimeoutId?: number;

    decodedBytes = 0;

    fetchBlobUrl: Options['fetchBlobUrl'];

    fetchJson: Options['fetchJson'];

    hasHovered = false;

    isDestroyed = false;

    isPreloadDone = false;

    isPreloading = false;

    loadImage: NonNullable<Options['loadImage']>;

    loadPromise?: Promise<FilmstripV2Manifest | undefined>;

    manifest?: FilmstripV2Manifest;

    maxDecodedBytes: number;

    onMetric?: Options['onMetric'];

    onSheetReady?: Options['onSheetReady'];

    pendingBlobs = new Map<number, Promise<string | undefined>>();

    pendingSheets = new Map<number, Promise<Sheet | undefined>>();

    preloadConcurrency = DEFAULT_PRELOAD_CONCURRENCY;

    preloadMaxSheets: number;

    /** The sheet the preload queue is sorted around */
    preloadFocusSheet?: number;

    preloadQueue: number[] = [];

    preloadStartTime?: number;

    repReady?: Promise<unknown>;

    /** Built once per sheet: each build gets a new cache buster, which would defeat the HTTP cache */
    sheetUrls = new Map<number, string>();

    /** Decoded sheets, least recently used first */
    sheets = new Map<number, Sheet>();

    unavailableReason?: FilmstripV2UnavailableReason;

    constructor({
        createUrl,
        debounceMs = DEFAULT_DEBOUNCE_MS,
        fetchBlobUrl,
        fetchJson,
        loadImage = decodeImage,
        maxDecodedBytes = DEFAULT_MAX_DECODED_BYTES,
        onMetric,
        onSheetReady,
        preloadConcurrency = DEFAULT_PRELOAD_CONCURRENCY,
        preloadMaxSheets = DEFAULT_PRELOAD_MAX_SHEETS,
        repReady,
    }: Options) {
        this.createUrl = createUrl;
        this.debounceMs = debounceMs;
        this.fetchBlobUrl = fetchBlobUrl;
        this.fetchJson = fetchJson;
        this.loadImage = loadImage;
        this.maxDecodedBytes = maxDecodedBytes;
        this.onMetric = onMetric;
        this.onSheetReady = onSheetReady;
        this.setPreloadConcurrency(preloadConcurrency);
        this.preloadMaxSheets = preloadMaxSheets;
        this.repReady = repReady;
    }

    destroy(): void {
        this.isDestroyed = true;
        this.isPreloading = false;
        this.preloadQueue = [];
        this.cancelDebounce();
        this.abortController.abort();
        this.pendingBlobs.clear();
        this.pendingSheets.clear();
        this.blobUrls.forEach(url => URL.revokeObjectURL(url));
        this.blobUrls.clear();
        this.sheets.clear();
        this.decodedBytes = 0;
    }

    /**
     * Waits for the rep to convert, then fetches the manifest. Every call shares one load.
     *
     * @return the manifest, or undefined if filmstrip_v2 can't be used; unavailableReason says why
     */
    load(): Promise<FilmstripV2Manifest | undefined> {
        this.loadPromise = this.loadPromise ?? this.loadManifest();
        return this.loadPromise;
    }

    async loadManifest(): Promise<FilmstripV2Manifest | undefined> {
        try {
            // The rep status poller can stop without settling repReady, so destroy() has to end the wait
            await Promise.race([this.repReady, whenAborted(this.abortController.signal)]);
        } catch {
            return this.isDestroyed ? undefined : this.setUnavailable('conversion_error');
        }

        if (this.isDestroyed) {
            return undefined;
        }

        const startTime = performance.now();
        let raw: unknown;

        try {
            raw = await this.fetchJson(this.createUrl(MANIFEST_ASSET), this.abortController.signal);
        } catch {
            raw = undefined;
        }

        if (this.isDestroyed) {
            return undefined;
        }

        // The API client resolves a request that got no response, e.g. a network failure, with nothing
        if (raw === undefined) {
            return this.setUnavailable('load_failed');
        }

        const manifest = validateManifest(raw);
        if (!manifest) {
            return this.setUnavailable('invalid_manifest');
        }

        this.manifest = manifest;
        this.onMetric?.(FILMSTRIP_V2_METRIC.manifestLoaded, {
            duration: manifest.duration,
            duration_ms: Math.round(performance.now() - startTime),
            sheets: manifest.sheets,
        });

        return manifest;
    }

    /**
     * @return the tile for a time if its sheet is decoded
     */
    getTile(time: number): FilmstripV2Tile | undefined {
        if (!this.manifest) {
            return undefined;
        }

        const sheetNumber = getSheetForTime(this.manifest, time);
        const sheet = this.sheets.get(sheetNumber);
        if (!sheet) {
            return undefined;
        }

        this.touchSheet(sheetNumber, sheet);

        const { naturalHeight, naturalWidth } = sheet.image;
        const { height, width, x, y } = getTileRect(this.manifest, time, naturalWidth);
        if (!width || y + height > naturalHeight) {
            return undefined;
        }

        return { height, image: sheet.image, url: sheet.url, width, x, y };
    }

    /** Whether the sheet for a time is downloaded */
    hasSheetAt(time: number): boolean {
        return !!this.manifest && this.blobUrls.has(getSheetForTime(this.manifest, time));
    }

    /** Whether the filmstrip is short enough to download every sheet */
    canPreload(): boolean {
        return !!this.manifest && this.manifest.sheets <= this.preloadMaxSheets;
    }

    /**
     * Downloads every sheet not downloaded yet, nearest to the time first, preloadConcurrency at a time.
     * Resumes from the new time after pausePreload().
     */
    startPreload(time: number): void {
        if (!this.manifest || !this.canPreload() || this.isDestroyed || this.isPreloadDone || this.isPreloading) {
            return;
        }

        this.preloadQueue = Array.from({ length: this.manifest.sheets }, (_, index) => index + 1).filter(
            sheet => !this.blobUrls.has(sheet) && !this.activePreloads.has(sheet),
        );
        this.preloadFocusSheet = undefined;
        this.sortPreloadAround(getSheetForTime(this.manifest, time));
        this.preloadStartTime = this.preloadStartTime ?? performance.now();
        this.isPreloading = true;
        this.pumpPreload();
    }

    /** Downloads already running finish when the concurrency drops */
    setPreloadConcurrency(concurrency: number): void {
        this.preloadConcurrency = Math.max(1, Math.floor(concurrency) || 1);
        if (this.isPreloading) {
            this.pumpPreload();
        }
    }

    /** Stops starting preload downloads. Downloads already running finish. */
    pausePreload(): void {
        this.isPreloading = false;
    }

    /**
     * Starts loading the sheet for a time. A sheet that isn't downloaded yet waits until requests have stayed on
     * it for debounceMs, so a pointer sweeping the scrubber only downloads the sheets it stops on.
     * Requests that aren't immediate come from hovering, so they also move the preload to the hovered area.
     */
    requestSheetAt(time: number, { immediate = false }: { immediate?: boolean } = {}): void {
        if (!this.manifest || this.isDestroyed) {
            return;
        }

        const sheet = getSheetForTime(this.manifest, time);
        if (!immediate) {
            this.reportHover();
            // The hover metric's handler can destroy the loader
            if (this.isDestroyed) {
                return;
            }
            this.sortPreloadAround(sheet);
            // The hover moved off the sheet it was waiting on
            if (this.debouncedSheet !== undefined && this.debouncedSheet !== sheet) {
                this.cancelDebounce();
            }
        }

        if (this.sheets.has(sheet) || this.pendingSheets.has(sheet)) {
            return;
        }

        // Decoding a downloaded sheet costs no network, so it doesn't wait
        if (immediate || this.blobUrls.has(sheet) || this.pendingBlobs.has(sheet)) {
            if (this.debouncedSheet === sheet) {
                this.cancelDebounce();
            }
            this.loadSheet(sheet);
            return;
        }

        if (this.debouncedSheet === sheet) {
            return;
        }

        this.cancelDebounce();
        this.debouncedSheet = sheet;
        this.debounceTimeoutId = window.setTimeout(() => {
            this.debouncedSheet = undefined;
            this.debounceTimeoutId = undefined;
            this.loadSheet(sheet);
        }, this.debounceMs);
    }

    cancelDebounce(): void {
        window.clearTimeout(this.debounceTimeoutId);
        this.debounceTimeoutId = undefined;
        this.debouncedSheet = undefined;
    }

    decodeSheet(sheetNumber: number, url: string): Promise<Sheet | undefined> {
        return this.loadImage(url).then(
            image => {
                if (this.isDestroyed) {
                    return undefined;
                }

                const { naturalHeight, naturalWidth } = image;
                if (this.manifest && !isSheetComplete(this.manifest, sheetNumber, naturalWidth, naturalHeight)) {
                    return this.discardSheet(sheetNumber, url, 'size');
                }

                const sheet = { bytes: naturalWidth * naturalHeight * BYTES_PER_PIXEL, image, url };
                this.sheets.set(sheetNumber, sheet);
                this.decodedBytes += sheet.bytes;
                this.evictSheets();
                this.onSheetReady?.(sheetNumber);

                return sheet;
            },
            () => this.discardSheet(sheetNumber, url, 'decode'),
        );
    }

    // Drops the download of a sheet that can't be shown, so a later request fetches it again
    discardSheet(sheetNumber: number, url: string, reason: 'decode' | 'size'): undefined {
        if (this.blobUrls.get(sheetNumber) === url) {
            this.blobUrls.delete(sheetNumber);
            URL.revokeObjectURL(url);
        }
        if (!this.isDestroyed) {
            this.onMetric?.(FILMSTRIP_V2_METRIC.sheetFailed, { reason, sheet: sheetNumber });
        }
        return undefined;
    }

    // Releases decoded sheets past the budget, keeping their downloads. Always keeps the newest one.
    evictSheets(): void {
        while (this.decodedBytes > this.maxDecodedBytes && this.sheets.size > 1) {
            const [sheetNumber, sheet] = this.sheets.entries().next().value as [number, Sheet];
            this.sheets.delete(sheetNumber);
            this.decodedBytes -= sheet.bytes;
        }
    }

    /**
     * @return the blob URL of a downloaded sheet, or undefined if the download failed
     */
    fetchSheet(sheetNumber: number, { isPreload = false }: { isPreload?: boolean } = {}): Promise<string | undefined> {
        const blobUrl = this.blobUrls.get(sheetNumber);
        if (blobUrl) {
            return Promise.resolve(blobUrl);
        }

        const pending = this.pendingBlobs.get(sheetNumber);
        if (pending) {
            return pending;
        }

        const startTime = performance.now();
        // Started inside the promise so a URL or fetch that throws fails like a rejected download
        const promise = new Promise<string>(resolve => {
            resolve(this.fetchBlobUrl(this.getSheetUrl(sheetNumber), this.abortController.signal));
        })
            .then(url => {
                if (this.isDestroyed) {
                    URL.revokeObjectURL(url);
                    return undefined;
                }

                this.blobUrls.set(sheetNumber, url);
                this.onMetric?.(FILMSTRIP_V2_METRIC.sheetLoaded, {
                    duration_ms: Math.round(performance.now() - startTime),
                    preload: isPreload,
                    sheet: sheetNumber,
                });

                return url;
            })
            .catch(() => {
                if (!this.isDestroyed) {
                    this.onMetric?.(FILMSTRIP_V2_METRIC.sheetFailed, { preload: isPreload, sheet: sheetNumber });
                }
                return undefined;
            })
            .finally(() => {
                if (this.pendingBlobs.get(sheetNumber) === promise) {
                    this.pendingBlobs.delete(sheetNumber);
                }
            });

        this.pendingBlobs.set(sheetNumber, promise);
        return promise;
    }

    getSheetUrl(sheet: number): string {
        let url = this.sheetUrls.get(sheet);
        if (!url) {
            url = this.createUrl(`${sheet}.webp`);
            this.sheetUrls.set(sheet, url);
        }
        return url;
    }

    /** Downloads the sheet if needed, then decodes it */
    loadSheet(sheetNumber: number): Promise<Sheet | undefined> {
        const decoded = this.sheets.get(sheetNumber);
        if (decoded) {
            this.touchSheet(sheetNumber, decoded);
            return Promise.resolve(decoded);
        }

        const pending = this.pendingSheets.get(sheetNumber);
        if (pending) {
            return pending;
        }

        const promise = this.fetchSheet(sheetNumber)
            .then(url => (url && !this.isDestroyed ? this.decodeSheet(sheetNumber, url) : undefined))
            .finally(() => {
                if (this.pendingSheets.get(sheetNumber) === promise) {
                    this.pendingSheets.delete(sheetNumber);
                }
            });

        this.pendingSheets.set(sheetNumber, promise);
        return promise;
    }

    pumpPreload(): void {
        while (
            this.isPreloading &&
            !this.isDestroyed &&
            this.activePreloads.size < this.preloadConcurrency &&
            this.preloadQueue.length
        ) {
            const sheet = this.preloadQueue.shift() as number;
            if (!this.blobUrls.has(sheet) && !this.activePreloads.has(sheet)) {
                this.activePreloads.add(sheet);
                this.fetchSheet(sheet, { isPreload: true }).then(() => {
                    this.activePreloads.delete(sheet);
                    this.pumpPreload();
                });
            }
        }

        if (this.isDestroyed || this.isPreloadDone || this.preloadQueue.length || this.activePreloads.size) {
            return;
        }

        // A sheet that failed is left for on-demand requests to retry
        this.isPreloadDone = true;
        this.isPreloading = false;
        this.onMetric?.(FILMSTRIP_V2_METRIC.preloadDone, {
            duration_ms: Math.round(performance.now() - (this.preloadStartTime ?? performance.now())),
            sheets: this.blobUrls.size,
        });
    }

    reportHover(): void {
        if (this.hasHovered || !this.manifest) {
            return;
        }

        this.hasHovered = true;
        this.onMetric?.(FILMSTRIP_V2_METRIC.hovered, {
            duration: this.manifest.duration,
            is_preload_done: this.isPreloadDone,
            sheets: this.manifest.sheets,
        });
    }

    sortPreloadAround(sheet: number): void {
        if (sheet === this.preloadFocusSheet) {
            return;
        }

        this.preloadFocusSheet = sheet;
        this.preloadQueue.sort((a, b) => Math.abs(a - sheet) - Math.abs(b - sheet) || a - b);
    }

    setUnavailable(reason: FilmstripV2UnavailableReason): undefined {
        this.unavailableReason = reason;
        this.onMetric?.(FILMSTRIP_V2_METRIC.unavailable, { reason });
        return undefined;
    }

    // Moves a sheet to the most recently used end
    touchSheet(sheetNumber: number, sheet: Sheet): void {
        this.sheets.delete(sheetNumber);
        this.sheets.set(sheetNumber, sheet);
    }
}
