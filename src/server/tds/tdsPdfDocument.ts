import PDFDocument from 'pdfkit';
import type { TdsSheet } from '../../domain/tds/tdsSheetModel';
import { createPdfKitCanvas } from './tdsPdfCanvas';
import { TDS_PAGE, renderTdsPdf } from './tdsPdfRenderer';

export interface TdsPdfResult {
  buffer: Buffer;
  pageCount: number;
}

/** Renders the TDS to an A4 PDF file in memory. */
export function renderTdsPdfFile(sheet: TdsSheet): Promise<TdsPdfResult> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [(TDS_PAGE.width * 72) / 25.4, (TDS_PAGE.height * 72) / 25.4],
      margin: 0,
      bufferPages: true,
      info: {
        Title: `${sheet.documentNumber} Rev ${sheet.revision}`,
        Author: 'Energya Technical Office',
        Subject: `Technical Data Sheet ${sheet.materialNumber}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), pageCount }));
    let pageCount = 1;
    try {
      renderTdsPdf(sheet, createPdfKitCanvas(doc));
      pageCount = doc.bufferedPageRange().count;
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export function tdsPdfFileName(materialNumber: string): string {
  return `TDS-${materialNumber.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
}
