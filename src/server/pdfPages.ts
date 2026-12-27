/** Cuts page ranges out of a PDF, each into a PDF of its own that holds those pages only. */
import { PDFDocument, PDFName } from 'pdf-lib';

export async function cutPdfPages(bytes: Uint8Array, ranges: ReadonlyArray<{ from: number; to: number }>): Promise<Buffer[]> {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const page of source.getPages()) {
    // Links, article threads and form fields point at other pages, and would carry them along unseen.
    for (const key of ['Annots', 'B', 'AA', 'PieceInfo']) page.node.delete(PDFName.of(key));
  }
  const out: Buffer[] = [];
  for (const { from, to } of ranges) {
    const cut = await PDFDocument.create({ updateMetadata: false });
    const pages = await cut.copyPages(source, Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i));
    for (const page of pages) cut.addPage(page);
    out.push(Buffer.from(await cut.save()));
  }
  return out;
}
