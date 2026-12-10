import { getSheetForTime, getTileRect, isSheetComplete, validateManifest } from '../manifest';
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

describe('lib/viewers/media/filmstripV2/manifest', () => {
    describe('validateManifest()', () => {
        test('should accept a version 2 manifest', () => {
            expect(validateManifest(MANIFEST)).toEqual(MANIFEST);
        });

        test('should derive frames_per_sheet when it is missing', () => {
            const { frames_per_sheet: framesPerSheet, ...manifest } = MANIFEST;
            expect(validateManifest(manifest)?.frames_per_sheet).toBe(64);
        });

        test.each`
            field                 | value
            ${'version'}          | ${1}
            ${'columns'}          | ${0}
            ${'interval'}         | ${-1}
            ${'sheet_duration'}   | ${'64'}
            ${'sheets'}           | ${undefined}
            ${'sheets'}           | ${2.5}
            ${'rows'}             | ${7.5}
            ${'frames_per_sheet'} | ${65}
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

    describe('isSheetComplete()', () => {
        test.each`
            sheet | height | expected
            ${1}  | ${720} | ${true}
            ${1}  | ${630} | ${false}
            ${3}  | ${270} | ${true}
            ${3}  | ${180} | ${false}
        `('should return $expected for sheet $sheet at $height px tall', ({ sheet, height, expected }) => {
            // The last sheet holds 23 frames, so it only needs three rows
            expect(isSheetComplete(MANIFEST, sheet, SHEET_WIDTH, height)).toBe(expected);
        });

        test('should reject a sheet narrower than one pixel per column', () => {
            expect(isSheetComplete(MANIFEST, 1, 7, 720)).toBe(false);
        });
    });
});
