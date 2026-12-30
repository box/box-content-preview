import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures';
import { mockDocument } from '../../helpers/document';
import { createPdf } from '../../helpers/pdf';
import { clickControl, expectCurrentPage, expectSelectedThumbnail, getThumbnail } from '../../helpers/viewer';

interface DocumentViewerResources {
    destroyed: boolean;
    doc: unknown;
    galleryController: { galleryThumbnail: unknown };
    pdfLinkService: { pdfDocument: unknown };
    pdfViewer: { pagesCount: number; pdfDocument: unknown };
    thumbnailsSidebar: { thumbnail: unknown };
}

const PAGE_COUNT = 2;
const PDF = createPdf({ pageCount: PAGE_COUNT });
const GALLERY_OPTIONS = { features: { galleryView: { enabled: true }, galleryViewV2: { enabled: true } } };

const getGallery = (page: Page) => page.locator('.bp-gallery-grid');
const getTile = (page: Page, pageNumber: number) =>
    getGallery(page).getByRole('gridcell', { name: `Page ${pageNumber}`, exact: true });
const getTileWidth = (page: Page, pageNumber: number) =>
    getTile(page, pageNumber).evaluate(tile => tile.getBoundingClientRect().width);
const getTileTop = (page: Page, pageNumber: number) =>
    getTile(page, pageNumber).evaluate(tile => tile.getBoundingClientRect().top);

const toggleGallery = (page: Page) => clickControl(page, 'Gallery view');

async function openGallery(page: Page) {
    await toggleGallery(page);
    await expect(getGallery(page)).toBeVisible();
}

// Wide enough for both tiles to share a row.
test.use({ viewport: { width: 1600, height: 1260 } });

test.describe('Document gallery', () => {
    test.beforeEach(async ({ page, preview }) => {
        await preview.show(await mockDocument(page, { pdf: PDF }), GALLERY_OPTIONS);
        await expectCurrentPage(page, 1, PAGE_COUNT);
    });

    test('toggles the gallery and renders page thumbnails', async ({ page }) => {
        const galleryToggle = page.getByTitle('Gallery view', { exact: true });
        await openGallery(page);

        await expect(galleryToggle).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByRole('grid').getByRole('gridcell')).toHaveCount(PAGE_COUNT);
        await expect(getTile(page, 1).locator('img')).toBeVisible();
        await expect(page.getByTitle('Next page', { exact: true })).toHaveCount(0);

        await toggleGallery(page);

        await expect(getGallery(page)).toHaveCount(0);
        await expect(galleryToggle).toHaveAttribute('aria-pressed', 'false');
    });

    test('measures the grid and navigates rows in wide and narrow viewports', async ({ page }) => {
        const gallery = getGallery(page);
        const firstTile = getTile(page, 1);
        const secondTile = getTile(page, 2);
        await openGallery(page);

        await expect(gallery).toHaveAttribute('aria-colcount', '2');
        await expect(gallery).toHaveAttribute('aria-rowcount', '1');
        await expect(gallery.getByRole('row')).toHaveCount(1);
        await expect(firstTile).toHaveAttribute('aria-colindex', '1');
        await expect(secondTile).toHaveAttribute('aria-colindex', '2');
        expect(await getTileTop(page, 1)).toBe(await getTileTop(page, 2));

        await expect(firstTile).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(firstTile).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(secondTile).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(secondTile).toBeFocused();

        await page.setViewportSize({ width: 500, height: 800 });

        await expect(gallery).toHaveAttribute('aria-colcount', '1');
        await expect(gallery).toHaveAttribute('aria-rowcount', '2');
        await expect(gallery.getByRole('row')).toHaveCount(2);
        await expect(firstTile).toHaveAttribute('aria-colindex', '1');
        await expect(secondTile).toHaveAttribute('aria-colindex', '1');

        await expect(secondTile).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(firstTile).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(secondTile).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(firstTile).toBeFocused();
    });

    test('zooms independently of the document and keeps its zoom when reopened', async ({ page }) => {
        const currentZoom = page.getByTestId('bp-ZoomControls-current');
        const firstTileImage = getTile(page, 1).locator('img');
        const documentZoom = await currentZoom.innerText();

        await openGallery(page);
        await expect(currentZoom).toHaveText('100%');
        await expect(firstTileImage).toBeVisible();
        const initialWidth = await getTileWidth(page, 1);
        const initialSrc = await firstTileImage.evaluate((image: HTMLImageElement) => image.src);

        await clickControl(page, 'Zoom in');
        await expect(currentZoom).toHaveText('110%');
        await expect.poll(() => getTileWidth(page, 1)).toBeGreaterThan(initialWidth);
        await expect(firstTileImage).toHaveAttribute('src', initialSrc);

        await toggleGallery(page);
        await expect(currentZoom).toHaveText(documentZoom);

        await openGallery(page);
        await expect(currentZoom).toHaveText('110%');
    });

    test('navigates to the selected page and closes', async ({ page }) => {
        await openGallery(page);

        await getTile(page, 2).click();

        await expect(getGallery(page)).toHaveCount(0);
        await expectCurrentPage(page, 2, PAGE_COUNT);
    });
});

test('navigates a presentation from the gallery', async ({ page, preview }) => {
    await preview.show(await mockDocument(page, { extension: 'pptx', pdf: PDF }), GALLERY_OPTIONS);
    await expectCurrentPage(page, 1, PAGE_COUNT);
    await openGallery(page);

    await getTile(page, 2).click();

    await expect(getGallery(page)).toHaveCount(0);
    await expectCurrentPage(page, 2, PAGE_COUNT);
});

test.describe('Document gallery with the thumbnails sidebar', () => {
    test.beforeEach(async ({ page, preview }) => {
        await preview.show(await mockDocument(page, { pdf: PDF }), {
            ...GALLERY_OPTIONS,
            enableThumbnailsSidebar: true,
        });
        await expectCurrentPage(page, 1, PAGE_COUNT);
        await expect(getThumbnail(page, 1).locator('.bp-thumbnail-image')).toBeVisible();
    });

    test('restores and synchronizes the sidebar after navigation', async ({ page }) => {
        const sidebar = page.getByTestId('thumbnails-sidebar');
        await expect(sidebar).toBeVisible();

        await openGallery(page);
        await expect(sidebar).toBeHidden();
        await getTile(page, 2).click();

        await expectCurrentPage(page, 2, PAGE_COUNT);
        await expect(sidebar).toBeVisible();
        await expectSelectedThumbnail(page, 2);
    });

    test('releases document and thumbnail resources when Preview is hidden', async ({ page }) => {
        await openGallery(page);
        await expect(getGallery(page).locator('img')).toHaveCount(PAGE_COUNT);

        const resources = await page.evaluate(() => {
            const viewer = window.preview.getCurrentViewer() as DocumentViewerResources;
            const getResources = () => ({
                isGalleryThumbnailReleased: viewer.galleryController.galleryThumbnail === null,
                isLinkServiceDocumentReleased: viewer.pdfLinkService.pdfDocument === null,
                isPdfViewerDocumentReleased: viewer.pdfViewer.pdfDocument === null,
                isSidebarThumbnailReleased: viewer.thumbnailsSidebar.thumbnail === null,
                isViewerDocumentReleased: viewer.doc === null,
                pageViewCount: viewer.pdfViewer.pagesCount,
            });
            const beforeHide = getResources();
            window.preview.hide();
            return { afterHide: getResources(), beforeHide, isDestroyed: viewer.destroyed };
        });

        expect(resources.beforeHide).toEqual({
            isGalleryThumbnailReleased: false,
            isLinkServiceDocumentReleased: false,
            isPdfViewerDocumentReleased: false,
            isSidebarThumbnailReleased: false,
            isViewerDocumentReleased: false,
            pageViewCount: PAGE_COUNT,
        });
        expect(resources.isDestroyed).toBe(true);
        expect(resources.afterHide).toEqual({
            isGalleryThumbnailReleased: true,
            isLinkServiceDocumentReleased: true,
            isPdfViewerDocumentReleased: true,
            isSidebarThumbnailReleased: true,
            isViewerDocumentReleased: true,
            pageViewCount: 0,
        });
    });
});
