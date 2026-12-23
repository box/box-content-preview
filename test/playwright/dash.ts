import path from 'node:path';
import type { Page } from '@playwright/test';

const dash = 'https://preview.test/representations/dash';

// Single-segment WebMs recorded locally with Chromium MediaRecorder: three seconds of
// solid navy canvas at 4 fps (VP9) and a silent AudioBuffer (Opus). Distinct roles let
// Shaka switch audio tracks even though both use the same silent recording.
function manifest(hasHD: boolean) {
    return `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT3S" minBufferTime="PT1S">
    <Period>
        <AdaptationSet mimeType="video/webm" codecs="vp9" frameRate="4">
            <SegmentTemplate duration="3" media="$RepresentationID$.webm"/>
            <Representation id="480p" width="854" height="480" bandwidth="250000"/>
            ${hasHD ? '<Representation id="1080p" width="1920" height="1080" bandwidth="2000000"/>' : ''}
        </AdaptationSet>
        <AdaptationSet mimeType="audio/webm" codecs="opus" lang="en">
            <Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>
            <SegmentTemplate duration="3" media="silence.webm"/>
            <Representation id="primary" bandwidth="32000"/>
        </AdaptationSet>
        <AdaptationSet mimeType="audio/webm" codecs="opus" lang="es">
            <Role schemeIdUri="urn:mpeg:dash:role:2011" value="alternate"/>
            <SegmentTemplate duration="3" media="silence.webm"/>
            <Representation id="alternate" bandwidth="32000"/>
        </AdaptationSet>
        <AdaptationSet mimeType="text/vtt" lang="en">
            <Representation id="english" bandwidth="256"><BaseURL>en.vtt</BaseURL></Representation>
        </AdaptationSet>
        <AdaptationSet mimeType="text/vtt" lang="es">
            <Representation id="spanish" bandwidth="256"><BaseURL>es.vtt</BaseURL></Representation>
        </AdaptationSet>
    </Period>
</MPD>`;
}

export async function mockDash(page: Page, hasHD: boolean) {
    const status = { state: 'success' };
    const webm = (name: string) => ({
        contentType: name === 'silence' ? 'audio/webm' : 'video/webm',
        path: path.join(__dirname, '../fixtures/dash', `${name}.webm`),
    });
    const subtitles = (caption: string) => ({
        contentType: 'text/vtt',
        body: `WEBVTT\n\n00:00:00.000 --> 00:00:03.000\n${caption}\n`,
    });
    const assets = {
        info: { json: { status } },
        'manifest.mpd': { contentType: 'application/dash+xml', body: manifest(hasHD) },
        '480p.webm': webm('480p'),
        ...(hasHD && { '1080p.webm': webm('1080p') }),
        'silence.webm': webm('silence'),
        'en.vtt': subtitles('Hello'),
        'es.vtt': subtitles('Hola'),
    };
    await Promise.all(
        Object.entries(assets).map(([name, response]) =>
            page.route(
                url => `${url.origin}${url.pathname}` === `${dash}/${name}`,
                route => (route.request().method() === 'GET' ? route.fulfill(response) : route.fallback()),
            ),
        ),
    );

    return {
        type: 'file',
        id: '123',
        name: 'video.mp4',
        extension: 'mp4',
        size: 10000,
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
        permissions: { can_download: true, can_preview: true, can_annotate: false },
        shared_link: null,
        watermark_info: { is_watermarked: false },
        authenticated_download_url: 'https://preview.test/download',
        is_download_available: true,
        representations: {
            entries: [
                {
                    representation: 'dash',
                    properties: {},
                    info: { url: `${dash}/info` },
                    status,
                    content: { url_template: `${dash}/{+asset_path}` },
                },
            ],
        },
    };
}
