import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { mockDocument, pdfContent } from '../helpers/document';

async function expectFirstPage(page: Page) {
    const first = page.locator('.page[data-page-number="1"]');
    await expect(first.locator('.canvasWrapper canvas')).toBeVisible();
    // PDF.js marks the page itself; older viewers render a child spinner.
    await expect(first).not.toHaveClass(/\bloadingIcon\b/);
    await expect(first.locator('.loadingIcon')).toHaveCount(0);
    await expect(first.getByText('Page 1: saved field and a Reset button')).toBeVisible();
}

test('renders a document with the download button', async ({ page, preview }) => {
    await preview.show(await mockDocument(page), { showDownload: true });
    await expectFirstPage(page);
    await expect(page.getByTestId('download-preview')).toBeVisible();
});

test.describe('Document reload', () => {
    test.beforeEach(async ({ page, preview }) => {
        await preview.show(await mockDocument(page), { enableThumbnailsSidebar: true });
        await expectFirstPage(page);
        await expect(page.locator('.bp-thumbnail')).toHaveCount(4);
        await expect(page.locator('.bp-thumbnail:not(.bp-thumbnail-image-loaded)')).toHaveCount(0);
        expect(preview.metadataRequests()).toBe(1);
    });

    test('shows loading and reuses metadata on reload(true)', async ({ page, preview }) => {
        // Hold only the second PDF response so even a fast local render exposes the loading state.
        const content = Promise.withResolvers<void>();
        await page.route(`${pdfContent}**`, async route => {
            await content.promise;
            await route.fallback();
        });
        try {
            await page.evaluate(() => window.preview.reload(true));
            await expect(page.getByTestId('bp-content').locator('.bp-loading-wrapper')).toBeVisible();
        } finally {
            content.resolve();
        }
        await expectFirstPage(page);
        expect(preview.metadataRequests()).toBe(1);
    });

    test('fetches fresh metadata on reload()', async ({ page, preview }) => {
        // Wait for the new load, not the first page that was already visible before reload.
        await page.evaluate(async () => {
            const loaded = Promise.withResolvers<void>();
            window.preview.once('load', () => loaded.resolve());
            window.preview.reload();
            await loaded.promise;
        });
        await expectFirstPage(page);
        expect(preview.metadataRequests()).toBe(2);
    });
});
