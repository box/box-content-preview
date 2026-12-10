const BORDERED_FIELD_CONTAINER_SELECTOR =
    '.annotationLayer :is(.textWidgetAnnotation, .choiceWidgetAnnotation):not(.hasOwnCanvas)';
const DEFAULT_FIELD_BORDER_WIDTH = 'calc(1px * var(--total-scale-factor))';
const TOGGLE_INPUT_TYPES = ['checkbox', 'radio'];

export const FORM_FIELD_COPY_EVENTS = ['copy', 'cut', 'dragstart'];

export const FORM_FIELD_SELECTOR = '.annotationLayer :is(input, select, textarea)';

export type FormField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Shape of pdf.js `PDFDocumentProxy.getFieldObjects()`, keyed by field name; `strokeColor` is RGB in 0-255 */
export type FieldObjects = ReadonlyMap<string, ReadonlyArray<{ id: string; strokeColor?: Uint8ClampedArray | null }>>;

export const preventFormFieldDefault = (event: Event): void => {
    const { target } = event;
    const targetEl = target instanceof Text ? target.parentElement : target;

    if (targetEl instanceof Element && targetEl.closest('.annotationLayer')) {
        event.preventDefault();
    }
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
