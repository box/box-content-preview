interface PdfOptions {
    pageCount: number;
    /** Page that a link on the first page jumps to. */
    linkTargetPage?: number;
}

const CATALOG_ID = 1;
const PAGE_TREE_ID = 2;
const FONT_ID = 3;
const FIRST_PAGE_ID = 4;

const getPageId = (pageNumber: number) => FIRST_PAGE_ID + (pageNumber - 1) * 2;

/** Builds a PDF whose pages are headed "Page 1", "Page 2" and so on. */
export function createPdf({ pageCount, linkTargetPage }: PdfOptions): Buffer {
    const pageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1);
    const linkId = getPageId(pageCount + 1);
    const hasLink = (pageNumber: number) => linkTargetPage !== undefined && pageNumber === 1;

    const objects = [
        `<< /Type /Catalog /Pages ${PAGE_TREE_ID} 0 R >>`,
        `<< /Type /Pages /Kids [${pageNumbers.map(n => `${getPageId(n)} 0 R`).join(' ')}] /Count ${pageCount} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        ...pageNumbers.flatMap(pageNumber => {
            const heading = `BT /F1 18 Tf 72 740 Td (Page ${pageNumber}) Tj ET`;
            const linkText = `BT /F1 18 Tf 72 640 Td (Link to page ${linkTargetPage}) Tj ET`;
            const content = hasLink(pageNumber) ? `${heading}\n${linkText}` : heading;
            const annotations = hasLink(pageNumber) ? ` /Annots [${linkId} 0 R]` : '';
            return [
                `<< /Type /Page /Parent ${PAGE_TREE_ID} 0 R /MediaBox [0 0 612 792] /Contents ${
                    getPageId(pageNumber) + 1
                } 0 R /Resources << /Font << /F1 ${FONT_ID} 0 R >> >>${annotations} >>`,
                `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
            ];
        }),
    ];
    if (linkTargetPage !== undefined) {
        objects.push(
            `<< /Type /Annot /Subtype /Link /Rect [72 632 200 660] /Border [0 0 0] /Dest [${getPageId(
                linkTargetPage,
            )} 0 R /Fit] >>`,
        );
    }

    let pdf = '%PDF-1.7\n';
    const xrefEntries = objects.map((object, index) => {
        const offset = pdf.length;
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return `${String(offset).padStart(10, '0')} 00000 n \n`;
    });
    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xrefEntries.join('')}`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${CATALOG_ID} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return Buffer.from(pdf, 'latin1');
}
