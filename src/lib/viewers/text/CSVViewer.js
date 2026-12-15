import { isNpmBuild } from '../../isNpmBuild';
import PreviewError from '../../PreviewError';
import TextBaseViewer from './TextBaseViewer';
import { ERROR_CODE, VIEWER_EVENT } from '../../events';
import { TEXT_STATIC_ASSETS_VERSION } from '../../constants';
import './CSV.scss';

const PAPAPARSE_JS = `third-party/text/${TEXT_STATIC_ASSETS_VERSION}/papaparse.min.js`;

const npmBoxCSV = typeof __BCP_NPM_BUILD__ !== 'undefined' && __BCP_NPM_BUILD__ ? require('./BoxCSV').default : null;

function viewerScripts() {
    return isNpmBuild() ? [PAPAPARSE_JS] : [PAPAPARSE_JS, 'csv.js'];
}
const PAPAPARSE_ERROR_TYPES = {
    DELIMITER: 'Delimiter',
    FIELD_MISMATCH: 'FieldMismatch',
    QUOTES: 'Quotes',
};
const ERROR_PRIORITY = {
    [PAPAPARSE_ERROR_TYPES.DELIMITER]: 0,
    [PAPAPARSE_ERROR_TYPES.QUOTES]: 1,
    [PAPAPARSE_ERROR_TYPES.FIELD_MISMATCH]: 2,
};
const LINE_BREAK_BYTES = [0x0a, 0x0d];
const LINE_BREAK_SCAN_BYTES = 1024;

/**
 * Removes line breaks from the end of the content. Papa Parse adds an empty row after a final line break and
 * counts it when guessing the delimiter, which can pick the wrong delimiter for short files.
 *
 * @param {Blob} blob - CSV content
 * @return {Promise<Blob>} CSV content without trailing line breaks
 */
export function trimTrailingLineBreaks(blob) {
    const findContentEnd = end => {
        const start = Math.max(0, end - LINE_BREAK_SCAN_BYTES);
        return blob
            .slice(start, end)
            .arrayBuffer()
            .then(buffer => {
                const bytes = new Uint8Array(buffer);
                let index = bytes.length;
                while (index > 0 && LINE_BREAK_BYTES.includes(bytes[index - 1])) {
                    index -= 1;
                }
                return index === 0 && start > 0 ? findContentEnd(start) : start + index;
            });
    };

    return findContentEnd(blob.size).then(contentEnd =>
        contentEnd === blob.size ? blob : blob.slice(0, contentEnd, blob.type),
    );
}

class CSVViewer extends TextBaseViewer {
    /**
     * @inheritdoc
     */
    setup() {
        if (this.isSetup) {
            return;
        }

        // Call super() first to set up common layout
        super.setup();

        this.csvEl = this.createViewer(document.createElement('div'));
        this.csvEl.className = 'bp-text bp-text-csv';
    }

    /**
     * [destructor]
     *
     * @return {void}
     */
    destroy() {
        if (this.blobUrl) {
            URL.revokeObjectURL(this.blobUrl);
        }
        if (this.csvComponent) {
            this.csvComponent.destroy();
        }
        super.destroy();
    }

    /**
     * Loads a csv file.
     *
     * @return {void}
     */
    load() {
        super.load();

        const { representation } = this.options;
        const template = representation.content.url_template;

        return Promise.all([this.loadAssets(viewerScripts()), this.getRepStatus().getPromise()])
            .then(() => {
                this.startLoadTimer();
                const parseCSV = url => {
                    Papa.parse(url, {
                        download: true,
                        error: (err, file, inputElem, reason) => {
                            const error = new PreviewError(ERROR_CODE.LOAD_CSV, __('error_refresh'), { reason });
                            this.handleDownloadError(error, url);
                        },
                        complete: results => {
                            if (this.isDestroyed() || !results) {
                                return;
                            }

                            this.checkForParseErrors(results);

                            this.data = results.data;
                            this.finishLoading();
                        },
                        worker: true,
                    });
                };

                const contentUrl = this.createContentUrlV2(template);
                return this.fetchContentAsBlob(contentUrl)
                    .then(trimTrailingLineBreaks)
                    .then(blob => {
                        if (this.isDestroyed()) {
                            return;
                        }
                        this.blobUrl = URL.createObjectURL(blob);
                        parseCSV(this.blobUrl);
                    });
            })
            .catch(this.handleAssetError);
    }

    /**
     * Checks for parse errors and if present triggers an error silently
     * @param {Array} results.errors Papaparse results errors array
     * @return {void}
     */
    checkForParseErrors({ errors = [] } = {}) {
        if (!errors.length) {
            return;
        }

        const parseError = this.getWorstParseError(errors);

        const error = new PreviewError(ERROR_CODE.PARSE_CSV, undefined, {
            ...parseError,
            silent: true,
        });

        this.triggerError(error);
    }

    /**
     * Utility to sort the PapaParse errors by most significant and returning the first.
     * The significance is defined as DELIMTER > QUOTES > FIELD_MISMATCH
     * @param {Array} errors Array of errors from PapaParse parse results
     * @return {Object} returns PapaParse error or undefined
     */
    getWorstParseError(errors = []) {
        return errors.sort((a, b) => ERROR_PRIORITY[a.type] - ERROR_PRIORITY[b.type])[0];
    }

    /**
     * Prefetches assets for CSV Viewer.
     *
     * @param {boolean} [options.assets] - Whether or not to prefetch static assets
     * @param {boolean} [options.content] - Whether or not to prefetch rep content
     * @return {void}
     */
    prefetch({ assets = true, content = true }) {
        if (assets) {
            this.prefetchAssets(viewerScripts());
        }

        const { representation } = this.options;
        if (content && this.isRepresentationReady(representation)) {
            const template = representation.content.url_template;
            const contentUrl = this.createContentUrlV2(template);
            this.api.get(contentUrl, { type: 'document', headers: this.appendAuthHeader() });
        }
    }

    /**
     * Resize handler
     *
     * @override
     * @return {void}
     */
    resize() {
        if (this.csvComponent) {
            this.csvComponent.renderCSV();
        }

        super.resize();
    }

    /**
     * Finishes loading the csv data
     *
     * @private
     * @return {void}
     */
    finishLoading() {
        /* global BoxCSV */
        this.mountCSV(npmBoxCSV || BoxCSV);
    }

    mountCSV(BoxCSVComponent) {
        this.csvComponent = new BoxCSVComponent(this.csvEl, this.data);
        this.csvComponent.renderCSV();

        this.loadUI();
        this.loaded = true;
        this.emit(VIEWER_EVENT.load);
    }
}

export default CSVViewer;
