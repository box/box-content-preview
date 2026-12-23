import type { Page } from '@playwright/test';

// A silent MPEG-2 Layer III frame: 8 kbps, 16 kHz mono, 576 samples (36 ms).
// Repeat it for 10.8 seconds of playable audio without an encoder or a binary fixture.
const frame = Buffer.alloc(36);
frame.set([0xff, 0xf3, 0x18, 0xc0]);
const mp3 = Buffer.alloc(300 * frame.length, frame);
const download = 'https://preview.test/download/audio.mp3';

export const audioFile = {
    type: 'file',
    id: '123',
    name: 'audio.mp3',
    extension: 'mp3',
    size: mp3.length,
    sha1: 'abc123',
    file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
    permissions: { can_preview: true, can_download: true },
    shared_link: null,
    watermark_info: { is_watermarked: false },
    authenticated_download_url: download,
    is_download_available: true,
    representations: { entries: [] },
};

export async function mockAudio(page: Page) {
    await page.route(`${download}?*`, route => {
        if (route.request().method() !== 'GET') {
            return route.fallback();
        }
        return route.fulfill({ body: mp3, contentType: 'audio/mpeg' });
    });
}
