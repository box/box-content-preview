import path from 'node:path';
import { expect, test as base } from '@playwright/test';
import type { BoxFile, Preview } from '../../build/lib-types';

declare global {
    interface Window {
        preview: Preview;
    }
}

export interface PreviewFixture {
    /** Start without waiting for success, for tests that control conversion or expect an error. */
    start: (file: BoxFile, options?: Record<string, unknown>) => Promise<void>;
    show: (file: BoxFile, options?: Record<string, unknown>) => Promise<void>;
    metadataRequests: () => number;
}

export const test = base.extend<{ preview: PreviewFixture }>({
    context: async ({ context, baseURL }, use) => {
        const unexpected: string[] = [];
        const errors: Error[] = [];
        context.on('weberror', event => errors.push(event.error()));
        // Registered first so that individual specs can add more specific mock routes.
        await context.route('**/*', async route => {
            const request = route.request();
            const { origin, pathname } = new URL(request.url());
            if (origin === baseURL && request.method() === 'GET') {
                if (pathname === '/') {
                    return route.fulfill({ path: path.join(__dirname, 'index.html') });
                }
                if (/^\/(dev\/en-US|third-party|exif|standard_fonts|cmaps|wasm|iccs|pdfjs-images)\//.test(pathname)) {
                    return route.fulfill({ path: path.join(__dirname, '../../dist', pathname) });
                }
            }
            unexpected.push(`${request.method()} ${origin}${pathname}`);
            return route.abort('blockedbyclient');
        });
        await use(context);
        expect(errors, 'Uncaught browser errors').toEqual([]);
        expect(unexpected, 'Unexpected requests: add a local fixture before opening Preview').toEqual([]);
    },
    preview: async ({ baseURL, page }, use) => {
        let requests = 0;
        const start: PreviewFixture['start'] = async (file, options = {}) => {
            await page.route(
                url => url.origin === baseURL && url.pathname === `/2.0/files/${file.id}`,
                route => {
                    if (route.request().method() !== 'GET') {
                        return route.fallback();
                    }
                    requests += 1;
                    return route.fulfill({ json: file });
                },
            );
            await page.goto('/');
            await page.evaluate(
                ({ id, settings }) => {
                    // The SDK requires a non-empty placeholder for ID-based loads. No traffic leaves the browser.
                    window.preview.show(id, 'local-only', {
                        ...settings,
                        apiHost: window.location.origin,
                        container: '#preview',
                        disableEventLog: true,
                    });
                },
                { id: file.id, settings: options },
            );
        };
        await use({
            metadataRequests: () => requests,
            start,
            show: async (file, options) => {
                await start(file, options);
                // Error screens can also set bp-loaded.
                await expect(page.getByTestId('bp')).toHaveClass(/\bbp-loaded\b/, { timeout: 15_000 });
                await expect(page.locator('.bp-error')).toHaveCount(0);
            },
        });
    },
});

export { expect };
