import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

async function mockVideo360(page: Page) {
    const representation = 'https://preview.test/representations/dash';
    const info = `${representation}/info`;
    const content = `${representation}/content/`;
    const status = { state: 'success' };
    await page.route(`${info}*`, route => route.fulfill({ json: { status } }));
    const assets = ['manifest.mpd', 'init-0.webm', 'init-1.webm', 'video-0.webm', 'video-1.webm'];
    await page.route(`${content}*`, route => {
        const request = route.request();
        const asset = path.basename(new URL(request.url()).pathname);
        if (request.method() !== 'GET' || !assets.includes(asset)) {
            return route.fallback();
        }
        return route.fulfill({
            path: path.join(__dirname, '../fixtures/video360', asset),
            contentType: asset.endsWith('.mpd') ? 'application/dash+xml' : 'video/webm',
        });
    });

    return {
        type: 'file',
        id: '123',
        name: 'panorama.360.mp4',
        extension: 'mp4',
        size: 10000,
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
        permissions: {
            can_download: true,
            can_preview: true,
            can_annotate: false,
            can_create_annotations: false,
            can_view_annotations: false,
        },
        shared_link: null,
        watermark_info: { is_watermarked: false },
        authenticated_download_url: 'https://preview.test/download',
        is_download_available: true,
        representations: {
            entries: [
                {
                    representation: 'dash',
                    properties: {},
                    info: { url: info },
                    status,
                    content: { url_template: `${content}{+asset_path}` },
                },
            ],
        },
    };
}

for (const useReactControls of [false, true]) {
    const controls = useReactControls ? 'React V2' : 'legacy';
    test(`Video360 changes quality from Auto to 1080p to 480p with ${controls} controls`, async ({ page, preview }) => {
        await preview.show(await mockVideo360(page), {
            viewers: { Video360: { useReactControls } },
            features: {
                videoPlayerV2: { enabled: useReactControls },
                blueprintMigrationMediaControls: { enabled: useReactControls },
            },
        });

        const viewer = page.locator('.bp-video-360');
        const video = viewer.locator('video');
        const menu = page.getByTestId(useReactControls ? 'bp-media-settings-v2' : 'bp-settings-flyout');
        const quality = menu.getByTestId('bp-media-settings-quality');
        const hdOption = menu.getByRole('menuitemradio', { name: '1080p' });
        const hdBadge = viewer.getByTestId('bp-media-controls-hd');

        // Move over the 360 canvas away from the centered play button.
        await viewer.locator('canvas').hover({ position: { x: 100, y: 100 } });
        await expect(
            viewer.getByTestId(useReactControls ? 'media-controls-wrapper-v2' : 'media-controls-wrapper'),
        ).toBeVisible();
        await viewer.getByRole('button', { name: 'Settings' }).click();
        await expect(quality).toContainText('Auto');
        await quality.click();
        await expect(menu.getByRole('menuitem', { name: 'Quality' })).toBeVisible();
        await expect(menu.getByRole('menuitemradio', { name: 'Auto' })).toBeChecked();

        await hdOption.click();
        await expect(quality).toContainText('1080p');
        await expect(video).toHaveJSProperty('videoHeight', 1080);
        // Only the legacy controls display an HD badge on the settings button.
        if (!useReactControls) {
            await expect(hdBadge).toBeVisible();
        }

        await quality.click();
        await expect(hdOption).toBeChecked();
        await menu.getByRole('menuitemradio', { name: '480p' }).click();
        await expect(quality).toContainText('480p');
        await expect(video).toHaveJSProperty('videoHeight', 480);
        if (!useReactControls) {
            await expect(hdBadge).toBeAttached();
            await expect(hdBadge).toBeHidden();
        }
    });
}
