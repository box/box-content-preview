import { bpDurationMedium } from '@box/blueprint-web-assets/tokens/tokens';

// Blueprint has no symmetric ease-in-out curve for on-screen movement.
const ROTATE_EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)';
const rotations = new WeakMap();

// The diagonal stays constant across a quarter turn unless the viewer also resizes.
function diagonal(element) {
    return Math.hypot(element.offsetWidth, element.offsetHeight);
}

function center(element) {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
}

// Measure the displayed position, then let the viewer lay out the final orientation
// without an intermediate transform affecting scroll offsets or annotation bounds.
export default function prepareRotation(element, event) {
    if (!element?.animate || !('rotate' in element.style)) {
        return null;
    }

    const previous = rotations.get(element);
    if (!event?.detail || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        previous?.cancel();
        rotations.delete(element);
        return null;
    }

    const before = center(element);
    const style = previous ? window.getComputedStyle(element) : null;
    const remaining = parseFloat(style?.rotate) || 0;
    const initialSize = diagonal(element) * (parseFloat(style?.scale) || 1);
    previous?.cancel();

    return () => {
        const after = center(element);
        const translate = `${before.x - after.x}px ${before.y - after.y}px`;
        // PDF.js can refit the page as it swaps width and height.
        const finalSize = diagonal(element);
        if (!initialSize || !finalSize) {
            return;
        }
        const scale = initialSize / finalSize;
        const animation = element.animate(
            [
                { translate, rotate: `${remaining + 90}deg`, scale: String(scale) },
                { translate: '0px 0px', rotate: '0deg', scale: '1' },
            ],
            { duration: parseFloat(bpDurationMedium), easing: ROTATE_EASE_IN_OUT },
        );
        rotations.set(element, animation);
        animation.onfinish = () => {
            if (rotations.get(element) === animation) {
                rotations.delete(element);
            }
        };
    };
}
