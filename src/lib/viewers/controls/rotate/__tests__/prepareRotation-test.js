import { bpDurationMedium } from '@box/blueprint-web-assets/tokens/tokens';
import prepareRotation from '../prepareRotation';

describe('prepareRotation', () => {
    const { matchMedia } = window;
    const click = { detail: 1 };
    let element;
    let cancel;

    beforeEach(() => {
        window.matchMedia = jest.fn().mockReturnValue({ matches: false });
        element = document.createElement('div');
        element.style.rotate = 'none';
        cancel = jest.fn();
        element.animate = jest.fn().mockReturnValue({ cancel });
        Object.defineProperty(element, 'offsetWidth', { value: 400, configurable: true });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        window.matchMedia = matchMedia;
    });

    test('animates from the previous center and scale after the viewer refits a page', () => {
        jest.spyOn(element, 'getBoundingClientRect')
            .mockReturnValueOnce({ left: 0, top: 0, width: 400, height: 200 })
            .mockReturnValue({ left: 0, top: 0, width: 100, height: 200 });
        const animate = prepareRotation(element, click);
        Object.defineProperty(element, 'offsetWidth', { value: 200 });
        animate();

        expect(element.animate).toHaveBeenCalledWith(
            [
                { translate: '150px 0px', rotate: '90deg', scale: '2' },
                { translate: '0px 0px', rotate: '0deg', scale: '1' },
            ],
            { duration: parseFloat(bpDurationMedium), easing: 'cubic-bezier(0.65, 0, 0.35, 1)' },
        );
    });

    test('continues a partial turn when clicked again', () => {
        prepareRotation(element, click)();
        jest.spyOn(window, 'getComputedStyle').mockReturnValue({ rotate: '35deg', scale: '1' });
        const animate = prepareRotation(element, click);
        expect(cancel).toHaveBeenCalled();
        animate();
        expect(element.animate.mock.calls[1][0][0].rotate).toBe('125deg');
    });

    test('turns companion elements with the same motion and cancels them together', () => {
        const layerCancel = jest.fn();
        const layer = document.createElement('div');
        layer.animate = jest.fn().mockReturnValue({ cancel: layerCancel });

        prepareRotation(element, click)([layer, document.createElement('div')]);

        expect(layer.animate).toHaveBeenCalledWith(...element.animate.mock.calls[0]);
        expect(prepareRotation(element)).toBeNull();
        expect(layerCancel).toHaveBeenCalledTimes(1);
    });

    test('forgets a turn once it finishes', () => {
        const getComputedStyle = jest.spyOn(window, 'getComputedStyle');
        prepareRotation(element, click)();
        element.animate.mock.results[0].value.onfinish();

        prepareRotation(element, click);

        expect(getComputedStyle).not.toHaveBeenCalled();
    });

    test('skips motion when the element has no size', () => {
        Object.defineProperty(element, 'offsetWidth', { value: 0 });
        prepareRotation(element, click)();
        expect(element.animate).not.toHaveBeenCalled();
    });

    test('cancels an unfinished turn when a shortcut rotates immediately', () => {
        prepareRotation(element, click)();
        expect(prepareRotation(element)).toBeNull();
        expect(cancel).toHaveBeenCalledTimes(1);
    });

    test('skips animation when the browser lacks Web Animations', () => {
        element.animate = undefined;
        expect(prepareRotation(element, click)).toBeNull();
    });

    test('skips motion for keyboard activation or reduced motion', () => {
        expect(prepareRotation(element, { detail: 0 })).toBeNull();
        window.matchMedia.mockReturnValue({ matches: true });
        expect(prepareRotation(element, click)).toBeNull();
    });
});
