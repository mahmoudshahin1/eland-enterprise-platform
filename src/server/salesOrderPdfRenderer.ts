/**
 * Sales Order PDF (pdfkit). Same letterhead and palette as the Commercial Offer; field layout follows the
 * company Sales Order form. Presentation only — the model comes from buildSalesOrderDocument.
 */

import PDFDocument from 'pdfkit';
import { ENERGYA_COMMERCIAL_OFFER_TEMPLATE } from '../domain/commercialOfferTemplate';
import type { SalesOrderDocument, SalesOrderDocumentField } from '../domain/salesOrderDocument';
import { drawHeader } from './commercialOfferPdfRenderer';

const NAVY = '#0B3D6E';
const TEAL = '#1B8A9A';
const MUTED = '#5B6B7C';
const INK = '#122033';
const RULE = '#D5DDE8';
const BAND = '#E8EEF6';
const LEFT = 28;
const RIGHT = 567;
const WIDTH = RIGHT - LEFT;
const PAGE_BOTTOM = 790;
const company = { company: ENERGYA_COMMERCIAL_OFFER_TEMPLATE.company };

function sectionBar(doc: PDFKit.PDFDocument, y: number, title: string): number {
  doc.rect(LEFT, y, WIDTH, 16).fill(NAVY);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(8).text(title, LEFT + 10, y + 4);
  return y + 20;
}

/** Label / value grid, `columns` pairs per row, each cell boxed like the printed form. */
function fieldGrid(doc: PDFKit.PDFDocument, y: number, fields: SalesOrderDocumentField[], columns: number): number {
  const cellW = WIDTH / columns;
  const labelW = Math.min(92, cellW * 0.45);
  const rowH = 18;
  fields.forEach((field, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = LEFT + col * cellW;
    const top = y + row * rowH;
    doc.rect(x, top, labelW, rowH).fillAndStroke('#F3F6FA', RULE);
    doc.rect(x + labelW, top, cellW - labelW, rowH).lineWidth(0.6).strokeColor(RULE).stroke();
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(6.5).text(field.label, x + 4, top + 5.5, { width: labelW - 8, lineBreak: false, ellipsis: true });
    doc.fillColor(INK).font('Helvetica').fontSize(7.5).text(field.value || '', x + labelW + 4, top + 5, {
      width: cellW - labelW - 8,
      lineBreak: false,
      ellipsis: true,
    });
  });
  return y + Math.ceil(fields.length / columns) * rowH + 10;
}

const LINE_WIDTHS = [22, 80, 190, 62, 46, 70, 69] as const;

function lineHeader(doc: PDFKit.PDFDocument, y: number, currency: string): number {
  const headers = ['#', 'Cable Code', 'Cable Name', 'Order Qty', 'Sales Unit', `Unit Price (${currency})`, 'Delivery Batches'];
  doc.rect(LEFT, y, WIDTH, 20).fill(NAVY);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(6.5);
  let x = LEFT + 3;
  headers.forEach((header, index) => {
    doc.text(header, x, y + 6, { width: LINE_WIDTHS[index] - 6, align: index >= 3 && index <= 5 ? 'right' : 'left' });
    x += LINE_WIDTHS[index];
  });
  return y + 22;
}

function compactPage(doc: PDFKit.PDFDocument): number {
  doc.addPage();
  return drawHeader(doc, company, true);
}

export function renderSalesOrderPdf(model: SalesOrderDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, compress: false });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    let y = drawHeader(doc, company, false);
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(18).text(model.title, LEFT, y, { width: 300 });
    const approved = model.stage === 'APPROVED';
    doc
      .fillColor(approved ? TEAL : '#B45309')
      .font('Helvetica-Bold')
      .fontSize(7)
      .text(approved ? 'APPROVED BY SALES' : 'PRELIMINARY — PENDING SALES APPROVAL', LEFT, y + 21, { width: 300 });
    doc.roundedRect(RIGHT - 170, y, 170, 30, 4).lineWidth(0.9).strokeColor(NAVY).stroke();
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(6).text('SALES ORDER NO.', RIGHT - 166, y + 5, { width: 162, align: 'center' });
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10).text(model.soNumber, RIGHT - 166, y + 15, { width: 162, align: 'center' });
    y += 40;

    y = sectionBar(doc, y, 'ORDER DETAILS');
    y = fieldGrid(doc, y, model.header, 4);
    y = sectionBar(doc, y, 'CUSTOMER & DELIVERY');
    y = fieldGrid(doc, y, model.customer, 2);

    y = sectionBar(doc, y, 'ORDER LINES');
    y = lineHeader(doc, y, model.currency);
    model.lines.forEach((line, rowIndex) => {
      const nameW = LINE_WIDTHS[2] - 6;
      doc.font('Helvetica-Bold').fontSize(7);
      const nameH = doc.heightOfString(line.cableName || ' ', { width: nameW });
      doc.font('Helvetica').fontSize(6.3);
      const secondary = [line.secondaryDescription, line.internalCode ? `Internal Code: ${line.internalCode}` : ''].filter(Boolean).join('\n');
      const secondaryH = secondary ? doc.heightOfString(secondary, { width: nameW }) + 2 : 0;
      const rowH = Math.max(20, nameH + secondaryH + 8);
      if (y + rowH > PAGE_BOTTOM - 20) {
        y = compactPage(doc);
        y = lineHeader(doc, y, model.currency);
      }
      if (rowIndex % 2 === 1) doc.rect(LEFT, y, WIDTH, rowH).fill(BAND);
      let x = LEFT + 3;
      const cells = [String(line.index), line.cableCode, '', line.orderQty, line.salesUnit, line.unitPrice, line.deliveryBatches];
      cells.forEach((cell, index) => {
        const width = LINE_WIDTHS[index] - 6;
        if (index === 2) {
          doc.fillColor(INK).font('Helvetica-Bold').fontSize(7).text(line.cableName, x, y + 4, { width });
          if (secondary) doc.fillColor(MUTED).font('Helvetica').fontSize(6.3).text(secondary, x, y + 4 + nameH + 2, { width });
        } else {
          doc.fillColor(INK).font(index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7).text(cell, x, y + 5, {
            width,
            align: index >= 3 && index <= 5 ? 'right' : 'left',
          });
        }
        x += LINE_WIDTHS[index];
      });
      y += rowH;
      doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.35).strokeColor(RULE).stroke();
    });
    y += 10;

    const commercialH = Math.ceil(model.commercial.length / 2) * 18 + 30;
    if (y + commercialH > PAGE_BOTTOM) y = compactPage(doc);
    y = sectionBar(doc, y, 'COMMERCIAL TERMS');
    y = fieldGrid(doc, y, model.commercial, 2);

    const remarksH = model.remarks.length * 30 + 20;
    if (y + remarksH > PAGE_BOTTOM) y = compactPage(doc);
    y = sectionBar(doc, y, 'REMARKS');
    model.remarks.forEach((remark) => {
      doc.rect(LEFT, y, 110, 28).fillAndStroke('#F3F6FA', RULE);
      doc.rect(LEFT + 110, y, WIDTH - 110, 28).lineWidth(0.6).strokeColor(RULE).stroke();
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7).text(remark.label, LEFT + 6, y + 10, { width: 100 });
      if (remark.value) doc.fillColor(INK).font('Helvetica').fontSize(7.5).text(remark.value, LEFT + 116, y + 5, { width: WIDTH - 122, height: 22 });
      y += 28;
    });
    y += 10;

    const signH = 70;
    if (y + signH + 20 > PAGE_BOTTOM) y = compactPage(doc);
    y = sectionBar(doc, y, 'APPROVALS');
    const slot = WIDTH / model.signatures.length;
    model.signatures.forEach((role, index) => {
      const x = LEFT + index * slot;
      doc.rect(x, y, slot, 16).fillAndStroke('#F3F6FA', RULE);
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(7).text(role, x, y + 5, { width: slot, align: 'center' });
      doc.rect(x, y + 16, slot, 34).lineWidth(0.6).strokeColor(RULE).stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(6).text('Signature', x + 4, y + 19, { width: slot - 8 });
      doc.rect(x, y + 50, slot, 16).lineWidth(0.6).strokeColor(RULE).stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(6).text('Date', x + 4, y + 55, { width: slot - 8 });
    });

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      doc.moveTo(LEFT, 806).lineTo(RIGHT, 806).lineWidth(0.6).strokeColor(TEAL).stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(6.5).text(
        `${ENERGYA_COMMERCIAL_OFFER_TEMPLATE.company.legalName}  |  Sales Order ${model.soNumber}`,
        LEFT,
        812,
        { width: 380, lineBreak: false }
      );
      doc.text(`Page # ${i + 1} of ${range.count}`, 430, 812, { width: 137, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
