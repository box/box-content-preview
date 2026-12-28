import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

interface MockDocumentOptions {
    extension?: string;
    pdf?: Buffer;
    permissions?: Record<string, boolean>;
}

export const pdfContent = 'https://preview.test/representations/pdf/content/';

const formResetPdf = fs.readFileSync(path.join(__dirname, '../../fixtures/form-reset.pdf'));

export async function mockDocument(
    page: Page,
    { extension = 'docx', pdf = formResetPdf, permissions = {} }: MockDocumentOptions = {},
) {
    const info = 'https://preview.test/representations/pdf/info';
    const status = { state: 'success' };
    await page.route(`${info}*`, route => route.fulfill({ json: { status } }));
    await page.route(`${pdfContent}**`, route => route.fulfill({ body: pdf, contentType: 'application/pdf' }));

    return {
        type: 'file',
        id: '123',
        name: `document.${extension}`,
        extension,
        size: 10000,
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
        permissions: {
            can_download: true,
            can_preview: true,
            can_annotate: false,
            can_create_annotations: false,
            can_view_annotations: false,
            ...permissions,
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
