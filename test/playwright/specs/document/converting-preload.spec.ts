import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect as baseExpect, test } from '../../fixtures';
import { mockDocument, pdfContent } from '../../helpers/document';
import { getPage } from '../../helpers/viewer';

type RepState = 'none' | 'pending' | 'success' | 'error';

// Representations are polled every 2s before pdf.js can render, so the default 5s is too tight on a busy machine.
const expect = baseExpect.configure({ timeout: 15000 });

const PDF_INFO = 'https://preview.test/representations/pdf/info';
const WEBP_INFO = 'https://preview.test/representations/webp/info';
const WEBP_CONTENT = 'https://preview.test/representations/webp/content/';
const CLOCK_BARRIER = 'https://preview.test/clock-barrier';
const PRELOAD_WRAPPER = '.bp-document-preload-wrapper';
const PRELOAD_IMAGE = `${PRELOAD_WRAPPER} .doc-first-image`;
const PREVIEW_OPTIONS = {
    features: { docFirstPages: { enabled: true, isWebpPreloadPollingEnabled: true } },
    viewers: { Document: { preload: true } },
};

const PDF = fs.readFileSync(path.join(__dirname, '../../../fixtures/form-overflow.pdf'));
const WEBP = fs.readFileSync(path.join(__dirname, '../../../fixtures/preload-page.webp'));

/** Mocks a converting document with PDF and paged WebP representations, recording every request for them. */
async function mockConvertingDocument(
    page: Page,
    {
        webpState,
        getPdfState,
        getWebpState,
    }: { webpState: RepState; getPdfState: () => RepState; getWebpState: () => RepState },
) {
    const file = await mockDocument(page, { pdf: PDF });
    const requests = { pdfPolls: [] as RepState[], webpPolls: [] as RepState[], pdfContent: 0, webpContent: 0 };
    const replyToPolls = (url: string, polls: RepState[], getState: () => RepState) =>
        page.route(`${url}*`, route => {
            const state = getState();
            polls.push(state);
            return route.fulfill({ json: { status: { state }, metadata: { pages: 1 } } });
        });

    // These take precedence over the already converted PDF routes from mockDocument.
    await replyToPolls(PDF_INFO, requests.pdfPolls, getPdfState);
    await replyToPolls(WEBP_INFO, requests.webpPolls, getWebpState);
    await page.route(`${pdfContent}**`, route => {
        requests.pdfContent += 1;
        return route.fallback();
    });
    await page.route(`${WEBP_CONTENT}**`, route => {
        requests.webpContent += 1;
        return route.fulfill({ body: WEBP, contentType: 'image/webp' });
    });

    const [pdfRep] = file.representations.entries;

    return {
        requests,
        file: {
            ...file,
            name: 'converting.docx',
            representations: {
                entries: [
                    { ...pdfRep, status: { state: 'pending' } },
                    {
                        representation: 'webp',
                        properties: { paged: 'true' },
                        info: { url: WEBP_INFO },
                        status: { state: webpState },
                        content: { url_template: `${WEBP_CONTENT}{+asset_path}` },
                        metadata: { pages: 1 },
                    },
                ],
            },
        },
    };
}

/** Mocks a converting document whose PDF representation stays pending until the test releases it. */
async function mockHeldDocument(
    page: Page,
    {
        webpState = 'pending',
        polledWebpState = 'success',
        finalPdfState = 'success',
    }: { webpState?: RepState; polledWebpState?: RepState; finalPdfState?: RepState } = {},
) {
    let isPdfReleased = false;
    const mock = await mockConvertingDocument(page, {
        webpState,
        getPdfState: () => (isPdfReleased ? finalPdfState : 'pending'),
        getWebpState: () => polledWebpState,
    });

    return {
        ...mock,
        releasePdf: () => {
            isPdfReleased = true;
        },
    };
}

/** Expects page 1 of the PDF to have a canvas and no loading indicator inside it. */
async function expectFirstPageCanvas(page: Page) {
    const firstPage = getPage(page, 1);
    await expect(firstPage.locator('.canvasWrapper canvas')).toBeAttached();
    await expect(firstPage.locator('.loadingIcon')).toHaveCount(0);
}

test.describe('Document preload while the document is converting', () => {
    // Leaves room for those longer assertion timeouts.
    test.slow();

    test('shows the webp preload while both reps convert, then replaces it with pdf page 1', async ({
        page,
        preview,
    }) => {
        const { file, requests, releasePdf } = await mockHeldDocument(page);
        await preview.show(file, PREVIEW_OPTIONS);

        await expect(page.locator(PRELOAD_IMAGE)).toBeVisible();
        expect(requests.pdfContent).toBe(0);
        releasePdf();

        await expectFirstPageCanvas(page);
        await expect(page.locator(PRELOAD_WRAPPER)).toHaveCount(0);
    });

    test('shows a ready webp preload on load without polling it, then fills in the pdf', async ({ page, preview }) => {
        const { file, requests, releasePdf } = await mockHeldDocument(page, { webpState: 'success' });
        await preview.show(file, PREVIEW_OPTIONS);

        await expect(page.locator(PRELOAD_IMAGE)).toBeVisible();
        expect(requests.pdfContent).toBe(0);
        releasePdf();

        await expectFirstPageCanvas(page);
        await expect(page.locator(PRELOAD_WRAPPER)).toHaveCount(0);
        expect(requests.webpPolls).toHaveLength(0);
    });

    test('keeps the loading mask up when the webp rep fails, then shows the pdf', async ({ page, preview }) => {
        const { file, requests, releasePdf } = await mockHeldDocument(page, { polledWebpState: 'error' });
        await preview.show(file, PREVIEW_OPTIONS);

        await expect.poll(() => requests.webpPolls.length).toBeGreaterThan(0);
        await expect(page.locator('.bp-loading-wrapper')).toBeVisible();
        expect(requests.pdfContent).toBe(0);
        releasePdf();

        await expectFirstPageCanvas(page);
        await expect(page.locator('.bp-loading-wrapper')).toBeHidden();
        expect(requests.webpContent).toBe(0);
    });

    test('shows the error screen with no preload left when the pdf rep fails after the webp preload shows', async ({
        page,
        preview,
    }) => {
        const { file, requests, releasePdf } = await mockHeldDocument(page, { finalPdfState: 'error' });
        await preview.show(file, PREVIEW_OPTIONS);

        await expect(page.locator(PRELOAD_IMAGE)).toBeVisible();
        releasePdf();

        await expect(page.locator('.bp-error')).toBeVisible();
        expect(requests.pdfPolls.at(-1)).toBe('error');
        expect(requests.pdfContent).toBe(0);
        await expect(page.locator(PRELOAD_WRAPPER)).toHaveCount(0);
    });

    test('never covers a rendered pdf with a webp preload that finishes later', async ({ page, preview }) => {
        let hasFirstPageRendered = false;
        // The PDF converts only after both representations have been polled while pending.
        const { file, requests } = await mockConvertingDocument(page, {
            webpState: 'pending',
            getPdfState: () => (requests.pdfPolls.length > 0 && requests.webpPolls.length > 0 ? 'success' : 'pending'),
            getWebpState: () => (hasFirstPageRendered ? 'success' : 'pending'),
        });
        await page.route(CLOCK_BARRIER, route => route.fulfill());
        // Time still flows on an installed clock, so pdf.js renders as usual, but it can also be skipped ahead.
        await page.clock.install();
        await preview.show(file, PREVIEW_OPTIONS);

        await expectFirstPageCanvas(page);
        // pdf.js keeps loadingIcon on the page element itself until it fires pagerendered
        await expect(getPage(page, 1)).not.toHaveClass(/\bloadingIcon\b/);
        const pollsBeforeRender = requests.webpPolls.length;
        hasFirstPageRendered = true;
        expect(pollsBeforeRender).toBeGreaterThan(0);

        // Outlast the 5s maximum webp poll interval, so any surviving poll fires now.
        await page.clock.runFor(6000);
        // Requests are routed in order, so a poll sent by those timers is recorded once this one returns.
        await page.evaluate(async url => {
            await fetch(url);
        }, CLOCK_BARRIER);

        expect(requests.webpPolls).toHaveLength(pollsBeforeRender);
        expect(requests.webpContent).toBe(0);
        await expect(page.locator(PRELOAD_WRAPPER)).toHaveCount(0);
        await expect(getPage(page, 1).locator('.canvasWrapper canvas')).toBeVisible();
    });
});
