import { applyFieldBorders, lockFormField, preventFormFieldDefault } from '../formFields';

describe('formFields', () => {
    describe('preventFormFieldDefault()', () => {
        const dispatchCancelableEvent = (target: Node): Event => {
            const event = new Event('dragstart', { bubbles: true, cancelable: true });
            target.dispatchEvent(event);
            return event;
        };

        beforeEach(() => {
            document.body.addEventListener('dragstart', preventFormFieldDefault);
        });

        afterEach(() => {
            document.body.removeEventListener('dragstart', preventFormFieldDefault);
            document.body.innerHTML = '';
        });

        test('should prevent events from elements inside the annotation layer', () => {
            document.body.innerHTML = '<div class="annotationLayer"><textarea></textarea></div>';

            expect(dispatchCancelableEvent(document.querySelector('textarea') as Node).defaultPrevented).toBe(true);
        });

        test('should prevent events from text nodes inside the annotation layer', () => {
            document.body.innerHTML = '<div class="annotationLayer"></div>';
            const textNode = document.createTextNode('popup text');
            document.querySelector('.annotationLayer')?.appendChild(textNode);

            expect(dispatchCancelableEvent(textNode).defaultPrevented).toBe(true);
        });

        test('should leave events outside the annotation layer alone', () => {
            document.body.innerHTML = '<div class="textLayer"><span></span></div>';

            expect(dispatchCancelableEvent(document.querySelector('span') as Node).defaultPrevented).toBe(false);
        });
    });

    describe('applyFieldBorders()', () => {
        let layerEl: HTMLElement;

        const getContainer = (id: string): HTMLElement =>
            layerEl.querySelector(`[data-annotation-id="${id}"]`) as HTMLElement;

        beforeEach(() => {
            layerEl = document.createElement('div');
            layerEl.innerHTML = `
                <div class="annotationLayer">
                    <section class="textWidgetAnnotation" data-annotation-id="text"><textarea></textarea></section>
                    <section class="choiceWidgetAnnotation" data-annotation-id="choice"><select></select></section>
                    <section class="textWidgetAnnotation" data-annotation-id="uncolored"><input /></section>
                    <section class="textWidgetAnnotation hasOwnCanvas" data-annotation-id="painted"><input /></section>
                    <section class="buttonWidgetAnnotation checkBox" data-annotation-id="checkbox"><input type="checkbox" /></section>
                    <section class="textWidgetAnnotation" data-annotation-id="declared" style="border-width: 3px"><input /></section>
                </div>
            `;
        });

        const blackStroke = new Uint8ClampedArray([0, 0, 0]);
        const fieldObjects = new Map([
            ['choice', [{ id: 'choice', strokeColor: new Uint8ClampedArray([255, 0, 0]) }]],
            ['checkbox', [{ id: 'checkbox', strokeColor: blackStroke }]],
            ['declared', [{ id: 'declared', strokeColor: blackStroke }]],
            ['painted', [{ id: 'painted', strokeColor: blackStroke }]],
            ['text', [{ id: 'text', strokeColor: blackStroke }]],
            ['uncolored', [{ id: 'uncolored', strokeColor: null }]],
        ]);

        test('should border text and choice fields in their PDF border color', () => {
            applyFieldBorders(layerEl, fieldObjects);

            expect(getContainer('text').style.borderColor).toBe('rgb(0, 0, 0)');
            expect(getContainer('choice').style.borderColor).toBe('rgb(255, 0, 0)');
            expect(getContainer('text').style.borderStyle).toBe('solid');
        });

        test.each(['uncolored', 'painted', 'checkbox'])('should leave the %s field unbordered', id => {
            applyFieldBorders(layerEl, fieldObjects);

            expect(getContainer(id).style.borderStyle).toBe('');
        });

        test('should keep a border pdf.js already drew from the PDF', () => {
            applyFieldBorders(layerEl, fieldObjects);

            expect(getContainer('declared').style.borderWidth).toBe('3px');
            expect(getContainer('declared').style.borderStyle).toBe('');
        });

        test('should do nothing without field objects', () => {
            applyFieldBorders(layerEl, null);

            expect(getContainer('text').style.borderStyle).toBe('');
        });
    });

    describe('lockFormField()', () => {
        test.each(['textarea', 'input'])('should make a %s read-only but enabled', tagName => {
            const field = document.createElement(tagName) as HTMLInputElement | HTMLTextAreaElement;
            field.disabled = true;
            lockFormField(field);

            expect(field.readOnly).toBe(true);
            expect(field.disabled).toBe(false);
        });

        test.each(['checkbox', 'radio'])('should disable a %s input', type => {
            const field = document.createElement('input');
            field.type = type;
            lockFormField(field);

            expect(field.disabled).toBe(true);
        });

        test('should disable a select', () => {
            const field = document.createElement('select');
            lockFormField(field);

            expect(field.disabled).toBe(true);
        });
    });
});
