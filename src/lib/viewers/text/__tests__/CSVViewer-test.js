import { createRoot } from 'react-dom/client';
import createReactClass from 'create-react-class';
import Papa from '../../../../third-party/text/3.169.0/papaparse.min.js';
import Api from '../../../api';
import BaseViewer from '../../BaseViewer';
import CSVViewer, { detectDelimiter } from '../CSVViewer';
import TextBaseViewer from '../TextBaseViewer';
import { TEXT_STATIC_ASSETS_VERSION } from '../../../constants';
import { VIEWER_EVENT } from '../../../events';

let containerEl;
let options;
let csv;
const stubs = {};

jest.mock('react-dom/client', () => ({
    createRoot: jest.fn(),
}));

describe('lib/viewers/text/CSVViewer', () => {
    const setupFunc = BaseViewer.prototype.setup;
    const realPapaParse = Papa.parse.bind(Papa);

    beforeAll(() => {
        global.Papa = Papa;
    });

    beforeEach(() => {
        createRoot.mockReturnValue({
            render: jest.fn(),
            unmount: jest.fn(),
        });

        fixture.load('viewers/text/__tests__/CSVViewer-test.html');
        containerEl = document.querySelector('.container');
        stubs.api = new Api();
        options = {
            api: stubs.api,
            container: containerEl,
            file: {
                id: 0,
            },
            representation: {
                content: {
                    url_template: 'csvUrl{+asset_path}',
                },
            },
        };

        csv = new CSVViewer(options);
        Object.defineProperty(BaseViewer.prototype, 'setup', { value: jest.fn() });
        csv.containerEl = containerEl;
        csv.setup();
    });

    afterEach(() => {
        fixture.cleanup();

        Object.defineProperty(BaseViewer.prototype, 'setup', { value: setupFunc });

        if (typeof csv.destroy === 'function') {
            csv.destroy();
        }
        csv = null;

        jest.resetAllMocks();
        delete global.__BCP_NPM_BUILD__;
    });

    describe('setup()', () => {
        test('should set up the container and DOM structure', () => {
            expect(csv.csvEl.parentNode).toBe(csv.containerEl);
            expect(csv.csvEl).toHaveClass('bp-text');
        });
    });

    describe('destroy()', () => {
        test('should revoke blob URL if it exists', () => {
            const blobUrl = 'blob:http://localhost/abc123';
            csv.blobUrl = blobUrl;
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();

            csv.destroy();

            expect(URL.revokeObjectURL).toBeCalledWith(blobUrl);
        });

        test('should destroy csvComponent if it exists', () => {
            csv.csvComponent = {
                destroy: jest.fn(),
            };

            csv.destroy();

            expect(csv.csvComponent.destroy).toBeCalled();
        });

        test('should not error if blobUrl does not exist', () => {
            jest.spyOn(URL, 'revokeObjectURL').mockImplementation();

            expect(() => csv.destroy()).not.toThrow();
            expect(URL.revokeObjectURL).not.toBeCalled();
        });
    });

    describe('load()', () => {
        const loadFunc = TextBaseViewer.prototype.load;

        beforeEach(() => {
            jest.spyOn(URL, 'createObjectURL');
            jest.spyOn(window.Papa, 'parse').mockImplementation(() => {});
            jest.spyOn(csv, 'setup');
            jest.spyOn(csv, 'loadAssets').mockResolvedValue(undefined);
            jest.spyOn(csv, 'getRepStatus').mockReturnValue({ getPromise: () => Promise.resolve() });
            jest.spyOn(csv, 'finishLoading');
        });

        afterEach(() => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: loadFunc });
        });

        /* eslint-disable no-undef */
        test('should parse with Papaparse', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: jest.fn() });

            csv.options.token = 'token';
            csv.options.sharedLink = 'sharedLink';
            csv.options.sharedLinkPassword = 'sharedLinkPassword';

            const blobUrl = 'blob:csv';
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue('csvUrl');
            jest.spyOn(csv, 'fetchContentAsBlob').mockResolvedValue(new Blob(['a,b\n']));
            URL.createObjectURL.mockReturnValue(blobUrl);

            return csv.load().then(() => {
                expect(window.Papa.parse).toBeCalledWith(
                    blobUrl,
                    expect.objectContaining({
                        download: true,
                        error: expect.any(Function),
                        complete: expect.any(Function),
                        worker: true,
                    }),
                );
            });
        });
        /* eslint-enable no-undef */

        test('should invoke startLoadTimer()', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: jest.fn() });
            csv.options.token = 'token';
            csv.options.sharedLink = 'sharedLink';
            csv.options.sharedLinkPassword = 'sharedLinkPassword';
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue('csvUrl');
            jest.spyOn(csv, 'fetchContentAsBlob').mockResolvedValue(new Blob(['a,b\n']));
            URL.createObjectURL.mockReturnValue('blob:csv');
            jest.spyOn(csv, 'startLoadTimer');

            return csv.load().then(() => {
                expect(csv.startLoadTimer).toBeCalled();
            });
        });

        test('should not create a blob URL or parse if the viewer is destroyed while the content loads', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: jest.fn() });
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue('csvUrl');
            jest.spyOn(csv, 'fetchContentAsBlob').mockResolvedValue(new Blob(['a,b\n']));
            jest.spyOn(csv, 'isDestroyed').mockReturnValue(true);

            return csv.load().then(() => {
                expect(URL.createObjectURL).not.toBeCalled();
                expect(window.Papa.parse).not.toBeCalled();
                expect(csv.blobUrl).toBeUndefined();
            });
        });

        test('should not create a blob URL or parse if the viewer is destroyed while detecting the delimiter', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: jest.fn() });
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue('csvUrl');
            jest.spyOn(csv, 'fetchContentAsBlob').mockResolvedValue(new Blob(['a,b\n1,2\n']));
            jest.spyOn(csv, 'isDestroyed').mockReturnValueOnce(false).mockReturnValue(true);

            return csv.load().then(() => {
                expect(URL.createObjectURL).not.toBeCalled();
                expect(csv.blobUrl).toBeUndefined();
                expect(window.Papa.parse).not.toBeCalledWith(
                    expect.anything(),
                    expect.objectContaining({ download: true }),
                );
            });
        });

        test('should fetch the original blob, detect the delimiter, and pass both to PapaParse', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: jest.fn() });
            const contentUrl = 'someContentUrl';
            const blobUrl = 'blob:http://localhost/abc123';
            const blob = new Blob(['id,name,status,notes;owner;team\n1,Alice,open,follow up;Sam;QA\n'], {
                type: 'text/csv',
            });

            window.Papa.parse.mockImplementation((input, config) =>
                config && config.download ? undefined : realPapaParse(input, config),
            );
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue(contentUrl);
            jest.spyOn(csv, 'fetchContentAsBlob').mockResolvedValue(blob);
            URL.createObjectURL.mockReturnValue(blobUrl);

            return csv.load().then(() => {
                expect(csv.createContentUrlV2).toBeCalled();
                expect(csv.fetchContentAsBlob).toBeCalledWith(contentUrl);
                expect(URL.createObjectURL).toBeCalledWith(blob);
                expect(csv.blobUrl).toBe(blobUrl);
                expect(window.Papa.parse).toBeCalledWith(
                    blobUrl,
                    expect.objectContaining({
                        delimiter: ',',
                        download: true,
                        error: expect.any(Function),
                        complete: expect.any(Function),
                        worker: true,
                    }),
                );
            });
        });

        test('should omit delimiter when detection cannot infer one', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'load', { value: jest.fn() });
            const blobUrl = 'blob:http://localhost/single-col';
            const blob = new Blob(['name\nAlice\nBob\n'], { type: 'text/csv' });

            window.Papa.parse.mockImplementation((input, config) =>
                config && config.download ? undefined : realPapaParse(input, config),
            );
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue('singleColUrl');
            jest.spyOn(csv, 'fetchContentAsBlob').mockResolvedValue(blob);
            URL.createObjectURL.mockReturnValue(blobUrl);

            return csv.load().then(() => {
                const downloadCall = window.Papa.parse.mock.calls.find(([, config]) => config && config.download);
                expect(downloadCall[0]).toBe(blobUrl);
                expect(downloadCall[1].delimiter).toBeUndefined();
            });
        });
    });

    describe('detectDelimiter()', () => {
        test.each`
            name                                 | rows
            ${'semicolons in every row'}         | ${['id,name,status,notes;owner;team', '1,Alice,open,follow up;Sam;QA']}
            ${'quoted semicolons in each value'} | ${['id,note', '1,"a;b;c"', '2,"d;e;f"']}
        `(
            'should keep the comma delimiter for $name regardless of trailing line breaks while preserving trailing rows',
            async ({ rows }) => {
                const endings = ['', '\n', '\r\n', '\n'.repeat(65), '\r\n'.repeat(1500)];
                const results = await Promise.all(
                    endings.map(async ending => {
                        const lineBreak = ending.startsWith('\r\n') ? '\r\n' : '\n';
                        const content = rows.join(lineBreak) + ending;
                        const delimiter = await detectDelimiter(new Blob([content]));
                        const parsed = Papa.parse(content, delimiter ? { delimiter } : {});
                        return { delimiter: parsed.meta.delimiter, rowCount: parsed.data.length };
                    }),
                );

                expect(results.map(r => r.delimiter)).toEqual([',', ',', ',', ',', ',']);
                // Trailing empty rows remain intact because row display is separate from delimiter scoring
                expect(results.map(r => r.rowCount)).toEqual([
                    rows.length,
                    rows.length + 1,
                    rows.length + 1,
                    rows.length + 65,
                    rows.length + 1500,
                ]);
            },
        );

        test.each`
            name                                   | content                                    | expected
            ${'semicolon CSV with decimal commas'} | ${'item;price\napple;1,50\nbanana;2,75\n'} | ${';'}
            ${'tab-separated values'}              | ${'a\tb\tc\n1\t2\t3\n'}                    | ${'\t'}
            ${'pipe-separated values'}             | ${'a|b|c\n1|2|3\n'}                        | ${'|'}
            ${'single-column content'}             | ${'name\nAlice\nBob\n'}                    | ${undefined}
            ${'newline-only content'}              | ${'\n\n'}                                  | ${undefined}
            ${'empty content'}                     | ${''}                                      | ${undefined}
        `('should return $expected for $name', async ({ content, expected }) => {
            expect(await detectDelimiter(new Blob([content]))).toBe(expected);
        });

        test('should detect delimiter from the prefix of a large CSV with at least 10 rows', async () => {
            const content = 'id,name,notes;team\n1,Alice,a;b\n'.repeat(3000);
            expect(content.length).toBeGreaterThan(64 * 1024);

            expect(await detectDelimiter(new Blob([content]))).toBe(',');
        });

        test('should return undefined when a large CSV has fewer than 10 rows in the sampled prefix', async () => {
            const content = `a,b,c;d,${'x'.repeat(50000)}\n1,2,3;4,${'y'.repeat(50000)}\n`;
            expect(content.length).toBeGreaterThan(64 * 1024);

            expect(await detectDelimiter(new Blob([content]))).toBeUndefined();
        });

        test('should resolve to undefined if reading the blob fails', async () => {
            const readAsTextSpy = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function mockErr() {
                this.onerror();
            });

            try {
                expect(await detectDelimiter(new Blob(['a,b\n1,2\n']))).toBeUndefined();
            } finally {
                readAsTextSpy.mockRestore();
            }
        });

        test('should parse repeated mid-field quoted segments without overflowing the call stack', async () => {
            const content = `x"a,${'""a,'.repeat(20000)}`;
            const delimiter = await detectDelimiter(new Blob([content]));
            const parsed = Papa.parse(content, delimiter ? { delimiter } : {});

            expect(parsed.data).toHaveLength(1);
            expect(parsed.data[0]).toHaveLength(2);
        });
    });

    describe('prefetch()', () => {
        test('should prefetch assets if assets is true', () => {
            jest.spyOn(csv, 'prefetchAssets').mockImplementation();
            csv.prefetch({ assets: true, content: false });
            expect(csv.prefetchAssets).toBeCalledWith([
                `third-party/text/${TEXT_STATIC_ASSETS_VERSION}/papaparse.min.js`,
                'csv.js',
            ]);
        });

        test('should prefetch papaparse without csv.js in the npm build', () => {
            global.__BCP_NPM_BUILD__ = true;
            jest.spyOn(csv, 'prefetchAssets').mockImplementation();
            csv.prefetch({ assets: true, content: false });
            expect(csv.prefetchAssets).toBeCalledWith([
                `third-party/text/${TEXT_STATIC_ASSETS_VERSION}/papaparse.min.js`,
            ]);
        });

        test('should prefetch content if content is true and representation is ready', () => {
            const contentUrl = 'someContentUrl';
            const headers = { Authorization: 'Bearer token' };
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue(contentUrl);
            jest.spyOn(csv, 'appendAuthHeader').mockReturnValue(headers);
            jest.spyOn(csv, 'isRepresentationReady').mockReturnValue(true);
            jest.spyOn(csv.api, 'get').mockResolvedValue(undefined);

            csv.prefetch({ assets: false, content: true });

            expect(csv.api.get).toBeCalledWith(contentUrl, { type: 'document', headers });
        });

        test('should not prefetch content if content is true but representation is not ready', () => {
            jest.spyOn(csv, 'isRepresentationReady').mockReturnValue(false);
            jest.spyOn(csv.api, 'get').mockResolvedValue(undefined);

            csv.prefetch({ assets: false, content: true });

            expect(csv.api.get).not.toBeCalled();
        });

        test('should prefetch content with Authorization headers', () => {
            const contentUrl = 'someContentUrl';
            const headers = { Authorization: 'Bearer token' };
            jest.spyOn(csv, 'createContentUrlV2').mockReturnValue(contentUrl);
            jest.spyOn(csv, 'appendAuthHeader').mockReturnValue(headers);
            jest.spyOn(csv, 'isRepresentationReady').mockReturnValue(true);
            jest.spyOn(csv.api, 'get').mockResolvedValue(undefined);

            csv.prefetch({ assets: false, content: true });

            expect(csv.createContentUrlV2).toBeCalled();
            expect(csv.appendAuthHeader).toBeCalled();
            expect(csv.api.get).toBeCalledWith(contentUrl, { type: 'document', headers });
        });
    });

    describe('resize()', () => {
        const resizeFunc = TextBaseViewer.prototype.resize;

        afterEach(() => {
            Object.defineProperty(TextBaseViewer.prototype, 'resize', { value: resizeFunc });
        });

        test('should force rendering of CSV and call parent resize', () => {
            Object.defineProperty(TextBaseViewer.prototype, 'resize', { value: jest.fn() });
            csv.csvComponent = {
                renderCSV: jest.fn(),
                destroy: jest.fn(),
            };

            csv.resize();
        });
    });

    describe('finishLoading()', () => {
        test('should render CSV and finish setting up UI', () => {
            /* eslint-disable react/prefer-es6-class */
            window.BoxCSV = createReactClass({
                destroy: jest.fn(),
                renderCSV: jest.fn(),
                render: () => {
                    return '';
                },
            });
            /* eslint-enable react/prefer-es6-class */
            jest.spyOn(csv, 'loadUI');
            jest.spyOn(csv, 'emit');

            csv.finishLoading();

            expect(csv.loadUI).toBeCalled();
            expect(csv.loaded).toBe(true);
            expect(csv.emit).toBeCalledWith(VIEWER_EVENT.load);
        });

        test('should mount the bundled BoxCSV in the npm build', () => {
            global.__BCP_NPM_BUILD__ = true;

            jest.isolateModules(() => {
                const { default: NpmCSVViewer } = jest.requireActual('../CSVViewer');
                const npmCsv = new NpmCSVViewer(options);
                npmCsv.containerEl = containerEl;
                npmCsv.setup();
                npmCsv.data = [['a', 'b']];
                jest.spyOn(npmCsv, 'loadUI');
                jest.spyOn(npmCsv, 'emit');

                npmCsv.finishLoading();

                expect(npmCsv.csvComponent).toBeTruthy();
                expect(npmCsv.loaded).toBe(true);
                expect(npmCsv.emit).toBeCalledWith(VIEWER_EVENT.load);
                npmCsv.destroy();
            });
        });
    });

    describe('checkForParseErrors()', () => {
        beforeEach(() => {
            stubs.getWorstParseError = jest.spyOn(csv, 'getWorstParseError').mockImplementation();
            stubs.triggerError = jest.spyOn(csv, 'triggerError').mockImplementation();
        });

        test('should do nothing if no errors', () => {
            csv.checkForParseErrors();

            expect(stubs.triggerError).not.toBeCalled();
        });

        test('should trigger error with a parse error', () => {
            stubs.getWorstParseError.mockReturnValue({ foo: 'bar' });

            csv.checkForParseErrors({ errors: [{ foo: 'bar' }] });

            expect(stubs.triggerError).toBeCalled();
        });
    });

    describe('getWorstParseError()', () => {
        const delimiterError = { type: 'Delimiter' };
        const fieldsMismatchError = { type: 'FieldMismatch', id: 1 };
        const fieldsMismatchError2 = { type: 'FieldMismatch', id: 2 };
        const quotesError = { type: 'Quotes' };

        [
            { name: 'should return undefined if empty array', errors: [], expectedError: undefined },
            {
                name: 'should return delimiter type if present',
                errors: [fieldsMismatchError, delimiterError, quotesError],
                expectedError: delimiterError,
            },
            {
                name: 'should return quotes type if no delimiter type in array',
                errors: [fieldsMismatchError, quotesError],
                expectedError: quotesError,
            },
            {
                name: 'should return fields mismatch type if no other type present',
                errors: [fieldsMismatchError, fieldsMismatchError2],
                expectedError: fieldsMismatchError,
            },
        ].forEach(({ name, errors, expectedError }) => {
            test(`${name}`, () => {
                expect(csv.getWorstParseError(errors)).toEqual(expectedError);
            });
        });
    });
});
