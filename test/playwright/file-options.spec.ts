import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { mockDocument } from './helpers/document';

const mediaRoot = 'https://preview.test/file-options';
// Use the same map on every open so selecting a different file's options fails the test.
const fileOptions = {
    '123': { startAt: { value: 2, unit: 'pages' } },
    '456': { startAt: { value: 15, unit: 'seconds' } },
    '789': { startAt: { value: 3, unit: 'seconds' } },
};

// Synthetic fixtures: six seconds of silence and twenty seconds of blue frames.
// ffmpeg -f lavfi -i anullsrc=r=16000:cl=mono -t 6 -c:a libmp3lame -b:a 16k file-options.mp3
// ffmpeg -f lavfi -i color=c=blue:s=160x90:r=2:d=20 -c:v libvpx-vp9 -g 10 -movflags +dash+global_sidx file-options.mp4
// If regenerating the MP4, match the MPD byte ranges to the initialization boxes and sidx.
const fixture = (extension: string) => path.join(__dirname, `../fixtures/file-options.${extension}`);

async function mockMedia(page: Page, viewer: 'DASH' | 'MP4' | 'MP3') {
    const extension = viewer === 'MP3' ? 'mp3' : 'mp4';
    const body = await readFile(fixture(extension));
    const contentType = extension === 'mp3' ? 'audio/mpeg' : 'video/mp4';
    const download = `${mediaRoot}/download`;
    const representations = extension === 'mp3' ? [] : ['dash', 'mp4'];
    const entries = representations.map(representation => ({
        representation,
        properties: {},
        info: { url: `${mediaRoot}/${representation}/info` },
        status: { state: 'success' },
        content: { url_template: `${mediaRoot}/${representation}/content/{+asset_path}` },
    }));

    // Offer both video representations but serve only the expected viewer's requests.
    if (viewer === 'DASH') {
        const dash = `${mediaRoot}/dash/content`;
        await page.route(`${dash}/manifest.mpd*`, route =>
            route.fulfill({ path: fixture('mpd'), contentType: 'application/dash+xml' }),
        );
        // Shaka requests the initialization, index and media segments from the same fragmented MP4.
        await page.route(`${dash}/file-options.mp4*`, route => {
            const range = /^bytes=(\d+)-(\d+)$/.exec(route.request().headers().range);
            if (!range) {
                return route.fallback();
            }
            const start = Number(range[1]);
            const end = Number(range[2]);
            return route.fulfill({
                status: 206,
                headers: { 'Content-Range': `bytes ${start}-${end}/${body.length}` },
                contentType,
                body: body.subarray(start, end + 1),
            });
        });
    } else {
        const url = viewer === 'MP3' ? download : `${mediaRoot}/mp4/content/`;
        await page.route(`${url}*`, route => route.fulfill({ body, contentType }));
    }

    return {
        type: 'file',
        id: extension === 'mp3' ? '789' : '456',
        name: `file-options.${extension}`,
        extension,
        size: body.length,
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '987', sha1: 'abc123' },
        permissions: { can_download: true, can_preview: true },
        shared_link: null,
        watermark_info: { is_watermarked: false },
        authenticated_download_url: download,
        is_download_available: true,
        representations: { entries },
    };
}

test.describe('File options', () => {
    test('opens a document on the specified page', async ({ page, preview }) => {
        const file = await mockDocument(page);
        await preview.show(file, { fileOptions });

        const secondPage = page.locator('.page[data-page-number="2"]');
        await expect(secondPage.locator('.canvasWrapper canvas')).toBeVisible();
        await expect(secondPage.locator('.canvasWrapper canvas')).toBeInViewport();
        await expect(secondPage).not.toHaveClass(/\bloadingIcon\b/);
        await expect(secondPage.getByText('Page 2', { exact: true })).toBeInViewport();
        await expect(page.getByTestId('bp-PageControlsForm-button')).toHaveText('2 / 4');
    });

    for (const [viewer, element, seconds, timestamp] of [
        ['DASH', 'video', 15, '0:15'],
        ['MP4', 'video', 15, '0:15'],
        ['MP3', 'audio', 3, '0:03'],
    ] as const) {
        test(`opens ${viewer} at the specified timestamp`, async ({ page, preview }) => {
            const file = await mockMedia(page, viewer);
            await preview.show(file, {
                fileOptions,
                ...(viewer === 'MP4' && { viewers: { Dash: { disabled: true } } }),
            });

            const player = page.locator(element);
            await expect
                .poll(() =>
                    player.evaluate((media: HTMLMediaElement) => ({
                        currentTime: media.currentTime,
                        hasData: media.readyState >= media.HAVE_CURRENT_DATA,
                        paused: media.paused,
                        seeking: media.seeking,
                    })),
                )
                .toEqual({ currentTime: seconds, hasData: true, paused: true, seeking: false });
            await page.locator('.bp-media-container').hover();
            await expect(page.getByTestId('media-controls-wrapper')).toBeVisible();
            const timecode = page.locator('.bp-media-controls-timecode');
            await expect(timecode).toBeVisible();
            await expect(timecode).toHaveText(timestamp);
        });
    }
});
