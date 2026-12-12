const BORDERED_FIELD_CONTAINER_SELECTOR =
    '.annotationLayer :is(.textWidgetAnnotation, .choiceWidgetAnnotation):not(.hasOwnCanvas)';
const DEFAULT_FIELD_BORDER_WIDTH = 'calc(1px * var(--total-scale-factor))';
const LINK_ANNOTATION_SELECTOR = '.annotationLayer .linkAnnotation[data-annotation-id]';
const RESET_FORM_BUTTON_ATTRIBUTE = 'data-bp-reset-form';
const RESET_FORM_CHECKED_ATTRIBUTE = 'data-bp-reset-form-checked';
const UNCHECKED_LINK_SELECTOR = `.annotationLayer:not([${RESET_FORM_CHECKED_ATTRIBUTE}]) .linkAnnotation`;
const SCROLLING_OVERFLOW_VALUES = ['auto', 'scroll'];
// Treats an element within 1px of either end as at that end; zoomed fields report fractional offsets against
// whole-pixel sizes
const SCROLL_END_TOLERANCE_PX = 1;
const TOGGLE_INPUT_TYPES = ['checkbox', 'radio'];
const WHEEL_LINE_HEIGHT_PX = 16;

export const ANNOTATION_POPUP_SELECTOR = '.ba-Layer--popup';

export const FORM_FIELD_COPY_EVENTS = ['copy', 'cut', 'dragstart'];

export const FORM_FIELD_SELECTOR = '.annotationLayer :is(input, select, textarea)';

export const SCROLLABLE_FORM_FIELD_SELECTOR = '.annotationLayer :is(textarea, input[type="text"], select[size])';

export type FormField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Shape of pdf.js `PDFDocumentProxy.getFieldObjects()`, keyed by field name; `strokeColor` is RGB in 0-255 */
export type FieldObjects = ReadonlyMap<string, ReadonlyArray<{ id: string; strokeColor?: Uint8ClampedArray | null }>>;

/** Shape of pdf.js `PDFPageProxy.getAnnotations()` entries; `resetForm` is set on reset-form buttons */
export type PageAnnotations = ReadonlyArray<{ id: string; resetForm?: object | null }>;

export type ScrollAxis = 'x' | 'y';

export type WheelDelta = Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY'>;

export const preventFormFieldDefault = (event: Event): void => {
    const { target } = event;
    const targetEl = target instanceof Text ? target.parentElement : target;

    if (targetEl instanceof Element && targetEl.closest('.annotationLayer')) {
        event.preventDefault();
    }
};

export const hasLinkAnnotations = (layerEl: Element): boolean => !!layerEl.querySelector(LINK_ANNOTATION_SELECTOR);

/** Marks the page's reset-form buttons and releases its other links, which `blockResetFormClick` holds until then */
export const markResetFormButtons = (layerEl: Element, annotations?: PageAnnotations | null): void => {
    const resetFormIds = new Set(annotations?.filter(({ resetForm }) => resetForm).map(({ id }) => id));

    layerEl.querySelectorAll<HTMLElement>(LINK_ANNOTATION_SELECTOR).forEach(container => {
        if (resetFormIds.has(container.dataset.annotationId ?? '')) {
            container.setAttribute(RESET_FORM_BUTTON_ATTRIBUTE, '');
        }
    });
    layerEl.querySelector('.annotationLayer')?.setAttribute(RESET_FORM_CHECKED_ATTRIBUTE, '');
};

/**
 * Keeps locked fields' values; pdf.js reset-form actions write PDF defaults past readOnly and disabled. pdf.js
 * binds those actions before Preview can tell which links reset the form, so every link waits for its page check.
 */
export const blockResetFormClick = (event: Event): void => {
    const { target } = event;

    if (target instanceof Element && target.closest(`[${RESET_FORM_BUTTON_ATTRIBUTE}], ${UNCHECKED_LINK_SELECTOR}`)) {
        event.preventDefault();
        event.stopPropagation();
    }
};

export const isPointInRect = (
    x: number,
    y: number,
    { bottom, left, right, top }: Pick<DOMRectReadOnly, 'bottom' | 'left' | 'right' | 'top'>,
): boolean => x >= left && x <= right && y >= top && y <= bottom;

export const getWheelDeltaPx = (
    { deltaMode, deltaX, deltaY }: WheelDelta,
    field: Element,
): Pick<WheelDelta, 'deltaX' | 'deltaY'> => {
    if (deltaMode === WheelEvent.DOM_DELTA_LINE) {
        return { deltaX: deltaX * WHEEL_LINE_HEIGHT_PX, deltaY: deltaY * WHEEL_LINE_HEIGHT_PX };
    }
    if (deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        return { deltaX: deltaX * field.clientWidth, deltaY: deltaY * field.clientHeight };
    }
    return { deltaX, deltaY };
};

export const canScrollInDirection = (element: Element, axis: ScrollAxis, delta: number): boolean => {
    const isVertical = axis === 'y';
    const { overflowX, overflowY } = getComputedStyle(element);
    const scrollOffset = isVertical ? element.scrollTop : element.scrollLeft;
    const visibleSize = isVertical ? element.clientHeight : element.clientWidth;
    const contentSize = isVertical ? element.scrollHeight : element.scrollWidth;

    if ((isVertical ? overflowY : overflowX) === 'hidden') {
        return false;
    }
    const remainingScroll = contentSize - visibleSize - scrollOffset;
    return (
        (delta > 0 && remainingScroll > SCROLL_END_TOLERANCE_PX) ||
        (delta < 0 && scrollOffset > SCROLL_END_TOLERANCE_PX)
    );
};

export const isWithinScrollableElement = (
    element: Element | null,
    boundaryEl: Element,
    axis: ScrollAxis,
    delta: number,
): boolean => {
    for (let currentEl = element; currentEl && currentEl !== boundaryEl; currentEl = currentEl.parentElement) {
        const overflow = getComputedStyle(currentEl)[axis === 'y' ? 'overflowY' : 'overflowX'];
        if (SCROLLING_OVERFLOW_VALUES.includes(overflow) && canScrollInDirection(currentEl, axis, delta)) {
            return true;
        }
    }
    return false;
};

/**
 * Draws each text and choice field's PDF border color around its HTML control. pdf.js draws a border only
 * for a nonzero /BS or /Border width, which many PDFs omit or set to 0 while their painted appearance has one.
 */
export const applyFieldBorders = (layerEl: Element, fieldObjects?: FieldObjects | null): void => {
    const borderColors = new Map(
        Array.from(fieldObjects?.values() ?? []).flatMap(widgets =>
            widgets.flatMap(
                ({ id, strokeColor }): Array<[string, string]> =>
                    strokeColor?.length === 3 ? [[id, `rgb(${strokeColor.join(', ')})`]] : [],
            ),
        ),
    );

    layerEl.querySelectorAll<HTMLElement>(BORDERED_FIELD_CONTAINER_SELECTOR).forEach(container => {
        const borderColor = borderColors.get(container.dataset.annotationId ?? '');
        if (borderColor && !container.style.borderWidth) {
            Object.assign(container.style, {
                borderColor,
                borderStyle: 'solid',
                borderWidth: DEFAULT_FIELD_BORDER_WIDTH,
            });
        }
    });
};

export const lockFormField = (field: FormField): void => {
    if (field instanceof HTMLSelectElement || TOGGLE_INPUT_TYPES.includes(field.type)) {
        field.disabled = true;
        return;
    }

    // Keeps PDF read-only fields scrollable, since Chromium and WebKit do not wheel-scroll disabled textareas
    field.disabled = false;
    field.readOnly = true;
};
