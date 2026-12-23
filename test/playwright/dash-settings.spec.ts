import type { Page } from '@playwright/test';
import { mockDash } from './dash';
import { expect, test as base } from './fixtures';

const test = base.extend<{ hasHD: boolean }>({ hasHD: true });

const settings = (page: Page) => page.getByTitle('Settings', { exact: true });
const flyout = (page: Page) => page.getByTestId('bp-settings-flyout');
const subtitles = (page: Page) => page.getByTestId('bp-media-settings-subtitles');
const cc = (page: Page) => page.getByTitle('Subtitles/Closed Captions', { exact: true });

async function selectSetting(page: Page, item: string, current: string, label: string, next: string) {
    const row = page.getByTestId(`bp-media-settings-${item}`);
    await expect(row).toContainText(current);
    await row.click();
    await expect(flyout(page).getByRole('menuitem', { name: label, exact: true })).toBeVisible();
    await flyout(page).getByRole('menuitemradio', { name: next }).click();
    await expect(row).toBeVisible();
    await expect(row).toContainText(next);
}

for (const useReactControls of [false, true]) {
    test.describe(`DASH settings with ${useReactControls ? 'React' : 'legacy'} controls`, () => {
        test.beforeEach(async ({ page, preview, hasHD }) => {
            await preview.show(await mockDash(page, hasHD), {
                viewers: { Dash: { useReactControls } },
                features: { videoAnnotations: { enabled: true } },
                showAnnotations: true,
                showAnnotationsControls: true,
                showAnnotationsDrawingCreate: true,
            });
            await expect(page.getByTestId('bp')).toHaveClass(/\bbp-loaded\b/);
            await page.getByTestId('bp').hover();
            await expect(page.getByTestId('media-controls-wrapper')).toBeVisible();
            await settings(page).click();
            await expect(flyout(page)).toBeVisible();
        });

        for (const close of ['Settings', 'outside the menu']) {
            test(`shows the defaults and closes by clicking ${close}`, async ({ page }) => {
                await expect(page.getByTestId('bp-media-settings-autoplay')).toContainText('Disabled');
                await expect(page.getByTestId('bp-media-settings-speed')).toContainText('Normal');
                if (close === 'Settings') {
                    await settings(page).click();
                } else {
                    await page.getByTestId('bp').click();
                }
                await expect(flyout(page)).toBeHidden();
            });
        }

        test('enables autoplay', async ({ page }) => {
            await selectSetting(page, 'autoplay', 'Disabled', 'Autoplay', 'Enabled');
        });

        test('changes playback speed', async ({ page }) => {
            await selectSetting(page, 'speed', 'Normal', 'Speed', '0.5');
            await expect(page.locator('video')).toHaveJSProperty('playbackRate', 0.5);
        });

        async function expectNoHD(page: Page) {
            const badge = page.getByTestId('bp-media-controls-hd');
            if (useReactControls) {
                await expect(badge).toHaveCount(0);
            } else {
                await expect(badge).toBeAttached();
                await expect(badge).toBeHidden();
            }
        }

        test('switches quality from Auto to 1080p and then 480p', async ({ page }) => {
            await selectSetting(page, 'quality', 'Auto', 'Quality', '1080p');
            await expect(page.getByTestId('bp-media-controls-hd')).toBeVisible();
            await selectSetting(page, 'quality', '1080p', 'Quality', '480p');
            await expectNoHD(page);
        });

        test.describe('SD only', () => {
            test.use({ hasHD: false });

            test('keeps the quality submenu disabled', async ({ page }) => {
                const quality = page.getByTestId('bp-media-settings-quality');
                await expect(quality).toContainText(useReactControls ? '480p' : 'Auto');
                if (useReactControls) {
                    await expect(quality).toBeDisabled();
                } else {
                    await expect(quality).toHaveCSS('pointer-events', 'none');
                }
                await quality.click({ force: true });
                await expect(quality).toBeVisible();
                await expect(flyout(page).getByRole('menuitemradio', { name: '1080p' })).toBeHidden();
                await expectNoHD(page);
            });
        });

        test('switches audio tracks', async ({ page }) => {
            await selectSetting(page, 'audiotracks', 'Track 1', 'Audio', 'Track 2');
        });

        test('switches subtitle language', async ({ page }) => {
            await selectSetting(page, 'subtitles', 'English', 'Subtitles/CC', 'Spanish');
        });

        for (const control of ['CC button', 'settings menu']) {
            test(`turns subtitles off with the ${control} and restores English with CC`, async ({ page }) => {
                await expect(cc(page)).toBeVisible();
                await expect(cc(page)).toHaveAttribute('aria-pressed', 'true');
                await expect(subtitles(page)).toContainText('English');
                if (control === 'CC button') {
                    await cc(page).click();
                    await expect(cc(page)).toHaveAttribute('aria-pressed', 'false');
                    await settings(page).click();
                } else {
                    await selectSetting(page, 'subtitles', 'English', 'Subtitles/CC', 'Off');
                }
                await expect(subtitles(page)).toContainText('Off');
                await expect(cc(page)).toBeVisible();
                await expect(cc(page)).toHaveAttribute('aria-pressed', 'false');
                await cc(page).click();
                await expect(cc(page)).toHaveAttribute('aria-pressed', 'true');
                await settings(page).click();
                await expect(subtitles(page)).toContainText('English');
            });
        }
    });
}
