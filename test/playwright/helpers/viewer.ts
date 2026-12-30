import type { Page } from '@playwright/test';
import { expect } from '../fixtures';

export const getPage = (page: Page, pageNumber: number) => page.locator(`.page[data-page-number="${pageNumber}"]`);

export const getThumbnail = (page: Page, pageNumber: number) =>
    page.locator(`.bp-thumbnail[data-bp-page-num="${pageNumber}"]`);

export async function showControls(page: Page) {
    await page.getByTestId('bp-content').hover();
    await expect(page.getByTestId('bp-ControlsLayer')).toHaveCSS('opacity', '1');
}

export async function clickControl(page: Page, title: string) {
    await showControls(page);
    await page.getByTitle(title, { exact: true }).click();
}

export async function enterPageNumber(page: Page, pageNumber: number) {
    await clickControl(page, 'Click to enter page number');
    const input = page.getByTestId('bp-PageControlsForm-input');
    await expect(input).toBeFocused();
    // Typing must replace the selected page number, not append to it.
    await page.keyboard.type(String(pageNumber));
    await expect(input).toHaveValue(String(pageNumber));
    await input.blur();
}

/** Expects a page of a PDF built by createPdf to be rendered, on screen and selected in the page controls. */
export async function expectCurrentPage(page: Page, pageNumber: number, pageCount: number) {
    const currentPage = getPage(page, pageNumber);
    await expect(currentPage.locator('.canvasWrapper canvas')).toBeVisible();
    await expect(currentPage).not.toHaveClass(/\bloadingIcon\b/);
    await expect(currentPage.getByText(`Page ${pageNumber}`, { exact: true })).toBeInViewport();
    await expect(page.getByTestId('bp-PageControlsForm-button')).toHaveText(`${pageNumber} / ${pageCount}`);
}

export async function expectSelectedThumbnail(page: Page, pageNumber: number) {
    const thumbnail = getThumbnail(page, pageNumber);
    await expect(thumbnail).toHaveClass(/\bbp-thumbnail-is-selected\b/);
    await expect(thumbnail.locator('.bp-thumbnail-image')).toBeVisible();
    await expect(thumbnail).toBeInViewport();
}
