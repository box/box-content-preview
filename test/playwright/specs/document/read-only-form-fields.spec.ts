import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, type PreviewFixture, test } from '../../fixtures';
import { mockDocument } from '../../helpers/document';
import { getPage, showControls } from '../../helpers/viewer';

const readFixture = (name: string) => readFileSync(path.join(__dirname, '../../../fixtures', name));

const FORM_PDFS = {
    fields: readFixture('form-fields.pdf'),
    overflow: readFixture('form-overflow.pdf'),
    reset: readFixture('form-reset.pdf'),
};

const FORM_FIELDS_ON = { enableReadOnlyFormFields: true, useNpmPdfjs: true, enablePdfjsFork: true };

const PAINTED_FIELD_FEATURES = {
    'enableReadOnlyFormFields is off': { useNpmPdfjs: true, enablePdfjsFork: true },
    'pdf.js is the vendored build': { enableReadOnlyFormFields: true },
    'the pdf.js fork is off': { enableReadOnlyFormFields: true, useNpmPdfjs: true },
};

interface FormOptions {
    pdf: Buffer;
    canDownload?: boolean;
    features?: Record<string, boolean>;
}

const getField = (page: Page, name: string) => page.locator(`.annotationLayer [name="${name}"]`);

const getScrollTop = (page: Page, name: string) => getField(page, name).evaluate(({ scrollTop }) => scrollTop);

async function showForm(
    page: Page,
    preview: PreviewFixture,
    { pdf, canDownload = true, features = FORM_FIELDS_ON }: FormOptions,
) {
    const file = await mockDocument(page, { extension: 'pdf', pdf, permissions: { can_download: canDownload } });
    await preview.show(file, { features, showDownload: canDownload });

    // Loading both pdf.js and the document can outlast the default timeout when workers compete for CPU.
    await expect(page.getByTestId('bp')).toHaveClass(/\bbp-loaded\b/, { timeout: 15_000 });
    const firstPage = getPage(page, 1);
    await expect(firstPage.locator('.canvasWrapper canvas')).toBeVisible();
    await expect(firstPage).not.toHaveClass(/\bloadingIcon\b/);
}

/** Returns whether Preview cancelled a synthetic event of each given type on the field. */
const getDefaultPrevented = (page: Page, name: string, types: string[]) =>
    getField(page, name).evaluate(
        (field, eventTypes) =>
            Object.fromEntries(
                eventTypes.map(type => {
                    const event = new Event(type, { bubbles: true, cancelable: true });
                    field.dispatchEvent(event);
                    return [type, event.defaultPrevented];
                }),
            ),
        types,
    );

/** Sends a wheel event to the page element, positioned over the field. */
async function wheelOver(page: Page, name: string) {
    const fieldBox = await getField(page, name).boundingBox();
    if (!fieldBox) {
        throw new Error(`Field ${name} is not visible`);
    }
    const { x, y, width, height } = fieldBox;

    await getPage(page, 1).dispatchEvent('wheel', {
        clientX: x + width / 2,
        clientY: y + height / 2,
        deltaX: 0,
        deltaY: 60,
    });
}

test.describe('Read-only PDF form fields', () => {
    test('renders form fields as controls that cannot be edited', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.fields });

        await Promise.all(
            ['multiline', 'multilineNoScroll', 'singleLine', 'comb'].map(async name => {
                await expect(getField(page, name)).toHaveJSProperty('readOnly', true);
                await expect(getField(page, name)).toHaveJSProperty('disabled', false);
            }),
        );
        await Promise.all(
            ['checkbox', 'dropdown', 'listBox', 'multiSelect'].map(async name => {
                await expect(getField(page, name)).toHaveJSProperty('disabled', true);
                await expect(getField(page, name)).toHaveCSS('cursor', 'default');
            }),
        );

        const radios = getField(page, 'radio');
        await expect(radios.first()).toBeAttached();
        await Promise.all(
            (await radios.all()).map(async radio => {
                await expect(radio).toHaveJSProperty('disabled', true);
                await expect(radio).toHaveCSS('cursor', 'default');
            }),
        );
    });

    test('lets an overflowing text field scroll to its last line', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.overflow });

        const field = getField(page, 'FieldA');
        await expect(field).toHaveValue(/END OF TEXT/);

        const { scrollHeight, clientHeight, scrolledBottom } = await field.evaluate((textarea: HTMLTextAreaElement) => {
            const sizes = { scrollHeight: textarea.scrollHeight, clientHeight: textarea.clientHeight };
            textarea.scrollTop = textarea.scrollHeight;
            return { ...sizes, scrolledBottom: textarea.scrollTop + textarea.clientHeight };
        });
        expect(scrollHeight).toBeGreaterThan(clientHeight);
        expect(Math.abs(scrolledBottom - scrollHeight)).toBeLessThanOrEqual(1);
    });

    test('keeps fields flagged DoNotScroll from scrolling', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.fields });

        await expect(getField(page, 'multilineNoScroll')).toHaveCSS('overflow-y', 'hidden');
    });

    test('scrolls the field under the pointer when the wheel lands on another element there', async ({
        page,
        preview,
    }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.fields });

        await wheelOver(page, 'multiline');
        await expect.poll(() => getScrollTop(page, 'multiline')).toBeGreaterThan(0);

        await wheelOver(page, 'multilineNoScroll');
        expect(await getScrollTop(page, 'multilineNoScroll')).toBe(0);
    });

    test('changes pages with brackets while a field has focus', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.overflow });
        const currentPage = page.getByTestId('bp-PageControlsForm-button');
        await expect(currentPage).toHaveText('1 / 3');

        const field = getField(page, 'FieldA');
        await expect(field).toHaveJSProperty('readOnly', true);
        await field.press(']');

        await expect(currentPage).toHaveText('2 / 3');
    });

    test('leaves arrow keys to the caret while a field has focus', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.overflow });
        const currentPage = page.getByTestId('bp-PageControlsForm-button');
        await expect(currentPage).toHaveText('1 / 3');

        const field = getField(page, 'FieldA');
        await expect(field).toHaveJSProperty('readOnly', true);
        await field.press('ArrowRight');
        await field.press(']');

        await expect(currentPage).toHaveText('2 / 3');
    });

    test('keeps field values on every page when a PDF reset-form button is clicked', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.reset });
        const resetA = getField(page, 'ResetA');
        await expect(resetA).toHaveValue('Saved A');

        await page.locator('.annotationLayer .pushButton[data-bp-reset-form] a').click();
        await expect(resetA).toHaveValue('Saved A');

        await showControls(page);
        await page.getByTitle('Click to enter page number', { exact: true }).click();
        const pageNumberInput = page.getByTestId('bp-PageControlsForm-input');
        await pageNumberInput.fill('4');
        await pageNumberInput.blur();
        await expect(getPage(page, 4).locator('.annotationLayer [name="ResetB"]')).toHaveValue('Saved B');
    });

    test('blocks copying field text for users who cannot download', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.overflow, canDownload: false });

        expect(await getDefaultPrevented(page, 'FieldA', ['copy', 'cut', 'dragstart'])).toEqual({
            copy: true,
            cut: true,
            dragstart: true,
        });
    });

    test('allows copying field text for users who can download', async ({ page, preview }) => {
        await showForm(page, preview, { pdf: FORM_PDFS.overflow });

        expect(await getDefaultPrevented(page, 'FieldA', ['copy'])).toEqual({ copy: false });
    });

    for (const [reason, features] of Object.entries(PAINTED_FIELD_FEATURES)) {
        test(`paints fields onto the page without controls when ${reason}`, async ({ page, preview }) => {
            await showForm(page, preview, { pdf: FORM_PDFS.fields, features });

            const annotationLayer = page.locator('.annotationLayer');
            await expect(annotationLayer.first()).toBeAttached();
            await expect(annotationLayer.locator('input, select, textarea')).toHaveCount(0);
        });
    }
});
