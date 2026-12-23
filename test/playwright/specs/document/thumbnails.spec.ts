import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures';
import { mockDocument } from '../../helpers/document';
import { createPdf } from '../../helpers/pdf';
import {
    clickControl,
    expectCurrentPage,
    expectSelectedThumbnail,
    getThumbnail,
    showControls,
} from '../../helpers/viewer';

// Large enough that the sidebar leaves distant thumbnails out of the DOM until it scrolls to them.
const PAGE_COUNT = 250;
const PDF = createPdf({ pageCount: PAGE_COUNT });

const getSidebar = (page: Page) => page.getByTestId('thumbnails-sidebar');

const toggleThumbnails = (page: Page) => clickControl(page, 'Toggle thumbnails');

async function goToPage(page: Page, pageNumber: number) {
    await clickControl(page, 'Click to enter page number');
    const pageNumberInput = page.getByTestId('bp-PageControlsForm-input');
    await pageNumberInput.fill(String(pageNumber));
    await pageNumberInput.blur();
    await expectCurrentPage(page, pageNumber, PAGE_COUNT);
}

test.describe('Document thumbnails', () => {
    let openPreview: () => Promise<void>;

    test.beforeEach(async ({ page, preview }) => {
        const file = await mockDocument(page, { pdf: PDF });
        openPreview = () => preview.show(file, { enableThumbnailsSidebar: true });
        await openPreview();
        await expectCurrentPage(page, 1, PAGE_COUNT);
        await expect(getSidebar(page)).toBeVisible();
    });

    test('toggles the sidebar and keeps it closed after a refresh', async ({ page }) => {
        await toggleThumbnails(page);
        await expect(getSidebar(page)).toBeHidden();

        await openPreview();
        await expectCurrentPage(page, 1, PAGE_COUNT);
        await expect(getThumbnail(page, 1)).toBeAttached();
        await expect(getSidebar(page)).toBeHidden();

        await toggleThumbnails(page);
        await expect(getSidebar(page)).toBeVisible();
    });

    test('changes page when a thumbnail is clicked', async ({ page }) => {
        await expectSelectedThumbnail(page, 1);

        await getThumbnail(page, 2).click();

        await expectSelectedThumbnail(page, 2);
        await expect(getThumbnail(page, 1)).not.toHaveClass(/\bbp-thumbnail-is-selected\b/);
        await expectCurrentPage(page, 2, PAGE_COUNT);
    });

    test('selects pages outside the rendered window and pages changed while closed', async ({ page }) => {
        await expectSelectedThumbnail(page, 1);

        await goToPage(page, 200);
        await expectSelectedThumbnail(page, 200);
        await expect(getThumbnail(page, 1)).toHaveCount(0);

        await toggleThumbnails(page);
        await expect(getSidebar(page)).toBeHidden();
        await goToPage(page, 1);

        await toggleThumbnails(page);
        await expect(getSidebar(page)).toBeVisible();
        await expectSelectedThumbnail(page, 1);
    });

    test('hides the sidebar and its toggle in a small viewport', async ({ page }) => {
        const thumbnailsToggle = page.getByTitle('Toggle thumbnails', { exact: true });
        await showControls(page);
        await expect(thumbnailsToggle).toBeVisible();

        await page.setViewportSize({ width: 375, height: 667 });

        await showControls(page);
        await expect(thumbnailsToggle).toBeAttached();
        await expect(thumbnailsToggle).toBeHidden();
        await expect(getSidebar(page)).toBeAttached();
        await expect(getSidebar(page)).toBeHidden();
    });

    test('scrolls the current page into view after a refresh', async ({ page }) => {
        await goToPage(page, 50);
        await expectSelectedThumbnail(page, 50);

        await openPreview();

        await expect(getSidebar(page)).toBeVisible();
        await expectSelectedThumbnail(page, 50);
        expect(await getSidebar(page).locator('.bp-vs').evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(0);
    });
});
