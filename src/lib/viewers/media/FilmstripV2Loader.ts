export const FILMSTRIP_V2_REP = 'filmstrip_v2';

export const FILMSTRIP_V2_METRIC = {
    manifestLoaded: 'filmstrip_v2_manifest_loaded',
    sheetFailed: 'filmstrip_v2_sheet_failed',
    sheetLoaded: 'filmstrip_v2_sheet_loaded',
    unavailable: 'filmstrip_v2_unavailable',
};

export type FilmstripV2UnavailableReason = 'conversion_error' | 'invalid_manifest' | 'load_failed' | 'missing';

const DEFAULT_DEBOUNCE_MS = 100;
// A decoded 1280x720 sheet takes about 3.5 MB of memory
const DEFAULT_MAX_SHEETS = 6;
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
    maxSheets?: number;
    onMetric?: (event: string, data: Record<string, unknown>) => void;
    /** Called once a sheet can be drawn */
    onSheetReady?: (sheet: number) => void;
};

type Sheet = { image: HTMLImageElement; url: string };

const isPositive = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;

export function validateManifest(raw: unknown): FilmstripV2Manifest | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }

    const manifest = raw as Partial<FilmstripV2Manifest>;
    const fields = [
        manifest.columns,
        manifest.duration,
        manifest.frame_height,
        manifest.interval,
        manifest.rows,
        manifest.sheet_duration,
        manifest.sheets,
    ];

    if (manifest.version !== MANIFEST_VERSION || !fields.every(isPositive)) {
        return undefined;
    }

    return {
        ...(manifest as FilmstripV2Manifest),
        frames_per_sheet: isPositive(manifest.frames_per_sheet)
            ? manifest.frames_per_sheet
            : (manifest.columns as number) * (manifest.rows as number),
    };
}

const clampTime = (manifest: FilmstripV2Manifest, time: number): number =>
    Math.min(Math.max(Number.isFinite(time) ? time : 0, 0), manifest.duration);

/** 1-based sheet holding the frame for a time */
export function getSheetForTime(manifest: FilmstripV2Manifest, time: number): number {
    const sheet = Math.floor(clampTime(manifest, time) / manifest.sheet_duration + EPSILON) + 1;
    return Math.min(Math.max(sheet, 1), manifest.sheets);
}

/** Tile position on its sheet, following the onboarding spec's lookup formula */
export function getTileRect(
    manifest: FilmstripV2Manifest,
    time: number,
    sheetWidth: number,
): { height: number; sheet: number; width: number; x: number; y: number } {
    const { columns, duration, frame_height: height, frames_per_sheet: framesPerSheet, interval } = manifest;
    const sheet = getSheetForTime(manifest, time);
    const sheetStart = (sheet - 1) * manifest.sheet_duration;
    // The last sheet stops where the video does
    const framesOnSheet = Math.min(framesPerSheet, Math.floor((duration - sheetStart) / interval + EPSILON) + 1);
    const index = Math.min(
        Math.floor((clampTime(manifest, time) - sheetStart) / interval + EPSILON),
        framesOnSheet - 1,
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

/**
 * Loads the filmstrip_v2 manifest once, then fetches sprite sheets only as times on them are requested.
 * Keeps the most recently used sheets and releases the rest.
 */
export default class FilmstripV2Loader implements FilmstripSheetSource {
    abortController = new AbortController();

    createUrl: Options['createUrl'];

    debounceMs: number;

    /** Sheet waiting out the debounce */
    debouncedSheet?: number;

    debounceTimeoutId?: number;

    fetchBlobUrl: Options['fetchBlobUrl'];

    fetchJson: Options['fetchJson'];

    isDestroyed = false;

    loadImage: NonNullable<Options['loadImage']>;

    manifest?: FilmstripV2Manifest;

    maxSheets: number;

    onMetric?: Options['onMetric'];

    onSheetReady?: Options['onSheetReady'];

    pendingSheets = new Map<number, Promise<Sheet | undefined>>();

    /** Built once per sheet: each build gets a new cache buster, which would defeat the HTTP cache */
    sheetUrls = new Map<number, string>();

    /** Loaded sheets, least recently used first */
    sheets = new Map<number, Sheet>();

    unavailableReason?: FilmstripV2UnavailableReason;

    constructor({
        createUrl,
        debounceMs = DEFAULT_DEBOUNCE_MS,
        fetchBlobUrl,
        fetchJson,
        loadImage = decodeImage,
        maxSheets = DEFAULT_MAX_SHEETS,
        onMetric,
        onSheetReady,
    }: Options) {
        this.createUrl = createUrl;
        this.debounceMs = debounceMs;
        this.fetchBlobUrl = fetchBlobUrl;
        this.fetchJson = fetchJson;
        this.loadImage = loadImage;
        this.maxSheets = maxSheets;
        this.onMetric = onMetric;
        this.onSheetReady = onSheetReady;
    }

    destroy(): void {
        this.isDestroyed = true;
        this.cancelDebounce();
        this.abortController.abort();
        this.pendingSheets.clear();
        this.sheets.forEach(({ url }) => URL.revokeObjectURL(url));
        this.sheets.clear();
    }

    /**
     * @return the manifest, or undefined if filmstrip_v2 can't be used; unavailableReason says why
     */
    async load(): Promise<FilmstripV2Manifest | undefined> {
        if (this.manifest) {
            return this.manifest;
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
     * @return the tile for a time if its sheet is loaded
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

    /**
     * Starts loading the sheet for a time. By default waits until requests have stayed on the same sheet
     * for debounceMs, so a pointer sweeping the scrubber only fetches the sheets it stops on.
     */
    requestSheetAt(time: number, { immediate = false }: { immediate?: boolean } = {}): void {
        if (!this.manifest || this.isDestroyed) {
            return;
        }

        const sheet = getSheetForTime(this.manifest, time);
        if (this.sheets.has(sheet) || this.pendingSheets.has(sheet)) {
            return;
        }

        if (immediate) {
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

    evictSheets(): void {
        while (this.sheets.size > this.maxSheets) {
            const [sheetNumber, sheet] = this.sheets.entries().next().value as [number, Sheet];
            this.sheets.delete(sheetNumber);
            URL.revokeObjectURL(sheet.url);
        }
    }

    getSheetUrl(sheet: number): string {
        let url = this.sheetUrls.get(sheet);
        if (!url) {
            url = this.createUrl(`${sheet}.webp`);
            this.sheetUrls.set(sheet, url);
        }
        return url;
    }

    loadSheet(sheetNumber: number): Promise<Sheet | undefined> {
        const pending = this.pendingSheets.get(sheetNumber);
        if (pending) {
            return pending;
        }

        const startTime = performance.now();
        const { signal } = this.abortController;

        const promise = this.fetchBlobUrl(this.getSheetUrl(sheetNumber), signal)
            .then(url =>
                this.loadImage(url).then(
                    image => ({ image, url }),
                    error => {
                        URL.revokeObjectURL(url);
                        throw error;
                    },
                ),
            )
            .then(sheet => {
                if (this.isDestroyed) {
                    URL.revokeObjectURL(sheet.url);
                    return undefined;
                }

                this.sheets.set(sheetNumber, sheet);
                this.evictSheets();
                this.onMetric?.(FILMSTRIP_V2_METRIC.sheetLoaded, {
                    duration_ms: Math.round(performance.now() - startTime),
                    sheet: sheetNumber,
                });
                this.onSheetReady?.(sheetNumber);

                return sheet;
            })
            .catch(() => {
                if (!this.isDestroyed) {
                    this.onMetric?.(FILMSTRIP_V2_METRIC.sheetFailed, { sheet: sheetNumber });
                }
                return undefined;
            })
            .finally(() => {
                if (this.pendingSheets.get(sheetNumber) === promise) {
                    this.pendingSheets.delete(sheetNumber);
                }
            });

        this.pendingSheets.set(sheetNumber, promise);
        return promise;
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
