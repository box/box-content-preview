import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// Keeps the folder button clickable without auto-scroll
const SCROLL_OFFSET_PX = 10;

const folder = (path: string, name: string, children: string[]) => ({
    type: 'folder',
    absolute_path: path,
    name,
    modified_at: '2020-01-01T00:00:00Z',
    size: 0,
    item_collection: children,
});

// Enough files that the folder listing them overflows the table
const syntheticFiles = (parent: string) =>
    Array.from({ length: 40 }, (_, index) => {
        const name = `file-${String(index + 1).padStart(2, '0')}.txt`;
        return {
            type: 'file',
            absolute_path: `${parent}${name}`,
            name,
            modified_at: '2020-01-01T00:00:00Z',
            size: 1024,
        };
    });

async function mockArchive(page: Page) {
    const representation = 'https://preview.test/representations/json';
    const info = `${representation}/info`;
    const content = `${representation}/content/`;
    const status = { state: 'success' };

    const parentPath = 'Collection/';
    const childPath = `${parentPath}Collection Child/`;
    const parentFiles = syntheticFiles(parentPath);
    const childFiles = syntheticFiles(childPath);
    const items = [
        folder(parentPath, 'Collection', [childPath, ...parentFiles.map(file => file.absolute_path)]),
        folder(
            childPath,
            'Collection Child',
            childFiles.map(file => file.absolute_path),
        ),
        ...parentFiles,
        ...childFiles,
    ];

    await page.route(`${info}*`, route => route.fulfill({ json: { status } }));
    await page.route(`${content}*`, route => route.fulfill({ json: items }));

    return {
        type: 'file',
        id: '123',
        name: 'archive.zip',
        extension: 'zip',
        size: 10000,
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
        permissions: { can_download: true, can_preview: true },
        shared_link: null,
        watermark_info: { is_watermarked: false },
        authenticated_download_url: 'https://preview.test/download',
        is_download_available: true,
        representations: {
            entries: [
                {
                    representation: 'json',
                    properties: {},
                    info: { url: info },
                    status,
                    content: { url_template: `${content}{+asset_path}` },
                },
            ],
        },
    };
}

test('Archive viewer resets scroll when navigating folders', async ({ page, preview }) => {
    await preview.show(await mockArchive(page));

    await page.getByTitle('Collection', { exact: true }).getByRole('button').click();

    const childFolder = page.getByTitle('Collection Child', { exact: true });
    await expect(childFolder).toBeVisible();

    const grid = page.locator('.ReactVirtualized__Table__Grid');
    // The table ignores pointer events while scrolling, so wait for it to turn them off and back on
    await grid.evaluate(
        (element, offset) =>
            new Promise<void>(resolve => {
                const content = element.firstElementChild as HTMLElement;
                let isScrolling = false;
                new MutationObserver((_, observer) => {
                    if (content.style.pointerEvents === 'none') {
                        isScrolling = true;
                    } else if (isScrolling) {
                        observer.disconnect();
                        resolve();
                    }
                }).observe(content, { attributeFilter: ['style'] });
                element.scrollTop = offset;
            }),
        SCROLL_OFFSET_PX,
    );
    await expect(grid).toHaveJSProperty('scrollTop', SCROLL_OFFSET_PX);

    // Click by coordinates: locator.click() may scroll the table before clicking
    const childButton = childFolder.getByRole('button');
    await expect(childButton).toBeInViewport();
    const { x, y, width, height } = await childButton.evaluate(element => element.getBoundingClientRect().toJSON());
    await page.mouse.click(x + width / 2, y + height / 2);

    await expect(page.getByTestId('bp-archive-breadcrumbs')).toContainText('Collection Child');
    await expect
        .poll(() =>
            grid.evaluate(element => ({
                overflows: element.scrollHeight > element.clientHeight,
                scrollTop: element.scrollTop,
            })),
        )
        .toEqual({ overflows: true, scrollTop: 0 });
});
