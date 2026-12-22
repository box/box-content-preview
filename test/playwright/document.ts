import path from 'node:path';
import type { Page } from '@playwright/test';

export const pdfContent = 'https://preview.test/representations/pdf/content/';

export async function mockDocument(page: Page, fixture = 'form-reset.pdf') {
    const info = 'https://preview.test/representations/pdf/info';
    const status = { state: 'success' };
    await page.route(`${info}*`, route => route.fulfill({ json: { status } }));
    await page.route(`${pdfContent}**`, route =>
        route.fulfill({ path: path.join(__dirname, '../fixtures', fixture), contentType: 'application/pdf' }),
    );

    return {
        type: 'file',
        id: '123',
        name: 'document.docx',
        extension: 'docx',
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
                    representation: 'pdf',
                    properties: {},
                    info: { url: info },
                    status,
                    content: { url_template: `${pdfContent}{+asset_path}` },
                },
            ],
        },
    };
}
