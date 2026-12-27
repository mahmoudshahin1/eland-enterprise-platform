import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { cutPdfPages } from './pdfPages';

const pagesHeld = (doc: PDFDocument) =>
  doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page')).length;

describe('pages cut out of a PDF', () => {
  it('each part holds its pages only, also when a page links to another one', async () => {
    const source = await PDFDocument.create();
    const pages = [100, 200, 300].map((w) => source.addPage([w, 500]));
    const link = source.context.register(source.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], Dest: [pages[2].ref, PDFName.of('Fit')], Contents: PDFString.of('to page 3') }));
    pages[0].node.set(PDFName.of('Annots'), source.context.obj([link]));
    const [first, rest] = await Promise.all((await cutPdfPages(await source.save(), [{ from: 1, to: 1 }, { from: 2, to: 3 }])).map((b) => PDFDocument.load(b)));
    assert.deepEqual(first.getPages().map((p) => p.getWidth()), [100]);
    assert.deepEqual(rest.getPages().map((p) => p.getWidth()), [200, 300]);
    assert.deepEqual([pagesHeld(first), pagesHeld(rest)], [1, 2], 'no page is hidden in the file');
  });

  it('a file that is no PDF is refused', async () => {
    await assert.rejects(cutPdfPages(Buffer.from('%PDF-1.4 nothing'), [{ from: 1, to: 1 }]));
  });
});
