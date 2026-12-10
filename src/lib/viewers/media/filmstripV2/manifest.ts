import { isPositiveFinite } from '../waveform/validateWaveformPayload';
import type { FilmstripV2Manifest } from './types';

export const MANIFEST_ASSET = 'manifest.json';

const MANIFEST_VERSION = 2;
// Absorbs float error so e.g. 0.3 / 0.1 lands on frame 3, not 2
const EPSILON = 1e-6;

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

    if (
        manifest.version !== MANIFEST_VERSION ||
        !counts.every(isPositiveInteger) ||
        !durations.every(isPositiveFinite)
    ) {
        return undefined;
    }

    const gridFrames = (manifest.columns as number) * (manifest.rows as number);
    const result = {
        ...(manifest as FilmstripV2Manifest),
        frames_per_sheet: isPositiveInteger(manifest.frames_per_sheet) ? manifest.frames_per_sheet : gridFrames,
    };

    // More frames than the grid holds would put tiles below the bottom row
    if (result.frames_per_sheet > gridFrames) {
        return undefined;
    }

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
