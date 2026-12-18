export type FilmstripV2UnavailableReason = 'conversion_error' | 'invalid_manifest' | 'load_failed' | 'missing';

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
    /** Whether the time will have no tile, so there's nothing to wait for */
    isSheetUnavailableAt: (time: number) => boolean;
    /** Loaded manifest, absent while filmstrip_v2 is still converting or fetching its manifest */
    manifest?: FilmstripV2Manifest;
    requestSheetAt: (time: number, options?: { immediate?: boolean }) => void;
};
