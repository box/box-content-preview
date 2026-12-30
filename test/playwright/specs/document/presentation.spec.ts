import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures';
import { mockDocument } from '../../helpers/document';
import { createPdf } from '../../helpers/pdf';
import { clickControl, expectCurrentPage, getPage } from '../../helpers/viewer';

const PAGE_COUNT = 4;

const mockPresentation = (page: Page, permissions?: Record<string, boolean>) =>
    mockDocument(page, {
        extension: 'pptx',
        pdf: createPdf({ pageCount: PAGE_COUNT, linkTargetPage: 3 }),
        permissions,
    });

test.describe('Presentation viewer', () => {
    test('reopens on the page it was closed on', async ({ page, preview }) => {
        const file = await mockPresentation(page);
        await preview.show(file);
        await expectCurrentPage(page, 1, PAGE_COUNT);

        await clickControl(page, 'Next page');
        await expectCurrentPage(page, 2, PAGE_COUNT);

        await preview.show(file);
        await expectCurrentPage(page, 2, PAGE_COUNT);
        await expect(getPage(page, 1)).toBeHidden();
    });

    test('navigates to the target page of an internal link', async ({ page, preview }) => {
        await preview.show(await mockPresentation(page));
        await expectCurrentPage(page, 1, PAGE_COUNT);
        await expect(getPage(page, 1).getByText('Link to page 3', { exact: true })).toBeVisible();

        await page.getByTestId('bp-content').locator('a').click();

        await expectCurrentPage(page, 3, PAGE_COUNT);
        await expect(getPage(page, 1)).toBeHidden();
    });

    test('keeps links clickable when the annotation layer precedes the text layer', async ({ page, preview }) => {
        await page.route('https://preview.test/**/annotations?*', route =>
            route.fulfill({ json: { entries: [], limit: 1000, next_marker: null } }),
        );
        await page.route('**/fonts/**/Lato-Regular.*', route => route.fulfill({ status: 404 }));
        const file = await mockPresentation(page, { can_create_annotations: true, can_view_annotations: true });
        await preview.show(file, {
            enableAnnotationsDiscoverability: true,
            showAnnotations: true,
            showAnnotationsControls: true,
        });
        await expectCurrentPage(page, 1, PAGE_COUNT);

        const firstPage = getPage(page, 1);
        const annotationLayer = firstPage.locator('.annotationLayer');
        const link = annotationLayer.locator('.linkAnnotation > a');
        await expect(firstPage.locator('.ba-RegionCreation-creator')).toBeAttached();
        await expect(link).toBeVisible();
        // Puts the links behind the text layer in DOM order, where another PDF.js version could insert them.
        await annotationLayer.evaluate(layer => layer.parentElement?.querySelector('.textLayer')?.before(layer));
        await expect(firstPage.locator('.annotationLayer ~ .textLayer')).toBeAttached();
        await link.click();

        await expectCurrentPage(page, 3, PAGE_COUNT);
    });
});
