import React from 'react';
import AnnotationControlsFSM, { AnnotationMode, AnnotationState } from '../../../AnnotationControlsFSM';
import BaseViewer from '../../BaseViewer';
import Browser from '../../../Browser';
import ControlsRoot from '../../controls/controls-root';
import ImageControls from '../ImageControls';
import ImageControlsV2 from '../ImageControlsV2';
import ImageViewer from '../ImageViewer';
import {
    ANNOTATOR_EVENT,
    CLASS_ANNOTATIONS_IMAGE_FTUX_CURSOR_SEEN,
    IMAGE_FTUX_CURSOR_SEEN_KEY,
} from '../../../constants';
import { FIRST_RENDER_METRIC, LOAD_METRIC, VIEWER_EVENT } from '../../../events';
import Timer from '../../../Timer';
import { holdImage, revealImage } from '../imageNavigationTransition';

jest.mock('../../controls/controls-root');
jest.mock('../imageNavigationTransition');

const imageUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAAKQWlDQ1BJQ0MgUHJvZmlsZQAASA2dlndUU9kWh8+9N73QEiIgJfQaegkg0jtIFQRRiUmAUAKGhCZ2RAVGFBEpVmRUwAFHhyJjRRQLg4Ji1wnyEFDGwVFEReXdjGsJ7601896a/cdZ39nnt9fZZ+9917oAUPyCBMJ0WAGANKFYFO7rwVwSE8vE9wIYEAEOWAHA4WZmBEf4RALU/L09mZmoSMaz9u4ugGS72yy/UCZz1v9/kSI3QyQGAApF1TY8fiYX5QKUU7PFGTL/BMr0lSkyhjEyFqEJoqwi48SvbPan5iu7yZiXJuShGlnOGbw0noy7UN6aJeGjjAShXJgl4GejfAdlvVRJmgDl9yjT0/icTAAwFJlfzOcmoWyJMkUUGe6J8gIACJTEObxyDov5OWieAHimZ+SKBIlJYqYR15hp5ejIZvrxs1P5YjErlMNN4Yh4TM/0tAyOMBeAr2+WRQElWW2ZaJHtrRzt7VnW5mj5v9nfHn5T/T3IevtV8Sbsz55BjJ5Z32zsrC+9FgD2JFqbHbO+lVUAtG0GQOXhrE/vIADyBQC03pzzHoZsXpLE4gwnC4vs7GxzAZ9rLivoN/ufgm/Kv4Y595nL7vtWO6YXP4EjSRUzZUXlpqemS0TMzAwOl89k/fcQ/+PAOWnNycMsnJ/AF/GF6FVR6JQJhIlou4U8gViQLmQKhH/V4X8YNicHGX6daxRodV8AfYU5ULhJB8hvPQBDIwMkbj96An3rWxAxCsi+vGitka9zjzJ6/uf6Hwtcim7hTEEiU+b2DI9kciWiLBmj34RswQISkAd0oAo0gS4wAixgDRyAM3AD3iAAhIBIEAOWAy5IAmlABLJBPtgACkEx2AF2g2pwANSBetAEToI2cAZcBFfADXALDIBHQAqGwUswAd6BaQiC8BAVokGqkBakD5lC1hAbWgh5Q0FQOBQDxUOJkBCSQPnQJqgYKoOqoUNQPfQjdBq6CF2D+qAH0CA0Bv0BfYQRmALTYQ3YALaA2bA7HAhHwsvgRHgVnAcXwNvhSrgWPg63whfhG/AALIVfwpMIQMgIA9FGWAgb8URCkFgkAREha5EipAKpRZqQDqQbuY1IkXHkAwaHoWGYGBbGGeOHWYzhYlZh1mJKMNWYY5hWTBfmNmYQM4H5gqVi1bGmWCesP3YJNhGbjS3EVmCPYFuwl7ED2GHsOxwOx8AZ4hxwfrgYXDJuNa4Etw/XjLuA68MN4SbxeLwq3hTvgg/Bc/BifCG+Cn8cfx7fjx/GvyeQCVoEa4IPIZYgJGwkVBAaCOcI/YQRwjRRgahPdCKGEHnEXGIpsY7YQbxJHCZOkxRJhiQXUiQpmbSBVElqIl0mPSa9IZPJOmRHchhZQF5PriSfIF8lD5I/UJQoJhRPShxFQtlOOUq5QHlAeUOlUg2obtRYqpi6nVpPvUR9Sn0vR5Mzl/OX48mtk6uRa5Xrl3slT5TXl3eXXy6fJ18hf0r+pvy4AlHBQMFTgaOwVqFG4bTCPYVJRZqilWKIYppiiWKD4jXFUSW8koGStxJPqUDpsNIlpSEaQtOledK4tE20Otpl2jAdRzek+9OT6cX0H+i99AllJWVb5SjlHOUa5bPKUgbCMGD4M1IZpYyTjLuMj/M05rnP48/bNq9pXv+8KZX5Km4qfJUilWaVAZWPqkxVb9UU1Z2qbapP1DBqJmphatlq+9Uuq43Pp893ns+dXzT/5PyH6rC6iXq4+mr1w+o96pMamhq+GhkaVRqXNMY1GZpumsma5ZrnNMe0aFoLtQRa5VrntV4wlZnuzFRmJbOLOaGtru2nLdE+pN2rPa1jqLNYZ6NOs84TXZIuWzdBt1y3U3dCT0svWC9fr1HvoT5Rn62fpL9Hv1t/ysDQINpgi0GbwaihiqG/YZ5ho+FjI6qRq9Eqo1qjO8Y4Y7ZxivE+41smsImdSZJJjclNU9jU3lRgus+0zwxr5mgmNKs1u8eisNxZWaxG1qA5wzzIfKN5m/krCz2LWIudFt0WXyztLFMt6ywfWSlZBVhttOqw+sPaxJprXWN9x4Zq42Ozzqbd5rWtqS3fdr/tfTuaXbDdFrtOu8/2DvYi+yb7MQc9h3iHvQ732HR2KLuEfdUR6+jhuM7xjOMHJ3snsdNJp9+dWc4pzg3OowsMF/AX1C0YctFx4bgccpEuZC6MX3hwodRV25XjWuv6zE3Xjed2xG3E3dg92f24+ysPSw+RR4vHlKeT5xrPC16Il69XkVevt5L3Yu9q76c+Oj6JPo0+E752vqt9L/hh/QL9dvrd89fw5/rX+08EOASsCegKpARGBFYHPgsyCRIFdQTDwQHBu4IfL9JfJFzUFgJC/EN2hTwJNQxdFfpzGC4sNKwm7Hm4VXh+eHcELWJFREPEu0iPyNLIR4uNFksWd0bJR8VF1UdNRXtFl0VLl1gsWbPkRoxajCCmPRYfGxV7JHZyqffS3UuH4+ziCuPuLjNclrPs2nK15anLz66QX8FZcSoeGx8d3xD/iRPCqeVMrvRfuXflBNeTu4f7kufGK+eN8V34ZfyRBJeEsoTRRJfEXYljSa5JFUnjAk9BteB1sl/ygeSplJCUoykzqdGpzWmEtPi000IlYYqwK10zPSe9L8M0ozBDuspp1e5VE6JA0ZFMKHNZZruYjv5M9UiMJJslg1kLs2qy3mdHZZ/KUcwR5vTkmuRuyx3J88n7fjVmNXd1Z752/ob8wTXuaw6thdauXNu5Tnddwbrh9b7rj20gbUjZ8MtGy41lG99uit7UUaBRsL5gaLPv5sZCuUJR4b0tzlsObMVsFWzt3WazrWrblyJe0fViy+KK4k8l3JLr31l9V/ndzPaE7b2l9qX7d+B2CHfc3em681iZYlle2dCu4F2t5czyovK3u1fsvlZhW3FgD2mPZI+0MqiyvUqvakfVp+qk6oEaj5rmvep7t+2d2sfb17/fbX/TAY0DxQc+HhQcvH/I91BrrUFtxWHc4azDz+ui6rq/Z39ff0TtSPGRz0eFR6XHwo911TvU1zeoN5Q2wo2SxrHjccdv/eD1Q3sTq+lQM6O5+AQ4ITnx4sf4H++eDDzZeYp9qukn/Z/2ttBailqh1tzWibakNml7THvf6YDTnR3OHS0/m/989Iz2mZqzymdLz5HOFZybOZ93fvJCxoXxi4kXhzpXdD66tOTSna6wrt7LgZevXvG5cqnbvfv8VZerZ645XTt9nX297Yb9jdYeu56WX+x+aem172296XCz/ZbjrY6+BX3n+l37L972un3ljv+dGwOLBvruLr57/17cPel93v3RB6kPXj/Mejj9aP1j7OOiJwpPKp6qP6391fjXZqm99Oyg12DPs4hnj4a4Qy//lfmvT8MFz6nPK0a0RupHrUfPjPmM3Xqx9MXwy4yX0+OFvyn+tveV0auffnf7vWdiycTwa9HrmT9K3qi+OfrW9m3nZOjk03dp76anit6rvj/2gf2h+2P0x5Hp7E/4T5WfjT93fAn88ngmbWbm3/eE8/syOll+AAAA4klEQVQoFWNkQABG7QlvU/7/Z0xmYGTQBgv/Z7jKyPh/7tUC4TlA/n+QGCOI0Ox/LcnIwLKEkZHBCcRHB///M+z7z/An5nqh6HMmoCRQHapiN1VWhlZXLrg+kEEgNSC1LCBnABkoJvOyMTKIcoMtR9EEUsuo1f/uBCMjozlcBg/j////J5ngHkRS6KrCylDvxIkkAmUCAwPkBwygIszE4KDEiiEOEmACBtZVrDLYBIFqmUDhjE0OmxhILSgogB5/vwdXHMA0guLiWqGgC8gPQPafGJAATBKdhkUcSC1yYBOVNAAVx0qxuz8xqgAAAABJRU5ErkJggg==';
let image;
let stubs = {};
let containerEl;

describe('lib/viewers/image/ImageViewer', () => {
    const setupFunc = BaseViewer.prototype.setup;

    beforeEach(() => {
        fixture.load('viewers/image/__tests__/ImageViewer-test.html');
        containerEl = document.querySelector('.container');
        image = new ImageViewer({
            container: containerEl,
            file: {
                id: '1',
                name: 'tales.png',
                file_version: {
                    id: '1',
                },
            },
            viewer: {
                NAME: 'Image',
                ASSET: '1.png',
            },
            representation: {
                content: {
                    url_template: 'foo',
                },
            },
        });

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
        image.containerEl = containerEl;
        image.options.enableAnnotationsImageDiscoverability = false;
        image.cache = {
            get: jest.fn(),
            set: jest.fn(),
        };
        image.setup();
    });

    afterEach(() => {
        fixture.cleanup();

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (image && typeof image.destroy === 'function') {
            image.destroy();
        }
        image = null;
        stubs = {};
    });

    describe('destroy()', () => {
        test.each`
            enableAnnotationsImageDiscoverability | numberOfCalls
            ${true}                               | ${1}
            ${false}                              | ${0}
        `(
            'should call removeListener $numberOfCalls times if enableAnnotationsImageDiscoverability is $enableAnnotationsImageDiscoverability',
            ({ enableAnnotationsImageDiscoverability, numberOfCalls }) => {
                image.options.enableAnnotationsImageDiscoverability = enableAnnotationsImageDiscoverability;
                jest.spyOn(image, 'removeListener');

                image.destroy();

                expect(image.removeListener).toBeCalledTimes(numberOfCalls);
            },
        );

        test('should revoke blob URL on destroy', () => {
            const revokeObjectURL = jest.spyOn(URL, 'revokeObjectURL');
            image.imageEl.src = 'blob:http://localhost/fake-blob-url';

            image.destroy();

            expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/fake-blob-url');
        });

        test('should not revoke non-blob URL on destroy', () => {
            const revokeObjectURL = jest.spyOn(URL, 'revokeObjectURL');
            image.imageEl.src = 'https://example.com/image.jpg';

            image.destroy();

            expect(revokeObjectURL).not.toHaveBeenCalled();
        });

        describe('with the navigation transition', () => {
            beforeEach(() => {
                jest.spyOn(image, 'featureEnabled').mockImplementation(
                    feature => feature === 'imageNavigationTransition.enabled',
                );
                image.rootEl = { parentElement: { parentElement: containerEl } };
                image.imageEl.src = 'blob:http://localhost/fake-blob-url';
            });

            test('should hand the image to the transition, which then revokes its blob URL', () => {
                const revokeObjectURL = jest.spyOn(URL, 'revokeObjectURL');
                const { imageEl, wrapperEl } = image;
                holdImage.mockReturnValue(true);

                image.destroy();

                expect(holdImage).toHaveBeenCalledWith({
                    fileId: '1',
                    hostEl: containerEl,
                    imageEl,
                    isRotated: false,
                    viewerEl: wrapperEl,
                });
                expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:http://localhost/fake-blob-url');
            });

            test('should revoke the blob URL when the transition does not take the image', () => {
                const revokeObjectURL = jest.spyOn(URL, 'revokeObjectURL');
                holdImage.mockReturnValue(false);

                image.destroy();

                expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/fake-blob-url');
            });

            test.each`
                angle   | isRotated
                ${90}   | ${true}
                ${180}  | ${true}
                ${-90}  | ${true}
                ${-360} | ${false}
            `(
                'should tell the transition the image is rotated $isRotated at $angle degrees',
                ({ angle, isRotated }) => {
                    image.currentRotationAngle = angle;

                    image.destroy();

                    expect(holdImage).toHaveBeenCalledWith(expect.objectContaining({ isRotated }));
                },
            );
        });
    });

    describe('setup()', () => {
        test('should set up layout', () => {
            expect(image.wrapperEl).toHaveClass('bp-image');
            expect(image.imageEl).toHaveClass('bp-is-invisible');
            expect(image.imageEl).toHaveAttribute('alt', 'tales.png');
        });

        test.each`
            enableAnnotationsImageDiscoverability | numberOfCalls
            ${true}                               | ${1}
            ${false}                              | ${0}
        `(
            'should call addListener $numberOfCalls times if enableAnnotationsImageDiscoverability is $enableAnnotationsImageDiscoverability',
            ({ enableAnnotationsImageDiscoverability, numberOfCalls }) => {
                image.options.enableAnnotationsImageDiscoverability = enableAnnotationsImageDiscoverability;
                jest.spyOn(image, 'addListener');

                image.setup();

                expect(image.addListener).toBeCalledTimes(numberOfCalls);
            },
        );
    });

    describe('isNavigationTransitionEnabled()', () => {
        test.each([true, false])('should return the feature state (%s)', enabled => {
            image.options.features = { imageNavigationTransition: { enabled } };

            expect(image.isNavigationTransitionEnabled()).toBe(enabled);
        });

        test('should return false without the feature', () => {
            image.options.features = {};

            expect(image.isNavigationTransitionEnabled()).toBe(false);
        });
    });

    describe('load()', () => {
        test('should fetch the image as a blob URL and load it', () => {
            const blobUrl = 'blob:http://example.com/blob-id';
            jest.spyOn(image, 'createContentUrlV2').mockReturnValue('https://example.com/image.jpg');
            jest.spyOn(image, 'fetchContentAsBlobUrl').mockReturnValue(Promise.resolve(blobUrl));
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            stubs.bind = jest.spyOn(image, 'bindDOMListeners');

            return image.load().then(() => {
                expect(image.bindDOMListeners).toBeCalled();
                expect(image.createContentUrlV2).toHaveBeenCalledWith('foo', '1.png');
                expect(image.fetchContentAsBlobUrl).toHaveBeenCalledWith('https://example.com/image.jpg');
                expect(image.imageEl.src).toBe(blobUrl);
            });
        });

        test('should invoke startLoadTimer()', () => {
            jest.spyOn(image, 'startLoadTimer');
            jest.spyOn(image, 'createContentUrlV2').mockReturnValue(imageUrl);
            jest.spyOn(image, 'fetchContentAsBlobUrl').mockReturnValue(Promise.resolve(imageUrl));
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });

            return image.load().then(() => {
                expect(image.startLoadTimer).toBeCalled();
            });
        });

        test('should leave finishLoading to the load event even if the image is already complete', async () => {
            jest.spyOn(image, 'createContentUrlV2').mockReturnValue('https://example.com/image.jpg');
            jest.spyOn(image, 'fetchContentAsBlobUrl').mockResolvedValue('blob:2048');
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(image, 'finishLoading').mockImplementation();
            Object.defineProperty(image.imageEl, 'complete', { value: true });

            await image.load();
            expect(image.finishLoading).not.toHaveBeenCalled();

            image.imageEl.dispatchEvent(new Event('load'));
            expect(image.finishLoading).toHaveBeenCalledTimes(1);
        });

        test('should revoke the blob URL if destroyed before the fetch resolves', () => {
            const blobUrl = 'blob:http://example.com/blob-id';
            jest.spyOn(image, 'createContentUrlV2').mockReturnValue('https://example.com/image.jpg');
            jest.spyOn(image, 'fetchContentAsBlobUrl').mockReturnValue(Promise.resolve(blobUrl));
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(image, 'isDestroyed').mockReturnValue(true);
            jest.spyOn(URL, 'revokeObjectURL');

            return image.load().then(() => {
                expect(URL.revokeObjectURL).toHaveBeenCalledWith(blobUrl);
                expect(image.imageEl.src).not.toBe(blobUrl);
            });
        });
    });

    describe('load() while the image rep converts', () => {
        const repTemplate = 'https://dl.example.com/representations/jpg_2048x2048/content/{+asset_path}';
        const placeholderUrl = 'https://dl.example.com/representations/jpg_320x320/content/{+asset_path}';
        const flushPromises = () =>
            new Promise(resolve => {
                setTimeout(resolve, 0);
            });
        let resolveRep;

        beforeEach(() => {
            // BaseViewer.setup is stubbed, so the load timeout would otherwise fire on the next tick.
            image.loadTimeout = 60000;
            image.options.representation = { content: { url_template: repTemplate }, status: { state: 'pending' } };
            jest.spyOn(image, 'featureEnabled').mockImplementation(
                feature => feature === 'imageConversionPlaceholder.enabled',
            );
            jest.spyOn(image, 'createContentUrlV2').mockImplementation(template => template);
            jest.spyOn(image, 'getRepStatus').mockReturnValue({
                getPromise: () =>
                    new Promise(resolve => {
                        resolveRep = resolve;
                    }),
            });
            jest.spyOn(image, 'emit');
        });

        test('should wait for the image rep as before when the feature is off', () => {
            image.featureEnabled.mockReturnValue(false);
            jest.spyOn(image, 'fetchDecodedImage');

            image.load();

            expect(image.getRepStatus).toHaveBeenCalledWith();
            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
        });

        test.each(['success', 'error'])('should wait for the image rep as before when its state is %s', state => {
            image.options.representation.status.state = state;
            jest.spyOn(image, 'fetchDecodedImage');

            image.load();

            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
        });

        test('should show the 320 first when the image rep is ready and imageProgressiveLoad is on', async () => {
            image.options.representation.status.state = 'success';
            image.featureEnabled.mockImplementation(feature => feature === 'imageProgressiveLoad.enabled');
            jest.spyOn(image, 'fetchDecodedImage').mockResolvedValue({ blobUrl: 'blob:320', height: 240, width: 320 });

            await image.load();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
            expect(image.imageEl.src).toBe('blob:320');
        });

        test('should leave finishLoading to the load event when the decoded 320 is already complete', async () => {
            image.options.representation.status.state = 'success';
            image.featureEnabled.mockImplementation(feature => feature === 'imageProgressiveLoad.enabled');
            jest.spyOn(image, 'fetchDecodedImage').mockResolvedValue({ blobUrl: 'blob:320', height: 240, width: 320 });
            jest.spyOn(image, 'finishLoading').mockImplementation();
            Object.defineProperty(image.imageEl, 'complete', { value: true });

            await image.load();
            expect(image.finishLoading).not.toHaveBeenCalled();

            image.imageEl.dispatchEvent(new Event('load'));
            expect(image.finishLoading).toHaveBeenCalledTimes(1);
        });

        test.each([
            ['not zoom a 320 smaller than 320px, which is the full image size', true, 200, 150, 5000000, 200],
            ['zoom a full-size 320 to 920px without a file size', true, 320, 240, undefined, 920],
            ['zoom a full-size 320 to the size estimated from the file size', true, 320, 240, 60000, 400],
            ['zoom a full-size 320 of a large file to at most 920px', true, 320, 240, 5000000, 920],
            ['not shrink a full-size 320 of a small file below 320px', true, 320, 240, 10000, 320],
            [
                'zoom a 320 smaller than 320px to 920px, as before, when only imageConversionPlaceholder is on',
                false,
                200,
                150,
                5000000,
                920,
            ],
        ])('should %s', async (_, isProgressiveLoad, width, height, fileSize, displaySizeCap) => {
            if (isProgressiveLoad) {
                image.featureEnabled.mockImplementation(feature => feature === 'imageProgressiveLoad.enabled');
            }
            image.options.file.size = fileSize;
            jest.spyOn(image, 'fetchDecodedImage').mockResolvedValue({ blobUrl: 'blob:320', height, width });

            await image.load();

            expect(image.imageEl.src).toBe('blob:320');
            expect(image.displaySizeCap).toBe(displaySizeCap);
        });

        test('should show the rep error without a placeholder when imageProgressiveLoad is on', async () => {
            const error = new Error('conversion failed');
            image.options.representation.status.state = 'error';
            image.featureEnabled.mockImplementation(feature => feature === 'imageProgressiveLoad.enabled');
            image.getRepStatus.mockReturnValue({ getPromise: () => Promise.reject(error) });
            jest.spyOn(image, 'fetchDecodedImage');
            jest.spyOn(image, 'handleAssetError').mockImplementation();

            await image.load();

            expect(image.getRepStatus).toHaveBeenCalledWith();
            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
            expect(image.emit).not.toHaveBeenCalledWith(VIEWER_EVENT.conversionPending);
            expect(image.handleAssetError).toHaveBeenCalledWith(error);
        });

        test('should show the 320 without telling the host the rep is converting', async () => {
            jest.spyOn(image, 'fetchDecodedImage').mockResolvedValue({ blobUrl: 'blob:320', height: 240, width: 320 });

            await image.load();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
            expect(image.getRepStatus).toHaveBeenCalledWith(image.options.representation);
            expect(image.imageEl.src).toBe('blob:320');
            expect(image.displaySizeCap).toBe(920);
            expect(image.emit).not.toHaveBeenCalledWith(VIEWER_EVENT.conversionPending);
        });

        test('should swap in the image rep once it is ready', async () => {
            const fullImage = { blobUrl: 'blob:2048', height: 1536, width: 2048 };
            jest.spyOn(image, 'fetchDecodedImage')
                .mockResolvedValueOnce({ blobUrl: 'blob:320', height: 240, width: 320 })
                .mockResolvedValueOnce(fullImage);
            jest.spyOn(image, 'waitForViewerLoad').mockResolvedValue();
            jest.spyOn(image, 'swapInFullImage').mockImplementation();

            await image.load();
            expect(image.swapInFullImage).not.toHaveBeenCalled();

            resolveRep();
            await flushPromises();

            expect(image.fetchDecodedImage).toHaveBeenLastCalledWith(repTemplate);
            expect(image.swapInFullImage).toHaveBeenCalledWith(fullImage);
        });

        test('should revoke the image rep if destroyed while waiting for the viewer to load', async () => {
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            jest.spyOn(image, 'fetchDecodedImage')
                .mockResolvedValueOnce({ blobUrl: 'blob:320', height: 240, width: 320 })
                .mockResolvedValueOnce({ blobUrl: 'blob:2048', height: 1536, width: 2048 });
            jest.spyOn(image, 'waitForViewerLoad').mockReturnValue(new Promise(() => {}));
            jest.spyOn(image, 'swapInFullImage');

            await image.load();
            resolveRep();
            await flushPromises();
            image.destroy();

            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2048');
            expect(image.swapInFullImage).not.toHaveBeenCalled();
        });

        test('should revoke the image rep if destroyed before it finishes decoding', async () => {
            let resolveFullImage;
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            jest.spyOn(image, 'fetchDecodedImage')
                .mockResolvedValueOnce({ blobUrl: 'blob:320', height: 240, width: 320 })
                .mockReturnValueOnce(
                    new Promise(resolve => {
                        resolveFullImage = resolve;
                    }),
                );
            jest.spyOn(image, 'waitForViewerLoad');

            await image.load();
            resolveRep();
            await flushPromises();
            image.destroy();
            resolveFullImage({ blobUrl: 'blob:2048', height: 1536, width: 2048 });
            await flushPromises();

            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2048');
            expect(image.waitForViewerLoad).not.toHaveBeenCalled();
        });

        test('should show the loading indicator and wait for the image rep when the 320 is unavailable', async () => {
            jest.spyOn(image, 'fetchDecodedImage').mockRejectedValue(new Error('not an image'));
            jest.spyOn(image, 'loadContent').mockResolvedValue();

            const loading = image.load();
            await flushPromises();

            expect(image.emit).toHaveBeenCalledWith(VIEWER_EVENT.conversionPending);
            expect(image.loadContent).not.toHaveBeenCalled();

            resolveRep();
            await loading;

            expect(image.loadContent).toHaveBeenCalledWith(repTemplate);
            expect(image.displaySizeCap).toBeUndefined();
        });
    });

    describe('load() when the host preloaded the image rep', () => {
        const repTemplate = 'https://dl.example.com/representations/png_paged_2048x2048/content/{+asset_path}';
        const placeholderUrl = 'https://dl.example.com/representations/jpg_320x320/content/{+asset_path}';
        const flushPromises = () =>
            new Promise(resolve => {
                setTimeout(resolve, 0);
            });
        const markPreloaded = (options = {}) => {
            image.options.fileOptions = { 1: { isImageRepPreloaded: true, ...options } };
        };
        let fullImage;

        beforeEach(() => {
            image.loadTimeout = 60000;
            image.options.file.extension = 'png';
            image.options.representation = { content: { url_template: repTemplate }, status: { state: 'success' } };
            fullImage = { blobUrl: 'blob:2048', height: 1536, width: 2048 };
            jest.spyOn(image, 'featureEnabled').mockImplementation(
                feature => feature === 'imageProgressiveLoad.enabled',
            );
            jest.spyOn(image, 'createContentUrlV2').mockImplementation(template => template);
            jest.spyOn(image, 'isRepresentationReady').mockReturnValue(true);
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(image, 'fetchDecodedImage').mockImplementation(url =>
                Promise.resolve(url === placeholderUrl ? { blobUrl: 'blob:320', height: 240, width: 320 } : fullImage),
            );
            jest.spyOn(image, 'waitForViewerLoad').mockReturnValue(new Promise(() => {}));
        });

        test('should show the image rep without the 320, capped at 920', async () => {
            markPreloaded();

            await image.load();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(repTemplate);
            expect(image.fetchDecodedImage).not.toHaveBeenCalledWith(placeholderUrl);
            expect(image.imageEl.src).toBe('blob:2048');
            expect(image.displaySizeCap).toBe(920);
        });

        test('should not zoom an image rep smaller than 920px past its own size', async () => {
            fullImage = { blobUrl: 'blob:2048', height: 450, width: 600 };
            markPreloaded();

            await image.load();

            expect(image.imageEl.src).toBe('blob:2048');
            expect(image.displaySizeCap).toBe(600);
        });

        test('should load with the 320 as usual when the image rep fails to load', async () => {
            markPreloaded();
            image.fetchDecodedImage.mockRejectedValueOnce(new Error('offline'));
            jest.spyOn(image, 'handleAssetError').mockImplementation();

            await image.load();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
            expect(image.imageEl.src).toBe('blob:320');
            expect(image.handleAssetError).not.toHaveBeenCalled();
        });

        test('should not load with the 320 if destroyed before the image rep fails to load', async () => {
            let rejectFullImage;
            markPreloaded();
            image.fetchDecodedImage.mockReturnValueOnce(
                new Promise((resolve, reject) => {
                    rejectFullImage = reject;
                }),
            );
            jest.spyOn(image, 'loadWithPlaceholder');

            const loading = image.load();
            image.destroy();
            rejectFullImage(new Error('offline'));
            await loading;

            expect(image.loadWithPlaceholder).not.toHaveBeenCalled();
        });

        test.each([
            ['the host did not preload it', () => undefined],
            [
                'the host preloaded another file',
                () => {
                    image.options.fileOptions = { 2: { isImageRepPreloaded: true } };
                },
            ],
            ['another version was requested', () => markPreloaded({ fileVersionId: '2' })],
            [
                'the image rep is still converting',
                () => {
                    markPreloaded();
                    image.options.representation.status.state = 'pending';
                },
            ],
        ])('should show the 320 when %s', async (_, setUp) => {
            setUp();

            await image.load();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
            expect(image.imageEl.src).toBe('blob:320');
        });

        test('should revoke the image rep if destroyed before it finishes decoding', async () => {
            let resolveFullImage;
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            image.fetchDecodedImage.mockReturnValue(
                new Promise(resolve => {
                    resolveFullImage = resolve;
                }),
            );
            markPreloaded();

            const loading = image.load();
            await flushPromises();
            image.destroy();
            resolveFullImage(fullImage);
            await loading;

            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2048');
            expect(image.imageEl.src).not.toBe('blob:2048');
        });
    });

    describe('load() when the 320 and the image rep both come from the network', () => {
        const repTemplate = 'https://dl.example.com/representations/png_paged_2048x2048/content/{+asset_path}';
        const placeholderUrl = 'https://dl.example.com/representations/jpg_320x320/content/{+asset_path}';
        const flushPromises = () =>
            new Promise(resolve => {
                setTimeout(resolve, 0);
            });
        const defer = () => {
            const deferred = {};
            deferred.promise = new Promise((resolve, reject) => {
                deferred.resolve = resolve;
                deferred.reject = reject;
            });
            return deferred;
        };
        const placeholder = { blobUrl: 'blob:320', height: 240, width: 320 };
        let fullImage;
        let placeholderRequest;
        let fullImageRequest;

        beforeEach(() => {
            image.loadTimeout = 60000;
            image.options.file.extension = 'png';
            image.options.representation = { content: { url_template: repTemplate }, status: { state: 'success' } };
            fullImage = { blobUrl: 'blob:2048', height: 1536, width: 2048 };
            placeholderRequest = defer();
            fullImageRequest = defer();
            jest.spyOn(image, 'featureEnabled').mockImplementation(
                feature => feature === 'imageProgressiveLoad.enabled',
            );
            jest.spyOn(image, 'createContentUrlV2').mockImplementation(template => template);
            jest.spyOn(image, 'isRepresentationReady').mockReturnValue(true);
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(image, 'fetchDecodedImage').mockImplementation(url =>
                url === placeholderUrl ? placeholderRequest.promise : fullImageRequest.promise,
            );
            jest.spyOn(image, 'waitForViewerLoad').mockResolvedValue();
            jest.spyOn(image, 'swapInFullImage').mockImplementation();
            jest.spyOn(image, 'handleAssetError').mockImplementation();
            jest.spyOn(image, 'emit');
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
        });

        test('should request the image rep together with the 320', () => {
            image.load();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
            expect(image.fetchDecodedImage).toHaveBeenCalledWith(repTemplate);
        });

        test('should show the 320 first when it arrives first, then swap in the same image rep request', async () => {
            const loading = image.load();
            placeholderRequest.resolve(placeholder);
            await loading;

            expect(image.imageEl.src).toBe('blob:320');
            expect(image.swapInFullImage).not.toHaveBeenCalled();

            fullImageRequest.resolve(fullImage);
            await flushPromises();

            expect(image.swapInFullImage).toHaveBeenCalledWith(fullImage);
            expect(image.fetchDecodedImage.mock.calls.filter(([url]) => url === repTemplate)).toHaveLength(1);
        });

        test.each([
            ['at most 920px', 1536, 2048, 920],
            ['at its own size when smaller than 920px', 450, 600, 600],
        ])('should show the image rep without the 320 when it arrives first, %s', async (_, height, width, cap) => {
            fullImage = { blobUrl: 'blob:2048', height, width };
            const loading = image.load();
            fullImageRequest.resolve(fullImage);
            await flushPromises();

            expect(image.imageEl.src).toBe('blob:2048');
            expect(image.displaySizeCap).toBe(cap);

            placeholderRequest.resolve(placeholder);
            await loading;

            expect(image.imageEl.src).toBe('blob:2048');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:320');
            expect(image.swapInFullImage).not.toHaveBeenCalled();
        });

        test('should start the load timer when the image rep is shown first, not when the requests start', async () => {
            jest.spyOn(image, 'startLoadTimer');
            image.load();

            expect(image.startLoadTimer).not.toHaveBeenCalled();

            fullImageRequest.resolve(fullImage);
            await flushPromises();

            expect(image.startLoadTimer).toHaveBeenCalledTimes(1);
        });

        test('should show the image rep at most 920px when the 320 fails, without requesting it again', async () => {
            jest.spyOn(image, 'loadContent');
            const loading = image.load();
            placeholderRequest.reject(new Error('offline'));
            await flushPromises();
            fullImageRequest.resolve(fullImage);
            await expect(loading).resolves.toBeUndefined();
            await flushPromises();

            expect(image.imageEl.src).toBe('blob:2048');
            expect(image.displaySizeCap).toBe(920);
            expect(image.loadContent).not.toHaveBeenCalled();
            expect(image.emit).not.toHaveBeenCalledWith(VIEWER_EVENT.conversionPending);
            expect(image.handleAssetError).not.toHaveBeenCalled();
        });

        test('should show the asset error when both the 320 and the image rep fail', async () => {
            const error = new Error('offline');
            const loading = image.load();
            placeholderRequest.reject(new Error('offline'));
            fullImageRequest.reject(error);
            await loading;

            expect(image.handleAssetError).toHaveBeenCalledWith(error);
        });

        test('should keep the 320 when the image rep fails after it is shown', async () => {
            const loading = image.load();
            placeholderRequest.resolve(placeholder);
            await loading;
            fullImageRequest.reject(new Error('offline'));
            await flushPromises();

            expect(image.imageEl.src).toBe('blob:320');
            expect(image.handleAssetError).not.toHaveBeenCalled();
        });

        test('should show the 320 when the image rep fails before it arrives', async () => {
            const loading = image.load();
            fullImageRequest.reject(new Error('offline'));
            await flushPromises();
            placeholderRequest.resolve(placeholder);
            await loading;
            await flushPromises();

            expect(image.imageEl.src).toBe('blob:320');
            expect(image.swapInFullImage).not.toHaveBeenCalled();
            expect(image.handleAssetError).not.toHaveBeenCalled();
        });

        test('should keep the image rep when the 320 fails after it is shown', async () => {
            const loading = image.load();
            fullImageRequest.resolve(fullImage);
            await flushPromises();
            placeholderRequest.reject(new Error('offline'));
            await loading;

            expect(image.imageEl.src).toBe('blob:2048');
            expect(image.handleAssetError).not.toHaveBeenCalled();
        });

        test('should show the asset error when showing the image rep throws', async () => {
            const error = new Error('render failed');
            jest.spyOn(image, 'showImageRep').mockImplementation(() => {
                throw error;
            });
            const loading = image.load();
            fullImageRequest.resolve(fullImage);
            await flushPromises();
            placeholderRequest.resolve(placeholder);
            await loading;

            expect(image.handleAssetError).toHaveBeenCalledTimes(1);
            expect(image.handleAssetError).toHaveBeenCalledWith(error);
        });

        test('should revoke the image rep when showing the 320 throws', async () => {
            const error = new Error('render failed');
            image.handleAssetError.mockImplementation(() => {
                image.destroyed = true;
            });
            jest.spyOn(image, 'showPlaceholder').mockImplementation(() => {
                throw error;
            });
            const loading = image.load();
            placeholderRequest.resolve(placeholder);
            await loading;
            fullImageRequest.resolve(fullImage);
            await flushPromises();

            expect(image.handleAssetError).toHaveBeenCalledWith(error);
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2048');
        });

        test('should revoke both images when destroyed before either arrives', async () => {
            const loading = image.load();
            image.destroy();
            fullImageRequest.resolve(fullImage);
            placeholderRequest.resolve(placeholder);
            await loading;
            await flushPromises();

            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2048');
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:320');
            expect(image.swapInFullImage).not.toHaveBeenCalled();
        });

        test.each([
            [
                'the host passed a placeholder for the file',
                () => {
                    jest.spyOn(image, 'isHostPlaceholderForFile').mockReturnValue(true);
                    jest.spyOn(image, 'getPlaceholderImage').mockReturnValue(placeholderRequest.promise);
                },
            ],
            [
                'the image rep is still converting',
                () => {
                    image.options.representation.status.state = 'pending';
                    image.isRepresentationReady.mockReturnValue(false);
                },
            ],
            [
                'imageProgressiveLoad is off',
                () => {
                    image.options.representation.status.state = 'pending';
                    image.featureEnabled.mockImplementation(
                        feature => feature === 'imageConversionPlaceholder.enabled',
                    );
                },
            ],
        ])('should request the image rep only after the placeholder when %s', async (_, setUp) => {
            setUp();
            image.load();
            await flushPromises();

            expect(image.fetchDecodedImage).not.toHaveBeenCalledWith(repTemplate);

            placeholderRequest.resolve(placeholder);
            await flushPromises();

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(repTemplate);
        });
    });

    describe('getPlaceholderImage()', () => {
        const placeholderUrl = 'https://dl.example.com/representations/jpg_320x320/content/';
        const decoded = { blobUrl: 'blob:copy', height: 768, width: 1024 };
        let originalFetch;

        beforeEach(() => {
            originalFetch = global.fetch;
            global.fetch = jest.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob(['img'])), ok: true });
            jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copy');
            jest.spyOn(image, 'featureEnabled').mockImplementation(
                feature => feature === 'imageProgressiveLoad.enabled',
            );
            jest.spyOn(image, 'decodeBlobUrl').mockResolvedValue(decoded);
            jest.spyOn(image, 'fetchDecodedImage').mockResolvedValue({ blobUrl: 'blob:320', height: 240, width: 320 });
        });

        afterEach(() => {
            global.fetch = originalFetch;
        });

        test.each([
            ['the previewed version', { fileId: '1', fileVersionId: 1, url: 'blob:host' }],
            ['the file, with no version, while previewing the current version', { fileId: 1, url: 'blob:host' }],
        ])('should decode a copy of the host placeholder for %s', async (_, placeholder) => {
            image.options.viewers = { Image: { placeholder } };

            await expect(image.getPlaceholderImage(placeholderUrl)).resolves.toBe(decoded);
            expect(global.fetch).toHaveBeenCalledWith('blob:host');
            expect(image.decodeBlobUrl).toHaveBeenCalledWith('blob:copy');
            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
        });

        test.each([
            ['there is no host placeholder', undefined, undefined],
            ['the host placeholder is for another file', { fileId: '2', url: 'blob:host' }, undefined],
            [
                'the host placeholder is for another version',
                { fileId: '1', fileVersionId: '2', url: 'blob:host' },
                undefined,
            ],
            ['another version is requested', { fileId: '1', url: 'blob:host' }, { 1: { fileVersionId: '3' } }],
        ])('should fetch the 320 when %s', async (_, placeholder, fileOptions) => {
            image.options.viewers = { Image: { placeholder } };
            image.options.fileOptions = fileOptions;

            await image.getPlaceholderImage(placeholderUrl);

            expect(global.fetch).not.toHaveBeenCalled();
            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
        });

        test('should fetch the 320 when imageProgressiveLoad is off', async () => {
            image.featureEnabled.mockReturnValue(false);
            image.options.viewers = { Image: { placeholder: { fileId: '1', url: 'blob:host' } } };

            await image.getPlaceholderImage(placeholderUrl);

            expect(global.fetch).not.toHaveBeenCalled();
            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
        });

        test.each([
            ['cannot be read', () => Promise.reject(new TypeError('Failed to fetch'))],
            ['returns an error status', () => Promise.resolve({ ok: false, status: 404 })],
        ])('should fetch the 320 when the host placeholder %s', async (_, fetchResult) => {
            image.options.viewers = { Image: { placeholder: { fileId: '1', url: 'blob:revoked' } } };
            global.fetch.mockImplementation(fetchResult);

            await image.getPlaceholderImage(placeholderUrl);

            expect(image.fetchDecodedImage).toHaveBeenCalledWith(placeholderUrl);
        });

        test('should reject when the host placeholder fails and the rep has no 320', async () => {
            image.options.viewers = { Image: { placeholder: { fileId: '1', url: 'blob:revoked' } } };
            global.fetch.mockRejectedValue(new TypeError('Failed to fetch'));

            await expect(image.getPlaceholderImage(null)).rejects.toThrow('Representation has no 320');
            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
        });
    });

    describe('load() for the ORIGINAL rep', () => {
        const originalTemplate = 'https://api.box.com/2.0/files/1/content?preview=true';
        const fullImage = { blobUrl: 'blob:original', height: 600, width: 800 };
        let originalFetch;

        beforeEach(() => {
            originalFetch = global.fetch;
            global.fetch = jest.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob(['img'])), ok: true });
            image.loadTimeout = 60000;
            image.options.representation = {
                content: { url_template: originalTemplate },
                status: { state: 'success' },
            };
            jest.spyOn(image, 'featureEnabled').mockImplementation(
                feature => feature === 'imageProgressiveLoad.enabled',
            );
            jest.spyOn(image, 'createContentUrlV2').mockImplementation(template => template);
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(image, 'fetchDecodedImage').mockResolvedValue(fullImage);
            jest.spyOn(image, 'loadContent').mockResolvedValue();
            jest.spyOn(image, 'emit');
        });

        afterEach(() => {
            global.fetch = originalFetch;
        });

        test('should load the original once, without a placeholder, when the host passes none', async () => {
            await image.load();

            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
            expect(image.loadContent).toHaveBeenCalledTimes(1);
            expect(image.loadContent).toHaveBeenCalledWith(originalTemplate);
            expect(image.emit).not.toHaveBeenCalledWith(VIEWER_EVENT.conversionPending);
            expect(image.displaySizeCap).toBeUndefined();
        });

        test('should load an SVG the normal way, ignoring the host placeholder', async () => {
            image.options.file.extension = 'svg';
            image.options.viewers = { Image: { placeholder: { fileId: '1', url: 'blob:host' } } };

            await image.load();

            expect(image.getRepStatus).toHaveBeenCalledWith();
            expect(global.fetch).not.toHaveBeenCalled();
            expect(image.fetchDecodedImage).not.toHaveBeenCalled();
            expect(image.loadContent).toHaveBeenCalledWith(originalTemplate);
            expect(image.displaySizeCap).toBeUndefined();
        });

        test('should show the host placeholder for a GIF, then swap in the original', async () => {
            image.options.file.extension = 'gif';
            image.options.viewers = { Image: { placeholder: { fileId: '1', url: 'blob:host' } } };
            jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copy');
            jest.spyOn(image, 'decodeBlobUrl').mockResolvedValue({ blobUrl: 'blob:copy', height: 240, width: 320 });
            jest.spyOn(image, 'waitForViewerLoad').mockResolvedValue();
            jest.spyOn(image, 'swapInFullImage').mockImplementation();

            await image.load();
            await new Promise(resolve => {
                setTimeout(resolve, 0);
            });

            expect(global.fetch).toHaveBeenCalledWith('blob:host');
            expect(image.fetchDecodedImage).toHaveBeenCalledTimes(1);
            expect(image.fetchDecodedImage).toHaveBeenCalledWith(originalTemplate);
            expect(image.swapInFullImage).toHaveBeenCalledWith(fullImage);
            expect(image.loadContent).not.toHaveBeenCalled();
        });
    });

    describe('waitForViewerLoad()', () => {
        test('should resolve immediately if the viewer has loaded', async () => {
            image.loaded = true;

            await expect(image.waitForViewerLoad()).resolves.toBeUndefined();
        });

        test('should resolve once the viewer emits load', async () => {
            let isResolved = false;
            image.waitForViewerLoad().then(() => {
                isResolved = true;
            });
            await Promise.resolve();
            expect(isResolved).toBe(false);

            image.emit(VIEWER_EVENT.load);
            await Promise.resolve();

            expect(isResolved).toBe(true);
        });
    });

    describe('swapInFullImage()', () => {
        beforeEach(() => {
            jest.useFakeTimers();
            jest.spyOn(image, 'renderUI').mockImplementation();
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();
            image.imageEl.src = 'blob:320';
            image.imageEl.style.width = '920px';
            image.imageEl.setAttribute('originalWidth', 320);
            image.imageEl.setAttribute('originalHeight', 240);
            image.imageEl.decode = jest.fn().mockResolvedValue();
            jest.spyOn(image, 'featureEnabled').mockImplementation(
                feature => feature === 'imageProgressiveLoad.enabled',
            );
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        const flushMicrotasks = async () => {
            for (let i = 0; i < 5; i += 1) {
                await Promise.resolve(); // eslint-disable-line no-await-in-loop
            }
        };

        const mockRenderedHeight = heightBySrc => {
            Object.defineProperty(image.imageEl, 'clientWidth', { configurable: true, value: 920 });
            Object.defineProperty(image.imageEl, 'clientHeight', {
                configurable: true,
                get: () => heightBySrc[image.imageEl.src],
            });
        };

        test('should re-center the image rep when it renders at a different size', async () => {
            mockRenderedHeight({ 'blob:320': 690, 'blob:2048': 518 });
            jest.spyOn(image, 'adjustImageZoomPadding').mockImplementation();
            jest.spyOn(image, 'updatePannability').mockImplementation();

            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1152, width: 2048 });
            await flushMicrotasks();

            expect(image.imageEl.decode).toHaveBeenCalled();
            expect(image.adjustImageZoomPadding).toHaveBeenCalled();
            expect(image.updatePannability).toHaveBeenCalled();
        });

        test('should keep the position when the image rep renders at the same size', async () => {
            mockRenderedHeight({ 'blob:320': 690, 'blob:2048': 690 });
            jest.spyOn(image, 'adjustImageZoomPadding').mockImplementation();

            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1536, width: 2048 });
            await flushMicrotasks();

            expect(image.adjustImageZoomPadding).not.toHaveBeenCalled();
        });

        test('should not re-center when imageProgressiveLoad is off', async () => {
            image.featureEnabled.mockReturnValue(false);
            mockRenderedHeight({ 'blob:320': 690, 'blob:2048': 518 });
            jest.spyOn(image, 'adjustImageZoomPadding').mockImplementation();

            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1152, width: 2048 });
            await flushMicrotasks();

            expect(image.imageEl.decode).not.toHaveBeenCalled();
            expect(image.adjustImageZoomPadding).not.toHaveBeenCalled();
        });

        test('should not re-center if destroyed before the image rep decodes', async () => {
            mockRenderedHeight({ 'blob:320': 690, 'blob:2048': 518 });
            jest.spyOn(image, 'adjustImageZoomPadding').mockImplementation();

            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1152, width: 2048 });
            image.destroy();
            await flushMicrotasks();

            expect(image.adjustImageZoomPadding).not.toHaveBeenCalled();
        });

        test('should keep the displayed size and rescale against the image rep', () => {
            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1536, width: 2048 });

            expect(image.imageEl.src).toBe('blob:2048');
            expect(image.imageEl.style.width).toBe('920px');
            expect(image.imageEl.getAttribute('originalWidth')).toBe('2048');
            expect(image.imageEl.getAttribute('originalHeight')).toBe('1536');
            expect(image.scale).toBeCloseTo(920 / 2048);
        });

        test('should fade out a copy of the 320 on top, then remove it', () => {
            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1536, width: 2048 });

            const placeholderEl = image.imageEl.nextElementSibling;
            expect(placeholderEl.src).toBe('blob:320');
            expect(placeholderEl.getAttribute('aria-hidden')).toBe('true');
            expect(placeholderEl.style.width).toBe('920px');
            expect(placeholderEl.style.opacity).toBe('0');

            jest.runAllTimers();

            expect(placeholderEl.isConnected).toBe(false);
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:320');
        });

        test('should revoke the 320 and remove its copy if destroyed during the fade', () => {
            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1536, width: 2048 });
            const placeholderEl = image.imageEl.nextElementSibling;

            image.destroy();

            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:320');
            expect(placeholderEl.isConnected).toBe(false);
        });

        test('should revoke the image rep if destroyed first', () => {
            jest.spyOn(image, 'isDestroyed').mockReturnValue(true);

            image.swapInFullImage({ blobUrl: 'blob:2048', height: 1536, width: 2048 });

            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2048');
            expect(image.imageEl.src).toBe('blob:320');
        });
    });

    describe('prefetch()', () => {
        beforeEach(() => {
            jest.spyOn(image, 'isRepresentationReady').mockReturnValue(true);
            jest.spyOn(image, 'createContentUrlV2').mockReturnValue('https://example.com/image.jpg');
            jest.spyOn(image, 'appendAuthHeader').mockReturnValue({ Authorization: 'Bearer token' });
            image.api = { get: jest.fn().mockReturnValue(Promise.resolve()) };
        });

        test.each`
            options                               | shouldPrefetch | description
            ${{ content: true }}                  | ${true}        | ${'content is true'}
            ${{ preload: true }}                  | ${true}        | ${'preload is true'}
            ${{ content: true, preload: true }}   | ${true}        | ${'both content and preload are true'}
            ${{ content: false, preload: false }} | ${false}       | ${'both content and preload are false'}
        `('should prefetch when $description if shouldPrefetch is $shouldPrefetch', ({ options, shouldPrefetch }) => {
            image.prefetch(options);

            if (shouldPrefetch) {
                expect(image.createContentUrlV2).toHaveBeenCalledWith('foo', '1.png');
                expect(image.api.get).toHaveBeenCalledWith('https://example.com/image.jpg', {
                    type: 'blob',
                    headers: { Authorization: 'Bearer token' },
                });
            } else {
                expect(image.createContentUrlV2).not.toHaveBeenCalled();
                expect(image.api.get).not.toHaveBeenCalled();
            }
        });

        test('should not prefetch content if content is true but representation is not ready', () => {
            jest.spyOn(image, 'isRepresentationReady').mockReturnValue(false);

            image.prefetch({ content: true });

            expect(image.createContentUrlV2).not.toHaveBeenCalled();
            expect(image.api.get).not.toHaveBeenCalled();
        });

        test('should not prefetch content if file is watermarked', () => {
            image.options.file.watermark_info = {
                is_watermarked: true,
            };

            image.prefetch({ content: true });

            expect(image.createContentUrlV2).not.toHaveBeenCalled();
            expect(image.api.get).not.toHaveBeenCalled();
        });

        test('should resolve to true once the image rep is fetched', async () => {
            await expect(image.prefetch({ preload: true })).resolves.toBe(true);
        });

        test('should resolve to false if the image rep fetch fails', async () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation();
            image.api.get.mockRejectedValue(new Error('network'));

            await expect(image.prefetch({ preload: true })).resolves.toBe(false);
            expect(warn).toHaveBeenCalledWith('Image prefetch failed', expect.any(Error));
        });

        test.each([
            ['the rep is not ready', { preload: true }, () => image.isRepresentationReady.mockReturnValue(false)],
            [
                'the file is watermarked',
                { preload: true },
                () => {
                    image.options.file.watermark_info = { is_watermarked: true };
                },
            ],
            ['neither content nor preload is set', { content: false }, () => undefined],
        ])('should resolve to undefined without fetching when %s', async (_, options, setUp) => {
            setUp();

            await expect(image.prefetch(options)).resolves.toBeUndefined();
            expect(image.api.get).not.toHaveBeenCalled();
        });

        describe('with imageProgressiveLoad', () => {
            const fullUrl = 'https://example.com/full.png';
            const placeholderUrl = 'https://example.com/320.jpg';

            beforeEach(() => {
                image.options.representation.content.url_template =
                    'https://x/representations/png/content/{+asset_path}';
                jest.spyOn(image, 'createContentUrlV2').mockImplementation(template =>
                    template.includes('jpg_320x320') ? placeholderUrl : fullUrl,
                );
            });

            const enableFlag = enabled => jest.spyOn(image, 'featureEnabled').mockReturnValue(enabled);
            const options = { type: 'blob', headers: { Authorization: 'Bearer token' } };

            test('should prefetch the 320 and the full rep when the flag is on', () => {
                enableFlag(true);

                image.prefetch();

                expect(image.createContentUrlV2).toHaveBeenCalledWith(
                    'https://x/representations/jpg_320x320/content/{+asset_path}',
                );
                expect(image.api.get).toHaveBeenCalledWith(fullUrl, options);
                expect(image.api.get).toHaveBeenCalledWith(placeholderUrl, options);
                expect(image.api.get).toHaveBeenCalledTimes(2);
            });

            test('should not prefetch the 320 when the flag is off', () => {
                enableFlag(false);

                image.prefetch();

                expect(image.api.get).toHaveBeenCalledTimes(1);
                expect(image.api.get).toHaveBeenCalledWith(fullUrl, options);
            });

            test.each(['svg', 'gif', 'tif', 'tiff'])('should not prefetch the 320 for %s', extension => {
                enableFlag(true);
                image.options.file.extension = extension;

                image.prefetch();

                expect(image.api.get).toHaveBeenCalledTimes(1);
                expect(image.api.get).not.toHaveBeenCalledWith(placeholderUrl, options);
            });

            test('should not prefetch the 320 for a watermarked file', () => {
                enableFlag(true);
                image.options.file.watermark_info = { is_watermarked: true };

                image.prefetch();

                expect(image.api.get).not.toHaveBeenCalled();
            });

            test('should not prefetch the 320 when the template has no representation path', () => {
                enableFlag(true);
                image.options.representation.content.url_template = 'foo';

                image.prefetch();

                expect(image.api.get).toHaveBeenCalledTimes(1);
            });
        });

        test('should use default parameters when no options provided', () => {
            image.prefetch();

            expect(image.createContentUrlV2).toHaveBeenCalledWith('foo', '1.png');
            expect(image.api.get).toHaveBeenCalledWith('https://example.com/image.jpg', {
                type: 'blob',
                headers: { Authorization: 'Bearer token' },
            });
        });
    });

    describe('updatePannability()', () => {
        beforeEach(() => {
            stubs.cursor = jest.spyOn(image, 'updateCursor');
            image.didPan = true;
        });

        test('should ignore if image does not exist', () => {
            stubs.imageEl = image.imageEl;
            image.imageEl = null;

            image.updatePannability();

            expect(image.didPan).toBe(true);
            expect(stubs.cursor).not.toBeCalled();

            image.imageEl = stubs.imageEl;
        });

        test('should set pannability to true if rotated image is pannable', () => {
            jest.spyOn(image, 'isRotated').mockReturnValue(true);

            image.imageEl.style.height = '50px';
            image.imageEl.style.width = '10px';
            image.wrapperEl.style.height = '10px';
            image.wrapperEl.style.width = '50px';

            image.updatePannability();
            expect(image.didPan).toBe(false);
            expect(stubs.cursor).toBeCalled();
        });

        test('should set pannability to false if rotated image is not pannable', () => {
            jest.spyOn(image, 'isRotated').mockReturnValue(true);

            image.imageEl.style.height = '10px';
            image.wrapperEl.style.height = '50px';
            image.imageEl.style.width = '10px';
            image.wrapperEl.style.width = '50px';

            image.updatePannability();

            expect(image.didPan).toBe(false);
            expect(stubs.cursor).toBeCalled();
        });

        test('should set pannability to true if non-rotated image is pannable', () => {
            jest.spyOn(image, 'isRotated').mockReturnValue(false);

            image.imageEl.style.height = '50px';
            image.wrapperEl.style.height = '10px';
            image.imageEl.style.width = '50px';
            image.wrapperEl.style.width = '10px';

            image.updatePannability();

            expect(image.didPan).toBe(false);
            expect(stubs.cursor).toBeCalled();
        });

        test('should set pannability to false if non-rotated image is not pannable', () => {
            jest.spyOn(image, 'isRotated').mockReturnValue(false);

            image.imageEl.style.height = '10px';
            image.wrapperEl.style.height = '50px';
            image.imageEl.style.width = '10px';
            image.wrapperEl.style.width = '50px';

            image.updatePannability();

            expect(image.didPan).toBe(false);
            expect(stubs.cursor).toBeCalled();
        });
    });

    describe('rotateLeft()', () => {
        beforeEach(() => {
            stubs.emit = jest.spyOn(image, 'emit');
            stubs.orientChange = jest.spyOn(image, 'handleOrientationChange');
            stubs.scale = jest.spyOn(image, 'setScale');
            image.currentRotationAngle = 0;
        });

        test('should rotate the image 90 degrees to the left', () => {
            image.rotateLeft();

            expect(image.currentRotationAngle).toBe(-90);
            expect(image.imageEl.getAttribute('data-rotation-angle')).toBe('-90');
            expect(image.imageEl.style.transform).toBe('rotate(-90deg)');
            expect(stubs.emit).toBeCalledWith('rotate');
            expect(stubs.orientChange).toBeCalled();
        });

        describe('animation', () => {
            const { matchMedia } = window;
            let layerEl;

            beforeEach(() => {
                window.matchMedia = jest.fn().mockReturnValue({ matches: false });
                image.imageEl.style.rotate = 'none';
                image.imageEl.animate = jest.fn(() => ({ cancel: jest.fn() }));
                Object.defineProperty(image.imageEl, 'offsetWidth', { value: 400, configurable: true });
                layerEl = document.createElement('div');
                layerEl.className = 'ba-Layer';
                layerEl.animate = jest.fn(() => ({ cancel: jest.fn() }));
                image.imageEl.after(layerEl);
            });

            afterEach(() => {
                window.matchMedia = matchMedia;
            });

            test('should turn the image and its annotation layers after laying out the new orientation', () => {
                const otherEl = document.createElement('div');
                otherEl.animate = jest.fn();
                image.imageEl.after(otherEl);
                let transformWhenAnimated;
                image.imageEl.animate.mockImplementation(() => {
                    transformWhenAnimated = image.imageEl.style.transform;
                    return { cancel: jest.fn() };
                });

                image.rotateLeft({ detail: 1 });

                expect(transformWhenAnimated).toBe('rotate(-90deg)');
                expect(stubs.scale).toBeCalled();
                expect(layerEl.animate).toBeCalledWith(...image.imageEl.animate.mock.calls[0]);
                expect(otherEl.animate).not.toBeCalled();
            });

            test('should rotate immediately when not triggered by a pointer click', () => {
                image.rotateLeft();

                expect(image.imageEl.style.transform).toBe('rotate(-90deg)');
                expect(image.imageEl.animate).not.toBeCalled();
                expect(layerEl.animate).not.toBeCalled();
            });
        });
    });

    describe('zoom()', () => {
        const getValue = val => parseInt(val, 10);
        const clientHeight = {
            get() {
                return getValue(this.style.height);
            },
        };
        const clientWidth = {
            get() {
                return getValue(this.style.width);
            },
        };

        beforeEach(() => {
            jest.spyOn(image, 'appendAuthParams').mockReturnValue(imageUrl);
            jest.spyOn(image, 'finishLoading').mockImplementation();
            jest.spyOn(image, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });

            // Stub out methods called in zoom()
            stubs.adjustZoom = jest.spyOn(image, 'adjustImageZoomPadding').mockImplementation();

            image.setup();
            image.load(imageUrl).catch(() => {});

            // Set image height & width
            Object.defineProperty(image.imageEl, 'offsetHeight', clientHeight);
            Object.defineProperty(image.imageEl, 'offsetWidth', clientWidth);
            Object.defineProperty(image.wrapperEl, 'clientHeight', { value: 50, writable: true });
            Object.defineProperty(image.wrapperEl, 'clientWidth', { value: 50, writable: true });
        });

        test.each`
            viewport | expected
            ${2000}  | ${920}
            ${500}   | ${500}
        `('should fit a converting image to $expected px in a $viewport px viewport', ({ viewport, expected }) => {
            jest.spyOn(image, 'getViewportDimensions').mockReturnValue({ height: viewport, width: viewport });
            image.displaySizeCap = 920;
            image.imageEl.setAttribute('originalWidth', 320);
            image.imageEl.setAttribute('originalHeight', 240);

            image.zoom();

            expect(getValue(image.imageEl.style.width)).toBe(expected);
        });

        test('should zoom in by modifying width', () => {
            const origImageSize = 200;

            image.imageEl.style.width = `${origImageSize}px`;
            image.zoom('in');

            expect(getValue(image.imageEl.style.width)).toBeGreaterThan(origImageSize);
        });

        test('should zoom out by modifying width', () => {
            const origImageSize = 200;

            image.imageEl.style.width = `${origImageSize}px`;
            image.zoom('out');

            expect(getValue(image.imageEl.style.width)).toBeLessThan(origImageSize);
            expect(stubs.adjustZoom).toBeCalled();
        });

        test('should zoom the height when the image rotated', () => {
            jest.spyOn(image, 'isRotated').mockReturnValue(true);

            const origImageHeight = 150;
            const origImageWidth = 200;

            image.imageEl.style.transform = 'rotate(90deg)';
            image.imageEl.style.height = `${origImageHeight}px`;
            image.imageEl.style.width = `${origImageWidth}px`;

            image.zoom('in');

            expect(getValue(image.imageEl.style.height)).toBeGreaterThan(origImageHeight);
            expect(stubs.adjustZoom).toBeCalled();
        });

        test('should reset dimensions and adjust padding when called with reset', () => {
            image.imageEl.style.width = '1000px';
            image.imageEl.style.height = '2000px';
            const naturalHeight = 10;
            const naturalWidth = 5;
            image.imageEl.setAttribute('originalHeight', naturalHeight);
            image.imageEl.setAttribute('originalWidth', naturalWidth);

            jest.spyOn(image, 'zoom');

            image.zoom('reset');

            expect(image.imageEl.style.width).toBe('');
            expect(image.imageEl.style.height).toBe(`${naturalHeight}px`);
            expect(stubs.adjustZoom).toBeCalled();
        });

        test('when rotated should reset dimensions and adjust padding when called with reset', () => {
            image.currentRotationAngle = -90;
            image.imageEl.style.width = '1000px';
            image.imageEl.style.height = '2000px';
            const naturalWidth = 10;
            const naturalHeight = 5;
            image.imageEl.setAttribute('originalHeight', naturalHeight);
            image.imageEl.setAttribute('originalWidth', naturalWidth);

            image.zoom('reset');

            expect(image.imageEl.style.width).toBe('5px');
            expect(image.imageEl.style.height).toBe('');
            expect(stubs.adjustZoom).toBeCalled();
        });
    });

    describe('setScale()', () => {
        test('should emit a scale event with current scale and rotationAngle', () => {
            jest.spyOn(image, 'emit');
            jest.spyOn(image, 'renderUI');

            image.currentRotationAngle = -90;
            const [width, height] = [100, 100];

            image.setScale(width, height);
            expect(image.emit).toBeCalledWith('scale', {
                scale: expect.anything(),
                rotationAngle: expect.any(Number),
            });
            expect(image.renderUI).toBeCalled();
        });
    });

    describe('loadUI()', () => {
        beforeEach(() => {
            image.annotationModule = {
                getColor: jest.fn(),
            };
        });

        test('should create controls root and render the controls', () => {
            image.loadUI();

            expect(image.controls).toBeInstanceOf(ControlsRoot);
            expect(image.controls.render).toBeCalledWith(
                <ImageControls
                    annotationMode="none"
                    hasAnnotationsOnlyControls={false}
                    hasDrawing={false}
                    hasHighlight={false}
                    hasRegion={false}
                    onAnnotationColorChange={image.handleAnnotationColorChange}
                    onAnnotationModeClick={image.handleAnnotationControlsClick}
                    onAnnotationModeEscape={image.handleAnnotationControlsEscape}
                    onFullscreenToggle={image.toggleFullscreen}
                    onRotateLeft={image.rotateLeft}
                    onZoomIn={image.zoomIn}
                    onZoomOut={image.zoomOut}
                    scale={1}
                />,
            );
        });

        test('should pass the annotations-only controls state to the controls', () => {
            jest.spyOn(image, 'hasAnnotationsOnlyControls').mockReturnValue(true);

            image.loadUI();

            expect(image.controls.render.mock.calls[0][0].props.hasAnnotationsOnlyControls).toBe(true);
        });

        test.each`
            areNewAnnotationsEnabled | hasAnnotationCreatePermission | hasDrawing | showAnnotationsDrawingCreate
            ${false}                 | ${false}                      | ${false}   | ${false}
            ${false}                 | ${false}                      | ${false}   | ${true}
            ${true}                  | ${true}                       | ${false}   | ${false}
            ${true}                  | ${false}                      | ${false}   | ${true}
            ${true}                  | ${false}                      | ${false}   | ${false}
            ${false}                 | ${true}                       | ${false}   | ${true}
            ${false}                 | ${true}                       | ${false}   | ${false}
            ${true}                  | ${true}                       | ${true}    | ${true}
        `(
            'should create controls root and render the controls with hasDrawing set to $hasDrawing',
            ({ areNewAnnotationsEnabled, hasAnnotationCreatePermission, hasDrawing, showAnnotationsDrawingCreate }) => {
                jest.spyOn(image, 'areNewAnnotationsEnabled').mockReturnValue(areNewAnnotationsEnabled);
                jest.spyOn(image, 'hasAnnotationCreatePermission').mockReturnValue(hasAnnotationCreatePermission);

                image.options.showAnnotationsDrawingCreate = showAnnotationsDrawingCreate;
                image.loadUI();

                expect(image.controls).toBeInstanceOf(ControlsRoot);
                expect(image.controls.render).toBeCalledWith(
                    expect.objectContaining({
                        props: expect.objectContaining({
                            hasDrawing,
                        }),
                    }),
                );
            },
        );

        test.each`
            enabled  | Controls
            ${true}  | ${ImageControlsV2}
            ${false} | ${ImageControls}
        `('should render $Controls.name if the controls bar flag is $enabled', ({ Controls, enabled }) => {
            image.options.features = { blueprintMigrationControlsBar: { enabled } };
            image.loadUI();

            expect(image.controls.render).toBeCalledWith(expect.objectContaining({ type: Controls }));
        });
    });

    describe('onKeydown()', () => {
        beforeEach(() => {
            image.annotationModule = { getColor: jest.fn() };
            jest.spyOn(image, 'rotateLeft').mockImplementation();
        });

        test.each(['r', 'R'])('should rotate left on %s with the Blueprint controls bar', key => {
            image.options.features = { blueprintMigrationControlsBar: { enabled: true } };
            image.loadUI();

            expect(image.onKeydown(key)).toBe(true);
            expect(image.rotateLeft).toBeCalled();
        });

        test('should not rotate on r with the older controls bar', () => {
            image.options.features = { blueprintMigrationControlsBar: { enabled: false } };
            image.loadUI();

            expect(image.onKeydown('r')).toBe(false);
            expect(image.rotateLeft).not.toBeCalled();
        });

        test('should leave Alt+R to the browser', () => {
            image.options.features = { blueprintMigrationControlsBar: { enabled: true } };
            image.loadUI();

            expect(image.onKeydown('r', { altKey: true })).toBe(false);
            expect(image.rotateLeft).not.toBeCalled();
        });

        test('should not rotate on r before the controls are ready', () => {
            image.options.features = { blueprintMigrationControlsBar: { enabled: true } };

            expect(image.onKeydown('r')).toBe(false);
            expect(image.rotateLeft).not.toBeCalled();
        });

        test('should still zoom with the image base shortcuts', () => {
            image.loadUI();
            jest.spyOn(image, 'zoomIn').mockImplementation();

            expect(image.onKeydown('Shift++')).toBe(true);
            expect(image.zoomIn).toBeCalled();
        });
    });

    describe('isRotated()', () => {
        test('should return false if image is not rotated', () => {
            const result = image.isRotated();
            expect(result).toBe(false);
        });

        test('should return true if image is rotated', () => {
            image.currentRotationAngle = 90;
            const result = image.isRotated();
            expect(result).toBe(true);
        });
    });

    describe('getInitialAnnotationMode()', () => {
        test.each`
            mode                     | enableAnnotationsImageDiscoverability
            ${AnnotationMode.REGION} | ${true}
            ${AnnotationMode.NONE}   | ${false}
        `(
            'should return $mode if enableAnnotationsImageDiscoverability is $enableAnnotationsImageDiscoverability',
            ({ enableAnnotationsImageDiscoverability, mode }) => {
                image.options.enableAnnotationsImageDiscoverability = enableAnnotationsImageDiscoverability;

                expect(image.getInitialAnnotationMode()).toBe(mode);
            },
        );
    });

    describe('getTransformWidthAndHeight', () => {
        test('should return the same width & height if the image is not rotated', () => {
            const width = 100;
            const height = 200;
            const widthAndHeightObj = image.getTransformWidthAndHeight(width, height, false);
            expect(widthAndHeightObj).toEqual({
                width,
                height,
            });
        });

        test('should return swap the width & height if the image is rotated', () => {
            const width = 100;
            const height = 200;
            const widthAndHeightObj = image.getTransformWidthAndHeight(width, height, true);
            expect(widthAndHeightObj).toEqual({
                width: height,
                height: width,
            });
        });
    });

    describe('adjustImageZoomPadding()', () => {
        beforeEach(() => {
            // Set wrapper dimensions
            Object.defineProperty(image.wrapperEl, 'clientHeight', { value: 200 });
            Object.defineProperty(image.wrapperEl, 'clientWidth', { value: 100 });
            Object.defineProperty(image.wrapperEl, 'getBoundingClientRect', {
                value: () => ({
                    height: image.wrapperEl.clientHeight,
                    width: image.wrapperEl.clientWidth,
                }),
            });

            // Set image dimensions
            Object.defineProperty(image.imageEl, 'clientHeight', { value: 50 });
            Object.defineProperty(image.imageEl, 'clientWidth', { value: 25 });
            Object.defineProperty(image.imageEl, 'getBoundingClientRect', {
                value: () => ({
                    height: image.imageEl.clientHeight,
                    width: image.imageEl.clientWidth,
                }),
            });
        });

        test('should adjust zoom padding accordingly if image is rotated', () => {
            stubs.rotated = jest.spyOn(image, 'isRotated').mockReturnValue(true);
            image.adjustImageZoomPadding();
            expect(stubs.rotated).toBeCalled();
            expect(image.imageEl.style.left).toBe('37.5px');
            expect(image.imageEl.style.top).toBe('75px');
        });

        test('should adjust zoom padding accordingly if image is not rotated', () => {
            image.adjustImageZoomPadding();
            expect(image.imageEl.style.left).toBe('37.5px');
            expect(image.imageEl.style.top).toBe('75px');
        });
    });

    describe('bindDOMListeners()', () => {
        beforeEach(() => {
            image.isMobile = true;
            image.imageEl.addEventListener = jest.fn();
            stubs.listeners = image.imageEl.addEventListener;
        });

        test('should bind error and load listeners', () => {
            image.bindDOMListeners();
            expect(stubs.listeners).toBeCalledWith('load', image.finishLoading);
            expect(stubs.listeners).toBeCalledWith('error', image.handleImageDownloadError);
        });

        test('should bind all mobile listeners', () => {
            jest.spyOn(Browser, 'isIOS').mockReturnValue(true);
            image.bindDOMListeners();
            expect(stubs.listeners).toBeCalledWith('orientationchange', image.handleOrientationChange);
        });
    });

    describe('unbindDOMListeners()', () => {
        beforeEach(() => {
            stubs.removeEventListener = jest.spyOn(document, 'removeEventListener');
            image.imageEl.removeEventListener = jest.fn();
            image.isMobile = true;
            stubs.listeners = image.imageEl.removeEventListener;
        });

        test('should unbind all default image listeners', () => {
            image.unbindDOMListeners();
            expect(stubs.listeners).toBeCalledWith('load', image.finishLoading);
            expect(stubs.listeners).toBeCalledWith('error', image.handleImageDownloadError);
        });

        test('should unbind all mobile listeners', () => {
            jest.spyOn(Browser, 'isIOS').mockReturnValue(true);
            image.unbindDOMListeners();
            expect(stubs.listeners).toBeCalledWith('orientationchange', image.handleOrientationChange);
        });
    });

    describe('handleMouseUp()', () => {
        beforeEach(() => {
            stubs.pan = jest.spyOn(image, 'stopPanning');
            stubs.zoom = jest.spyOn(image, 'zoom');
            image.isPanning = false;
        });

        test('should do nothing if incorrect click type', () => {
            const event = {
                button: 3,
                ctrlKey: null,
                metaKey: null,
                clientX: 1,
                clientY: 1,
                preventDefault: jest.fn(),
            };
            image.handleMouseUp(event);
            event.button = 1;
            event.ctrlKey = 'blah';
            image.handleMouseUp(event);
            event.ctrlKey = null;
            event.metaKey = 'blah';
            image.handleMouseUp(event);
            expect(stubs.zoom).not.toBeCalled();
        });

        test('should zoom in if zoomable but not pannable', () => {
            const event = {
                button: 1,
                ctrlKey: null,
                metaKey: null,
                clientX: 1,
                clientY: 1,
                preventDefault: jest.fn(),
            };
            image.isZoomable = true;
            image.handleMouseUp(event);
            expect(stubs.zoom).toBeCalledWith('in');
        });

        test('should reset zoom if mouseup was not due to end of panning', () => {
            const event = {
                button: 1,
                ctrlKey: null,
                metaKey: null,
                clientX: 1,
                clientY: 1,
                preventDefault: jest.fn(),
            };
            image.isZoomable = false;
            image.didPan = false;
            image.handleMouseUp(event);
            expect(stubs.zoom).toBeCalledWith('reset');
        });

        test('should not zoom if mouse up was due to end of panning', () => {
            const event = {
                button: 1,
                ctrlKey: null,
                metaKey: null,
                clientX: 1,
                clientY: 1,
                preventDefault: jest.fn(),
            };
            image.isZoomable = false;
            image.didPan = true;
            image.handleMouseUp(event);
            expect(stubs.zoom).not.toBeCalled();
        });
    });

    describe('handleOrientationChange()', () => {
        test('should adjust zoom padding and set scale', () => {
            stubs.padding = jest.spyOn(image, 'adjustImageZoomPadding');
            jest.spyOn(image, 'emit');
            image.handleOrientationChange();
            expect(stubs.padding).toBeCalled();
            expect(image.emit).toBeCalledWith('scale', {
                scale: expect.anything(),
                rotationAngle: expect.any(Number),
            });
        });
    });

    describe('handleAssetAndRepLoad', () => {
        test('should setup image src', () => {
            jest.spyOn(image, 'startLoadTimer').mockImplementation();

            const url = 'https://www.box.com/foo';
            image.imageEl = document.createElement('img');
            image.handleAssetAndRepLoad(url);

            expect(image.startLoadTimer).toBeCalled();
            expect(image.imageEl.src).toBe(url);
        });

        test('should leave finishLoading to the load event even if the image is already complete', () => {
            jest.spyOn(image, 'startLoadTimer').mockImplementation();
            jest.spyOn(image, 'finishLoading').mockImplementation();

            const url = 'https://www.box.com/foo';
            image.imageEl = document.createElement('img');
            Object.defineProperty(image.imageEl, 'complete', { value: true });

            image.handleAssetAndRepLoad(url);

            expect(image.finishLoading).not.toHaveBeenCalled();
        });
    });

    describe('finishLoading', () => {
        test('should call hidePreviewMask', () => {
            jest.spyOn(image, 'hidePreviewMask').mockImplementation();
            const superFinishLoading = jest
                .spyOn(Object.getPrototypeOf(ImageViewer.prototype), 'finishLoading')
                .mockImplementation();

            image.finishLoading();

            expect(image.hidePreviewMask).toHaveBeenCalled();
            superFinishLoading.mockRestore();
        });

        test('should call super.finishLoading', () => {
            jest.spyOn(image, 'hidePreviewMask').mockImplementation();
            const superFinishLoading = jest
                .spyOn(Object.getPrototypeOf(ImageViewer.prototype), 'finishLoading')
                .mockImplementation();

            image.finishLoading();

            expect(superFinishLoading).toHaveBeenCalled();
            superFinishLoading.mockRestore();
        });

        test('should return the result of super.finishLoading', () => {
            jest.spyOn(image, 'hidePreviewMask').mockImplementation();
            const expectedResult = 'test-result';
            const superFinishLoading = jest
                .spyOn(Object.getPrototypeOf(ImageViewer.prototype), 'finishLoading')
                .mockReturnValue(expectedResult);

            const result = image.finishLoading();

            expect(result).toBe(expectedResult);
            superFinishLoading.mockRestore();
        });

        test.each`
            isEnabled | expectedCalls
            ${true}   | ${1}
            ${false}  | ${0}
        `(
            'should reveal the image on load $expectedCalls times when the transition is $isEnabled',
            ({ isEnabled, expectedCalls }) => {
                jest.spyOn(image, 'hidePreviewMask').mockImplementation();
                jest.spyOn(image, 'featureEnabled').mockImplementation(
                    feature => isEnabled && feature === 'imageNavigationTransition.enabled',
                );
                const superFinishLoading = jest
                    .spyOn(Object.getPrototypeOf(ImageViewer.prototype), 'finishLoading')
                    .mockImplementation();
                image.options.collection = ['1', '2'];
                image.rootEl = { parentElement: { parentElement: containerEl } };

                image.finishLoading();
                image.emit(VIEWER_EVENT.load);
                image.emit(VIEWER_EVENT.load);

                expect(revealImage).toHaveBeenCalledTimes(expectedCalls);
                if (expectedCalls) {
                    expect(revealImage).toHaveBeenCalledWith({
                        collection: ['1', '2'],
                        fileId: '1',
                        hostEl: containerEl,
                        imageEl: image.imageEl,
                        viewerEl: image.wrapperEl,
                    });
                }
                superFinishLoading.mockRestore();
            },
        );

        test('should not finish loading again once the viewer has loaded', () => {
            jest.spyOn(image, 'hidePreviewMask').mockImplementation();
            const superFinishLoading = jest
                .spyOn(Object.getPrototypeOf(ImageViewer.prototype), 'finishLoading')
                .mockImplementation();
            image.loaded = true;

            image.finishLoading();

            expect(image.hidePreviewMask).not.toHaveBeenCalled();
            expect(superFinishLoading).not.toHaveBeenCalled();
            superFinishLoading.mockRestore();
        });

        test('should call emitFirstRenderMetric from base class', () => {
            jest.spyOn(image, 'hidePreviewMask').mockImplementation();
            jest.spyOn(Object.getPrototypeOf(ImageViewer.prototype), 'finishLoading').mockImplementation();
            jest.spyOn(image, 'emitFirstRenderMetric').mockImplementation();

            image.finishLoading();

            expect(image.emitFirstRenderMetric).toHaveBeenCalled();
        });

        test('should emit first render time metric when timer is available', () => {
            const mockTime = {
                elapsed: 250,
            };

            jest.spyOn(image, 'emitMetric').mockImplementation();
            jest.spyOn(Timer, 'createTag').mockReturnValue('test-tag');
            jest.spyOn(Timer, 'stop').mockReturnValue(mockTime);

            image.emitFirstRenderMetric();

            expect(Timer.createTag).toHaveBeenCalledWith('1', FIRST_RENDER_METRIC);
            expect(Timer.stop).toHaveBeenCalledWith('test-tag');
            expect(image.emitMetric).toHaveBeenCalledWith(LOAD_METRIC.firstRenderTime, 250);
            expect(image.firstRenderEmitted).toBe(true);
        });

        test('should not emit first render time metric multiple times', () => {
            const mockTime = {
                elapsed: 250,
            };

            jest.spyOn(image, 'emitMetric').mockImplementation();
            jest.spyOn(Timer, 'createTag').mockReturnValue('test-tag');
            jest.spyOn(Timer, 'stop').mockReturnValue(mockTime);

            // Call emitFirstRenderMetric twice
            image.emitFirstRenderMetric();
            image.emitFirstRenderMetric();

            expect(image.emitMetric).toHaveBeenCalledTimes(1);
            expect(image.emitMetric).toHaveBeenCalledWith(LOAD_METRIC.firstRenderTime, 250);
        });

        test('should not emit metric if timer returns no elapsed time', () => {
            const mockTime = {
                elapsed: undefined,
            };

            jest.spyOn(image, 'emitMetric').mockImplementation();
            jest.spyOn(Timer, 'createTag').mockReturnValue('test-tag');
            jest.spyOn(Timer, 'stop').mockReturnValue(mockTime);

            image.emitFirstRenderMetric();

            expect(image.emitMetric).not.toHaveBeenCalled();
        });

        test('should not stop the timer if the viewer is destroyed', () => {
            jest.spyOn(image, 'emitMetric').mockImplementation();
            jest.spyOn(Timer, 'stop');
            image.destroyed = true;

            image.emitFirstRenderMetric();

            expect(Timer.stop).not.toHaveBeenCalled();
            expect(image.emitMetric).not.toHaveBeenCalled();
        });
    });

    describe('handleAnnotationColorChange', () => {
        beforeEach(() => {
            image.annotationModule = {
                setColor: jest.fn(),
            };
            image.annotator = {
                emit: jest.fn(),
            };
            image.renderUI = jest.fn();
        });

        test('should call setColor and renderUI, and emit color', () => {
            const color = '#fff';
            image.handleAnnotationColorChange(color);

            expect(image.annotationModule.setColor).toBeCalledWith(color);
            expect(image.annotator.emit).toBeCalledWith(ANNOTATOR_EVENT.setColor, color);
            expect(image.renderUI).toHaveBeenCalled();
        });
    });

    describe('handleAnnotationControlsClick', () => {
        beforeEach(() => {
            image.annotator = {
                toggleAnnotationMode: jest.fn(),
            };
            image.processAnnotationModeChange = jest.fn();
        });

        test('should call toggleAnnotationMode and processAnnotationModeChange', () => {
            image.handleAnnotationControlsClick({ mode: AnnotationMode.REGION });

            expect(image.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.REGION);
            expect(image.processAnnotationModeChange).toBeCalledWith(AnnotationMode.REGION);

            image.handleAnnotationControlsClick({ mode: AnnotationMode.REGION });

            expect(image.annotator.toggleAnnotationMode).toBeCalledWith(AnnotationMode.NONE);
            expect(image.processAnnotationModeChange).toBeCalledWith(AnnotationMode.NONE);
        });
    });

    describe('getViewportDimensions', () => {
        test('should return width and height', () => {
            image.wrapperEl = document.createElement('img');
            Object.defineProperty(image.wrapperEl, 'clientWidth', { value: 100 });
            Object.defineProperty(image.wrapperEl, 'clientHeight', { value: 100 });

            const result = image.getViewportDimensions();

            expect(result).toEqual({ width: 70, height: 70 });
        });
    });

    describe('handleZoomEvent', () => {
        beforeEach(() => {
            image = new ImageViewer({
                container: containerEl,
                enableAnnotationsImageDiscoverability: true,
                file: {
                    id: '1',
                    file_version: {
                        id: '1',
                    },
                },
                viewer: {
                    NAME: 'Image',
                    ASSET: '1.png',
                },
                representation: {
                    content: {
                        url_template: 'foo',
                    },
                },
            });
            image.containerEl = containerEl;
            image.setup();
            image.wrapperEl = document.createElement('img');

            Object.defineProperty(image.wrapperEl, 'clientWidth', { value: 100 });
            Object.defineProperty(image.wrapperEl, 'clientHeight', { value: 100 });
            jest.spyOn(image, 'processAnnotationModeChange');
        });

        test('should not call getViewportDimensions if type is undefined', () => {
            const width = 100;
            const height = 100;
            image.getViewportDimensions = jest.fn();

            image.handleZoomEvent({ newScale: [width, height], type: undefined });

            expect(image.getViewportDimensions).not.toHaveBeenCalled();
        });

        test.each`
            currentState                   | height | width
            ${AnnotationState.REGION}      | ${110} | ${110}
            ${AnnotationState.REGION}      | ${60}  | ${60}
            ${AnnotationState.REGION_TEMP} | ${60}  | ${60}
        `(
            'should not call processAnnotationModeChange when height is $height and width is $width and currentState is $currentState',
            ({ currentState, height, width }) => {
                image.annotationControlsFSM = new AnnotationControlsFSM(currentState);

                image.handleZoomEvent({ newScale: [width, height], type: 'in' });

                expect(image.processAnnotationModeChange).not.toHaveBeenCalled();
            },
        );

        test('should call processAnnotationModeChange and toggleAnnotationMode if image does overflow the viewport and currentState is REGION_TEMP', () => {
            const width = 110;
            const height = 110;
            image.annotator = {
                toggleAnnotationMode: jest.fn(),
            };

            image.handleZoomEvent({ newScale: [width, height], type: 'in' });

            expect(image.processAnnotationModeChange).toHaveBeenCalled();
            expect(image.annotator.toggleAnnotationMode).toHaveBeenCalled();
            expect(image.containerEl.getAttribute('data-resin-discoverability')).toBe('false');
        });
    });

    describe('updateDiscoverabilityResinTag()', () => {
        const REMAINING_STATES = Object.values(AnnotationState).filter(state => state !== AnnotationState.REGION_TEMP);

        beforeEach(() => {
            image.containerEl = document.createElement('div');
        });

        test.each(Object.values(AnnotationState))(
            'should set resin tag to false if enableAnnotationsImageDiscoverability is false even if state=%s',
            state => {
                image.options.enableAnnotationsImageDiscoverability = false;
                image.annotationControlsFSM = new AnnotationControlsFSM(state);

                image.updateDiscoverabilityResinTag();

                expect(image.containerEl.getAttribute('data-resin-discoverability')).toBe('false');
            },
        );

        test.each(REMAINING_STATES)(
            'should set resin tag to false if enableAnnotationsImageDiscoverability is true but state is %s',
            state => {
                image.options.enableAnnotationsImageDiscoverability = true;
                image.annotationControlsFSM = new AnnotationControlsFSM(state);

                image.updateDiscoverabilityResinTag();

                expect(image.containerEl.getAttribute('data-resin-discoverability')).toBe('false');
            },
        );

        test('should set resin tag to true if enableDiscoverability is true and state is REGION_TEMP', () => {
            image.options.enableAnnotationsImageDiscoverability = true;
            image.annotationControlsFSM = new AnnotationControlsFSM(AnnotationState.REGION_TEMP);

            image.updateDiscoverabilityResinTag();

            expect(image.containerEl.getAttribute('data-resin-discoverability')).toBe('true');
        });
    });

    describe('handleAnnotationCreateEvent()', () => {
        beforeEach(() => {
            image.annotator = {
                emit: jest.fn(),
            };
            image.annotationControls = {
                destroy: jest.fn(),
                setMode: jest.fn(),
            };
            image.processAnnotationModeChange = jest.fn();
        });

        const createEvent = status => ({
            annotation: { id: '123' },
            meta: {
                status,
            },
        });

        ['error', 'pending'].forEach(status => {
            test(`should not do anything if status is ${status}`, () => {
                const event = createEvent(status);
                image.handleAnnotationCreateEvent(event);

                expect(image.annotator.emit).not.toBeCalled();
            });
        });

        test('should reset controls if status is success', () => {
            const event = createEvent('success');
            image.handleAnnotationCreateEvent(event);

            expect(image.annotator.emit).toBeCalledWith('annotations_active_set', '123');
        });
    });

    describe('applyCursorFtux()', () => {
        beforeEach(() => {
            image.containerEl = {
                classList: {
                    add: jest.fn(),
                    remove: jest.fn(),
                },
                removeEventListener: jest.fn(),
            };
            image.annotationControlsFSM = new AnnotationControlsFSM(AnnotationState.REGION);
        });

        test('should add CLASS_ANNOTATIONS_IMAGE_FTUX_CURSOR_SEEN to the container classList if the cache contains IMAGE_FTUX_CURSOR_SEEN_KEY', () => {
            image.cache.get = jest.fn().mockImplementation(() => true);

            image.applyCursorFtux();

            expect(image.containerEl.classList.add).toBeCalledWith(CLASS_ANNOTATIONS_IMAGE_FTUX_CURSOR_SEEN);
        });

        test('should set IMAGE_FTUX_CURSOR_SEEN_KEY in cache if the cache does not contain IMAGE_FTUX_CURSOR_SEEN_KEY', () => {
            image.cache.get = jest.fn().mockImplementation(() => false);

            image.applyCursorFtux();

            expect(image.cache.set).toBeCalledWith(IMAGE_FTUX_CURSOR_SEEN_KEY, true, true);
        });
    });

    describe('isDiscoverabilityEnabled()', () => {
        test.each`
            canShow  | enableAnnotationsImageDiscoverability | result
            ${true}  | ${true}                               | ${false}
            ${true}  | ${false}                              | ${false}
            ${false} | ${true}                               | ${true}
            ${false} | ${false}                              | ${false}
        `(
            'should return correct value for isDiscoverabilityEnabled',
            ({ canShow, enableAnnotationsImageDiscoverability, result }) => {
                image.options.experiences = {
                    tooltipFlowAnnotationsExperience: {
                        canShow,
                    },
                };
                image.options.enableAnnotationsImageDiscoverability = enableAnnotationsImageDiscoverability;

                expect(image.isDiscoverabilityEnabled()).toBe(result);
            },
        );
    });
});
