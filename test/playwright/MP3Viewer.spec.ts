import type { Page } from '@playwright/test';
import { audioFile, mockAudio } from './audio';
import { expect, test } from './fixtures';

const audioV2 = {
    viewers: { MP3: { useReactControls: true } },
    features: { audioPlayerV2: { enabled: true } },
};

function playerAudio(page: Page) {
    // The waveform also creates an audio element. Only the player has the file title.
    return page.locator('audio').and(page.getByTitle(audioFile.name, { exact: true }));
}

async function expectPlaying(page: Page) {
    await expect(page.getByTestId('media-controls-wrapper-v2')).toBeVisible();
    await expect(page.getByTestId('bp-MP3ControlsV2-bar')).toBeVisible();
    await expect(page.getByTestId('bp-MP3ControlsV2-play-overlay')).toHaveCount(0);
    const audio = playerAudio(page);
    await expect(audio).toHaveJSProperty('paused', false);
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0);
}

async function startPlayback(page: Page) {
    // The overlay can appear before the viewer has attached the audio blob.
    const audio = playerAudio(page);
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.readyState >= el.HAVE_FUTURE_DATA)).toBe(true);
    await page.getByTestId('bp-MP3ControlsV2-play-overlay').click();
    await expectPlaying(page);
}

async function openSettings(page: Page) {
    await page.getByTitle('Settings', { exact: true }).click();
    await expect(page.getByTestId('bp-settings-flyout')).toBeVisible();
}

async function enableSetting(page: Page, name: 'autoplay' | 'play-next') {
    await openSettings(page);
    const setting = page.getByTestId(`bp-media-settings-${name}`);
    await expect(setting).toContainText('Disabled');
    await setting.click();
    await page.getByRole('menuitemradio', { name: 'Enabled', exact: true }).click();
    await expect(setting).toContainText('Enabled');
}

test.describe('MP3 viewer v2', () => {
    test.beforeEach(async ({ page, preview }) => {
        await mockAudio(page);
        await preview.show(audioFile, audioV2);
    });

    test('starts playback from the overlay and activates the waveform', async ({ page }) => {
        await expect(page.locator('.bp-media--v2')).toBeVisible();
        await expect(page.getByTestId('media-controls-wrapper-v2')).toBeVisible();
        const waveform = page.getByTestId('bp-waveform-view');
        await expect(waveform).toBeVisible();
        await expect(waveform).toContainClass('bp-WaveformView--inert');
        await expect(page.getByTestId('bp-MP3ControlsV2-play-overlay')).toBeVisible();

        await startPlayback(page);
        await expect(waveform).not.toContainClass('bp-WaveformView--inert');
    });

    test('starts on open after enabling Autoplay', async ({ page, preview }) => {
        await startPlayback(page);
        await page.getByTitle('Mute', { exact: true }).click();
        await enableSetting(page, 'autoplay');

        await preview.show(audioFile, audioV2);
        await expectPlaying(page);
    });

    test('emits mediaEndPlayNext when playback finishes with Play next enabled', async ({ page }) => {
        await startPlayback(page);
        await enableSetting(page, 'play-next');
        await page.getByTitle('Settings', { exact: true }).click();

        await playerAudio(page).evaluate(async (audio: HTMLAudioElement) => {
            const ended = Promise.withResolvers<void>();
            const next = Promise.withResolvers<void>();
            audio.addEventListener('ended', () => ended.resolve(), { once: true });
            window.preview.once('mediaEndPlayNext', () => next.resolve());
            // Seek close to the end and let Chromium finish playback naturally.
            audio.currentTime = audio.duration - 0.25;
            await audio.play();
            await Promise.all([ended.promise, next.promise]);
        });
    });

    test('keeps Play next enabled and Autoplay disabled across a page reload', async ({ page, preview }) => {
        await startPlayback(page);
        await enableSetting(page, 'play-next');

        await preview.show(audioFile, audioV2);
        await startPlayback(page);
        await openSettings(page);
        await expect(page.getByTestId('bp-media-settings-play-next')).toContainText('Enabled');
        await expect(page.getByTestId('bp-media-settings-autoplay')).toContainText('Disabled');
    });
});
