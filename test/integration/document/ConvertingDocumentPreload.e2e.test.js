// <reference types="Cypress" />
describe('Document preload while the document is converting', () => {
    const token = 'fake-token';
    const fileId = '123';
    const contentHost = 'https://dl.test';
    const PRELOAD_WRAPPER = '.bp-document-preload-wrapper';
    const PRELOAD_IMAGE = `${PRELOAD_WRAPPER} .doc-first-image`;
    const PREVIEW_OPTIONS = {
        features: { docFirstPages: { enabled: true, isWebpPreloadPollingEnabled: true } },
        viewers: { Document: { preload: true } },
    };

    const createFileInfo = ({ webpState, pdfState }) => ({
        type: 'file',
        id: fileId,
        name: 'converting.docx',
        extension: 'docx',
        size: 10000,
        sha1: 'abc123',
        file_version: { type: 'file_version', id: '456', sha1: 'abc123' },
        permissions: {
            can_download: true,
            can_preview: true,
            can_annotate: false,
            can_create_annotations: false,
            can_view_annotations: false,
        },
        shared_link: null,
        watermark_info: { is_watermarked: false },
        authenticated_download_url: `${contentHost}/download`,
        is_download_available: true,
        representations: {
            entries: [
                {
                    representation: 'pdf',
                    properties: {},
                    info: { url: `${contentHost}/pdf/info` },
                    status: { state: pdfState },
                    content: { url_template: `${contentHost}/pdf/content/{+asset_path}` },
                },
                {
                    representation: 'webp',
                    properties: { paged: 'true' },
                    info: { url: `${contentHost}/webp/info` },
                    status: { state: webpState },
                    content: { url_template: `${contentHost}/webp/content/{+asset_path}` },
                    metadata: { pages: 1 },
                },
            ],
        },
    });

    const replyToInfoPolls = (rep, getState) => {
        let pollCount = 0;
        cy.intercept('GET', `${contentHost}/${rep}/info*`, request => {
            const state = getState(pollCount);
            pollCount += 1;
            request.reply({ body: { status: { state }, metadata: { pages: 1 } } });
        }).as(`${rep}Info`);
    };

    const pollThenSettle = (rep, { pendingPolls, finalState }) =>
        replyToInfoPolls(rep, pollCount => (pollCount < pendingPolls ? 'pending' : finalState));

    const holdPdfPendingUntilReleased = finalState => {
        let isPdfReleased = false;
        replyToInfoPolls('pdf', () => (isPdfReleased ? finalState : 'pending'));
        return () =>
            cy.then(() => {
                isPdfReleased = true;
            });
    };

    const openPreview = ({ webpState, pdfState }) => {
        cy.intercept('GET', `**/2.0/files/${fileId}*`, { body: createFileInfo({ webpState, pdfState }) }).as(
            'fileInfo',
        );
        cy.intercept('GET', `${contentHost}/pdf/content/**`, {
            fixture: 'form-overflow.pdf,null',
            headers: { 'content-type': 'application/pdf' },
        }).as('pdfContent');
        cy.intercept('GET', `${contentHost}/webp/content/**`, {
            fixture: 'preload-page.webp,null',
            headers: { 'content-type': 'image/webp' },
        }).as('webpContent');

        cy.getByTestId('token').type(token);
        cy.getByTestId('token-set').click();
        cy.getByTestId('fileid').type(fileId);
        cy.getByTestId('fileid-set').click();
        cy.window().then(win => win.loadPreview(PREVIEW_OPTIONS));
        cy.wait('@fileInfo');
    };

    const getFirstPageCanvas = () => cy.getPreviewPage(1).find('.canvasWrapper canvas');

    const waitForFirstPageRender = () => {
        getFirstPageCanvas();
        // pdf.js keeps loadingIcon on the page element itself until it fires pagerendered
        cy.get('.page[data-page-number=1]').should('not.have.class', 'loadingIcon');
    };

    beforeEach(() => {
        cy.visit('/');
    });

    it('Should show the webp preload while both reps convert, then replace it with pdf page 1', () => {
        pollThenSettle('webp', { pendingPolls: 0, finalState: 'success' });
        const releasePdf = holdPdfPendingUntilReleased('success');
        openPreview({ webpState: 'pending', pdfState: 'pending' });

        cy.get(PRELOAD_IMAGE).should('be.visible');
        cy.get('@pdfContent.all').should('have.length', 0);
        releasePdf();

        getFirstPageCanvas();
        cy.get(PRELOAD_WRAPPER).should('not.exist');
    });

    it('Should show a ready webp preload on load without polling it, then fill in the pdf', () => {
        pollThenSettle('webp', { pendingPolls: 0, finalState: 'success' });
        const releasePdf = holdPdfPendingUntilReleased('success');
        openPreview({ webpState: 'success', pdfState: 'pending' });

        cy.get(PRELOAD_IMAGE).should('be.visible');
        cy.get('@pdfContent.all').should('have.length', 0);
        releasePdf();

        getFirstPageCanvas();
        cy.get(PRELOAD_WRAPPER).should('not.exist');
        cy.get('@webpInfo.all').should('have.length', 0);
    });

    it('Should keep the loading mask up when the webp rep fails, then show the pdf', () => {
        pollThenSettle('webp', { pendingPolls: 0, finalState: 'error' });
        const releasePdf = holdPdfPendingUntilReleased('success');
        openPreview({ webpState: 'pending', pdfState: 'pending' });

        cy.wait('@webpInfo');
        cy.get('.bp-loading-wrapper').should('be.visible');
        cy.get('@pdfContent.all').should('have.length', 0);
        releasePdf();

        getFirstPageCanvas();
        cy.get('.bp-loading-wrapper').should('not.be.visible');
        cy.get('@webpContent.all').should('have.length', 0);
    });

    it('Should show the error screen with no preload left when the pdf rep fails after the webp preload shows', () => {
        pollThenSettle('webp', { pendingPolls: 0, finalState: 'success' });
        const releasePdf = holdPdfPendingUntilReleased('error');
        openPreview({ webpState: 'pending', pdfState: 'pending' });

        cy.get(PRELOAD_IMAGE).should('be.visible');
        releasePdf();

        cy.get('.bp-error').should('be.visible');
        cy.get('@pdfInfo.all').then(pdfPolls => {
            expect(pdfPolls.at(-1).response.body.status.state).to.equal('error');
        });
        cy.get('@pdfContent.all').should('have.length', 0);
        cy.get(PRELOAD_WRAPPER).should('not.exist');
    });

    it('Should never cover a rendered pdf with a webp preload that finishes later', () => {
        let hasFirstPageRendered = false;
        replyToInfoPolls('webp', () => (hasFirstPageRendered ? 'success' : 'pending'));
        pollThenSettle('pdf', { pendingPolls: 1, finalState: 'success' });
        openPreview({ webpState: 'pending', pdfState: 'pending' });

        waitForFirstPageRender();
        cy.then(() => {
            hasFirstPageRendered = true;
        });
        cy.get('@webpInfo.all').then(pollsBeforeRender => {
            expect(pollsBeforeRender).to.have.length.of.at.least(1);
            // eslint-disable-next-line cypress/no-unnecessary-waiting
            cy.wait(6000); // Outlast the 5s maximum webp poll interval, so any surviving poll reports success
            cy.get('@webpInfo.all').should('have.length', pollsBeforeRender.length);
        });

        cy.get('@webpContent.all').should('have.length', 0);
        cy.get(PRELOAD_WRAPPER).should('not.exist');
        getFirstPageCanvas().should('be.visible');
    });
});
