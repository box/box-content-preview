import type { Page } from '@playwright/test';
import { mockDocument } from './document';
import { expect, test } from './fixtures';

const PAGE_HEADINGS = {
    1: 'Page 1: saved field and a Reset button',
    2: 'Page 2',
};

const getPage = (page: Page, pageNumber: number) => page.locator(`.page[data-page-number="${pageNumber}"]`);

const getFirstPageSize = (page: Page) =>
    getPage(page, 1).evaluate(({ scrollHeight, scrollWidth }) => ({ scrollHeight, scrollWidth }));

const getFirstPageRenderedWidth = (page: Page) =>
    getPage(page, 1)
        .locator('.canvasWrapper canvas')
        .evaluate((canvas: HTMLCanvasElement) => canvas.width);

async function expectCurrentPage(page: Page, pageNumber: keyof typeof PAGE_HEADINGS) {
    const currentPage = getPage(page, pageNumber);
    await expect(currentPage.locator('.canvasWrapper canvas')).toBeVisible();
    await expect(currentPage).not.toHaveClass(/\bloadingIcon\b/);
    await expect(currentPage.getByText(PAGE_HEADINGS[pageNumber], { exact: true })).toBeInViewport();
    await expect(page.getByTestId('bp-PageControlsForm-button')).toHaveText(`${pageNumber} / 4`);
}

async function showControls(page: Page) {
    await page.getByTestId('bp-content').hover();
    await expect(page.getByTestId('bp-ControlsLayer')).toHaveCSS('opacity', '1');
}

test.describe('Document controls', () => {
    test.beforeEach(async ({ page, preview }) => {
        await preview.show(await mockDocument(page));
        await expectCurrentPage(page, 1);
    });

    test('zooms out and back in', async ({ page }) => {
        const currentZoom = page.getByTestId('bp-ZoomControls-current');
        const zoom = async (title: 'Zoom in' | 'Zoom out') => {
            const previousZoom = await currentZoom.innerText();
            await showControls(page);
            await page.getByTitle(title, { exact: true }).click();
            await expect(currentZoom).not.toHaveText(previousZoom);
        };

        const originalSize = await getFirstPageSize(page);
        const originalRenderedWidth = await getFirstPageRenderedWidth(page);

        await zoom('Zoom out');
        await expect.poll(() => getFirstPageRenderedWidth(page)).toBeLessThan(originalRenderedWidth);
        await expectCurrentPage(page, 1);
        const zoomedOutSize = await getFirstPageSize(page);
        const zoomedOutRenderedWidth = await getFirstPageRenderedWidth(page);
        expect(zoomedOutSize.scrollWidth).toBeLessThan(originalSize.scrollWidth);
        expect(zoomedOutSize.scrollHeight).toBeLessThan(originalSize.scrollHeight);

        await zoom('Zoom in');
        await expect.poll(() => getFirstPageRenderedWidth(page)).toBeGreaterThan(zoomedOutRenderedWidth);
        await expectCurrentPage(page, 1);
        const zoomedInSize = await getFirstPageSize(page);
        expect(zoomedInSize.scrollWidth).toBeGreaterThan(zoomedOutSize.scrollWidth);
        expect(zoomedInSize.scrollHeight).toBeGreaterThan(zoomedOutSize.scrollHeight);
    });

    test('navigates pages with the next and previous buttons', async ({ page }) => {
        await showControls(page);
        await page.getByTitle('Next page', { exact: true }).click();
        await expectCurrentPage(page, 2);

        await showControls(page);
        await page.getByTitle('Previous page', { exact: true }).click();
        await expectCurrentPage(page, 1);
    });

    test('navigates to the page entered in the page input', async ({ page }) => {
        await showControls(page);
        await page.getByTitle('Click to enter page number', { exact: true }).click();

        const pageNumberInput = page.getByTestId('bp-PageControlsForm-input');
        await expect(pageNumberInput).toBeVisible();
        await pageNumberInput.fill('2');
        await pageNumberInput.blur();

        await expectCurrentPage(page, 2);
    });

    test('opens and closes the find bar', async ({ page }) => {
        const findBar = page.getByTestId('document-findbar');
        const findBarToggle = page.getByTitle('Toggle findbar', { exact: true });
        await expect(findBar).toBeHidden();

        await showControls(page);
        await findBarToggle.click();
        await expect(findBar).toBeVisible();

        await showControls(page);
        await findBarToggle.click();
        await expect(findBar).toBeAttached();
        await expect(findBar).toBeHidden();
    });

    test('enters and exits fullscreen', async ({ page }) => {
        const enterFullscreenButton = page.getByTitle('Enter fullscreen', { exact: true });
        const exitFullscreenButton = page.getByTitle('Exit fullscreen', { exact: true });
        const hasFullscreenElement = () => page.evaluate(() => document.fullscreenElement !== null);

        await showControls(page);
        await enterFullscreenButton.click();
        await expect(exitFullscreenButton).toBeVisible();
        expect(await hasFullscreenElement()).toBe(true);

        await showControls(page);
        await exitFullscreenButton.click();
        await expect(enterFullscreenButton).toBeVisible();
        expect(await hasFullscreenElement()).toBe(false);
    });
});
