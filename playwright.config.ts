import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: './test/playwright',
    outputDir: 'reports/playwright/results',
    reporter: [
        ['list'],
        ['html', { outputFolder: 'reports/playwright/html', open: 'never' }],
        ['json', { outputFile: 'reports/playwright/results.json' }],
    ],
    forbidOnly: !!process.env.CI,
    fullyParallel: true,
    use: {
        baseURL: 'https://preview.test',
        browserName: 'chromium',
        offline: true,
        serviceWorkers: 'block',
        trace: 'retain-on-failure',
    },
});
