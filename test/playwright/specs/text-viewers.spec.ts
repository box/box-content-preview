import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';

const contentRoot = 'https://preview.test/text-viewers';

const sources = {
    html: [
        '<!doctype html>',
        '<html>',
        '  <body>',
        '    <h1 id="synthetic-heading">Synthetic HTML sample</h1>',
        '  </body>',
        '</html>',
    ].join('\n'),
    js: ['class SyntheticGreeter {', '    greet(name) {', "        return 'Hello, ' + name;", '    }', '}'].join('\n'),
    json: JSON.stringify({ title: 'Synthetic JSON sample', enabled: true, count: 3 }, null, 4),
    txt: ['Synthetic plain text sample', '<b>Markup stays literal</b>', 'const notHighlighted = true;'].join('\n'),
};

async function mockTextFile(page: Page, extension: keyof typeof sources) {
    const body = sources[extension];
    const download = `${contentRoot}/download`;
    // HTML previews the original file; the other formats preview the extracted text representation.
    const content = extension === 'html' ? download : `${contentRoot}/text/content`;

    // Only the expected representation is served, so choosing the other one fails as an unexpected request.
    await page.route(
        url => `${url.origin}${url.pathname}` === content,
        route => route.fulfill({ body, contentType: 'text/plain; charset=utf-8' }),
    );

    return {
        type: 'file',
        id: '123',
        name: `sample.${extension}`,
        extension,
        size: Buffer.byteLength(body),
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
        permissions: { can_download: true, can_preview: true },
        shared_link: null,
        watermark_info: { is_watermarked: false },
        authenticated_download_url: download,
        is_download_available: true,
        representations: {
            entries: [
                {
                    representation: 'text',
                    properties: {},
                    info: { url: `${contentRoot}/text/info` },
                    status: { state: 'success' },
                    content: { url_template: `${contentRoot}/text/content` },
                },
            ],
        },
    };
}

async function expectTextViewer(page: Page, extension: keyof typeof sources) {
    const viewer = page.locator('#preview pre.bp-text-plain');
    await expect(viewer).toBeVisible();

    const code = viewer.locator(`code.bp-text-code.${extension}`);
    await expect(code).toBeVisible();
    await expect.poll(() => code.textContent()).toBe(sources[extension]);
    return code;
}

test.describe('Text viewers', () => {
    test('renders HTML as highlighted source', async ({ page, preview }) => {
        await preview.show(await mockTextFile(page, 'html'));

        const code = await expectTextViewer(page, 'html');
        await expect(code.locator('.hljs-tag').first()).toBeVisible();
        await expect(page.locator('#synthetic-heading')).toHaveCount(0);
    });

    test('renders JavaScript as highlighted source', async ({ page, preview }) => {
        await preview.show(await mockTextFile(page, 'js'));

        const code = await expectTextViewer(page, 'js');
        await expect(code.locator('.hljs-keyword').filter({ hasText: 'class' })).toBeVisible();
    });

    test('renders JSON as highlighted source', async ({ page, preview }) => {
        await preview.show(await mockTextFile(page, 'json'));

        const code = await expectTextViewer(page, 'json');
        await expect(code.locator('.hljs-attr').filter({ hasText: '"title"' })).toBeVisible();
    });

    test('renders plain text without highlighting or markup', async ({ page, preview }) => {
        await preview.show(await mockTextFile(page, 'txt'));

        const code = await expectTextViewer(page, 'txt');
        await expect(code.locator('*')).toHaveCount(0);
    });
});
