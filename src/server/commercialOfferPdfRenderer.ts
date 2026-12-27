/**
 * Energya Commercial Offer PDF renderer (pdfkit). Presentation only.
 */

import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import {
  ENERGYA_COMMERCIAL_OFFER_TEMPLATE,
  commercialOfferHeading,
  draftOfferDisclaimer,
  draftOfferMarking,
  formatDocumentMoney,
  offerShipmentValueText,
  formatDocumentNumber,
  hydrateCommercialOfferDocument,
  offerQuotationNumberText,
  presentText,
  offerAddressLines,
  type IssuedCommercialOfferDocument,
} from '../domain/commercialOfferDocument';
import { FORMULA_DEFINITIONS } from '../domain/commercialOfferTemplate';
import {
  TERM_CARD_PAD,
  TERM_DEFS_STYLE,
  TERM_TEXT_STYLE,
  TERM_TITLE_STYLE,
  layoutCableRow,
  layoutPartyCards,
  layoutTerms,
  layoutTotals,
  pdfKitMetrics,
} from './commercialOfferPdfLayout';

const NAVY = '#0B3D6E';
const NAVY_DEEP = '#072A4C';
const RED = '#C8102E';
const TEAL = '#1B8A9A';
const MUTED = '#5B6B7C';
const INK = '#122033';
const RULE = '#D5DDE8';
const BAND = '#E8EEF6';
const PAGE_BOTTOM = 742;
/** First usable y under the compact header drawn on continuation pages. */
const COMPACT_PAGE_TOP = 58;
const LEFT = 28;
const RIGHT = 567;
const WIDTH = RIGHT - LEFT;

function logoPath(): string {
  return path.join(process.cwd(), 'public', 'logo.png');
}

function heroPath(): string {
  return path.join(process.cwd(), 'public', 'customer-home', 'hero-drums.jpg');
}

function offerDateLabel(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function drawCircleIcon(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  glyph: string,
  color = TEAL
) {
  doc.circle(x + 6, y + 6, 7).fill(color);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(7).text(glyph, x, y + 2.5, {
    width: 12,
    align: 'center',
  });
}

/** Shared Energya letterhead (logo, company block, hero banner, red rule). Also used by the Sales Order PDF. */
export function drawHeader(doc: PDFKit.PDFDocument, offer: Pick<IssuedCommercialOfferDocument, 'company'>, compact: boolean) {
  const company = offer.company;
  doc.rect(0, 0, 595.28, compact ? 52 : 92).fill('#FFFFFF');
  const logo = logoPath();
  if (fs.existsSync(logo)) {
    try {
        doc.image(logo, LEFT, compact ? 10 : 16, { fit: compact ? [86, 28] : [108, 40] });
    } catch {
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10).text(company.legalName, LEFT, 18);
    }
  } else {
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10).text(company.legalName, LEFT, 18);
  }

  const infoX = 128;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(compact ? 8 : 10).text(company.legalName, infoX, compact ? 12 : 14, {
    width: 250,
  });
  doc.fillColor(MUTED).font('Helvetica').fontSize(6.5);
  if (!compact) {
    doc.text(company.addressLines.join(', '), infoX, 28, { width: 270 });
    doc.text(`Tel: ${company.telephone}   |   Fax: ${company.fax}`, infoX, 38, { width: 270 });
    doc.text(`${company.email}   |   ${company.website}`, infoX, 48, { width: 270 });
  }

  const bannerX = 400;
  const bannerW = 195;
  const bannerH = compact ? 40 : 78;
  const hero = heroPath();
  if (fs.existsSync(hero)) {
    try {
      doc.save();
      doc.rect(bannerX, 0, bannerW, bannerH).clip();
      doc.image(hero, bannerX, 0, { width: bannerW, height: bannerH });
      doc.restore();
    } catch {
      doc.rect(bannerX, 0, bannerW, bannerH).fill(NAVY_DEEP);
    }
  } else {
    doc.rect(bannerX, 0, bannerW, bannerH).fill(NAVY_DEEP);
  }
  doc.save();
  doc.rect(bannerX, 0, bannerW, bannerH).fillOpacity(0.45).fill(NAVY_DEEP);
  doc.restore();
  doc.fillOpacity(1);
  doc
    .polygon([bannerX - 18, 0], [bannerX + 8, 0], [bannerX - 2, bannerH], [bannerX - 28, bannerH])
    .fill(RED);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(compact ? 7 : 9);
  const heroLines = ENERGYA_COMMERCIAL_OFFER_TEMPLATE.hero.lines;
  let hy = compact ? 6 : 10;
  for (const line of heroLines) {
    doc.text(line, bannerX + 22, hy, { width: 160 });
    hy += compact ? 7 : 11;
  }
  if (!compact) {
    doc.font('Helvetica').fontSize(5.5).fillColor('#E8EEF6').text(
      ENERGYA_COMMERCIAL_OFFER_TEMPLATE.hero.caption,
      bannerX + 22,
      68,
      { width: 160 }
    );
  }
  doc.moveTo(LEFT, compact ? 50 : 90).lineTo(RIGHT, compact ? 50 : 90).lineWidth(2.2).strokeColor(RED).stroke();
  return compact ? 58 : 98;
}

function drawFooter(doc: PDFKit.PDFDocument, offer: IssuedCommercialOfferDocument, page: number, pages: number) {
  const top = 758;
  doc.moveTo(LEFT, top).lineTo(RIGHT, top).lineWidth(0.6).strokeColor(RULE).stroke();
  const pillars = offer.footer.pillars;
  const slot = WIDTH / 5;
  pillars.forEach((pillar, index) => {
    const x = LEFT + index * slot;
    drawCircleIcon(doc, x, top + 8, ['Q', 'E', 'S', 'P'][index] || '•', TEAL);
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(7).text(pillar.title, x + 16, top + 7, { width: slot - 20 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(6.5).text(pillar.subtitle, x + 16, top + 16, { width: slot - 20 });
  });
  const sloganX = LEFT + 4 * slot;
  doc.fillColor(NAVY).font('Helvetica-Oblique').fontSize(8).text(offer.footer.sloganLines[0], sloganX, top + 6, {
    width: slot,
  });
  doc.font('Helvetica-Bold').fontSize(8).text(offer.footer.sloganLines[1], sloganX, top + 16, { width: slot });

  const label = offer.draft ? 'DRAFT Commercial Offer — not an official issued quotation' : offer.footer.documentLabel;
  doc.fillColor(MUTED).font('Helvetica').fontSize(6.5).text(`${offer.company.legalName}  |  ${label}`, LEFT, 818, {
    width: 380,
  });
  doc.text(`Page ${page} of ${pages}`, 430, 818, { width: 137, align: 'right' });
}

function tableWidths() {
  return [22, 168, 52, 58, 58, 90, 91] as const;
}

function drawTableHeader(doc: PDFKit.PDFDocument, y: number, currency: string) {
  const widths = tableWidths();
  const headers = [
    '#',
    'Description',
    'MOQ\n(Km)',
    'CU Weight\n(kg/km)',
    'AL Weight\n(kg/km)',
    `Unit Price\n(${currency}/Km)`,
    `Total Value\n(${currency})`,
  ];
  doc.rect(LEFT, y, WIDTH, 22).fill(NAVY);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(6.2);
  let x = LEFT + 3;
  headers.forEach((header, index) => {
    const align = index >= 2 ? 'right' : 'left';
    doc.text(header, x, y + 3, { width: widths[index] - 6, align, lineGap: 1 });
    x += widths[index];
  });
  return y + 24;
}

export interface CommercialOfferPdfGeometry {
  pdf: Buffer;
  pageCount: number;
  /** One card per Terms & Conditions clause: 0-based page index, top / bottom y and left / right x in points. */
  terms: Array<{ page: number; top: number; bottom: number; left: number; right: number }>;
}

export async function renderCommercialOfferPdf(offerInput: IssuedCommercialOfferDocument): Promise<Buffer> {
  return (await renderCommercialOfferPdfWithGeometry(offerInput)).pdf;
}

export function renderCommercialOfferPdfWithGeometry(offerInput: IssuedCommercialOfferDocument): Promise<CommercialOfferPdfGeometry> {
  const offer = hydrateCommercialOfferDocument(offerInput);
  return new Promise((resolve, reject) => {
    let terms: CommercialOfferPdfGeometry['terms'] = [];
    let pageCount = 1;
    const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, compress: false });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve({ pdf: Buffer.concat(chunks), pageCount, terms }));

    let y = drawHeader(doc, offer, false);

    const heading = commercialOfferHeading(offer.draft);
    doc.fillColor(offer.draft ? RED : NAVY).font('Helvetica-Bold').fontSize(18).text(heading, LEFT, y, { width: 300 });
    doc.fillColor(NAVY).font('Helvetica').fontSize(8).text(ENERGYA_COMMERCIAL_OFFER_TEMPLATE.subtitle, LEFT, y + 22, {
      width: 300,
    });
    if (offer.draft) {
      doc.save();
      doc.rotate(-18, { origin: [300, 420] });
      doc.fillColor(RED).fillOpacity(0.08).font('Helvetica-Bold').fontSize(72).text('DRAFT', 80, 360, { width: 500 });
      doc.restore();
      doc.fillOpacity(1);
      doc
        .fillColor(RED)
        .font('Helvetica-Bold')
        .fontSize(8)
        .text(`${draftOfferMarking()} `, LEFT, y + 34, { width: 300, continued: true })
        .text(draftOfferDisclaimer());
    }

    const boxY = y;
    const boxW = 78;
    const validityText = presentText(offer.validityLabel);
    const boxes: Array<[string, string, boolean]> = [
      ['Quotation No.', offerQuotationNumberText(offer), false],
      ['Date', offerDateLabel(offer.generatedAt), false],
      ['Validity', validityText, true],
    ];
    boxes.forEach((box, index) => {
      const x = 318 + index * (boxW + 6);
      const isValidity = Boolean(box[2]);
      const strokeCol = isValidity ? '#059669' : NAVY;
      const textCol = isValidity ? '#047857' : NAVY;
      doc.roundedRect(x, boxY, boxW, 36, 4).lineWidth(0.9).strokeColor(strokeCol).stroke();
      doc.fillColor(isValidity ? '#047857' : MUTED).font('Helvetica-Bold').fontSize(6).text(box[0].toUpperCase(), x + 4, boxY + 6, { width: boxW - 8, align: 'center' });
      doc.fillColor(textCol).font('Helvetica-Bold').fontSize(8).text(box[1], x + 3, boxY + 18, {
        width: boxW - 6,
        align: 'center',
      });
    });
    y += offer.draft ? 58 : 48;

    const colW = (WIDTH - 12) / 3;
    const metrics = pdfKitMetrics(doc);
    const destLine = offerAddressLines(offer.destination, offer.customer.country);
    const attnLine = `Attn: ${presentText(offer.customer.contactPerson)}`;
    const refLine = `Your Ref.: ${presentText(offer.customer.customerReference)}`;
    const party = layoutPartyCards(metrics, {
      innerWidth: colW - 16,
      customerName: presentText(offer.customer.customerName),
      destination: destLine,
      attn: attnLine,
      reference: refLine,
      greetingBody: offer.greeting.body,
      signOff: offer.greeting.signOff,
      signerName: offer.greeting.signerName,
      signerTitleAndCompany: `${offer.greeting.signerTitle}\n${offer.greeting.companyName}`,
    });
    const partyH = party.height;
    doc.roundedRect(LEFT, y, colW, partyH, 4).fillAndStroke('#F7FAFC', RULE);
    doc.roundedRect(LEFT + colW + 6, y, colW, partyH, 4).fillAndStroke('#F7FAFC', RULE);
    doc.roundedRect(LEFT + 2 * (colW + 6), y, colW, partyH, 4).fillAndStroke('#EEF5FA', TEAL);

    doc.fillColor(TEAL).font('Helvetica-Bold').fontSize(8).text('To', LEFT + 8, y + 6);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(presentText(offer.customer.customerName), LEFT + 8, y + 18, {
      width: colW - 16,
    });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(destLine, LEFT + 8, y + party.to.destTop, { width: colW - 16 });
    doc.text(attnLine, LEFT + 8, y + party.to.attnTop, { width: colW - 16 });
    doc.text(refLine, LEFT + 8, y + party.to.refTop, { width: colW - 16 });

    const fromX = LEFT + colW + 14;
    doc.fillColor(TEAL).font('Helvetica-Bold').fontSize(8).text('From', fromX, y + 6);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(offer.from.companyName, fromX, y + 18, { width: colW - 16 });
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8).text(presentText(offer.from.name), fromX, y + 34, {
      width: colW - 16,
    });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(presentText(offer.from.title), fromX, y + 46, {
      width: colW - 16,
    });
    drawCircleIcon(doc, fromX, y + 58, '@');
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(presentText(offer.from.email), fromX + 16, y + 60, {
      width: colW - 28,
    });
    // drawCircleIcon leaves the fill colour white, so the contact text sets its own colour each time.
    drawCircleIcon(doc, fromX, y + 72, 'T');
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(presentText(offer.from.telephone), fromX + 16, y + 74, { width: colW - 28 });
    drawCircleIcon(doc, fromX, y + 86, 'M');
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(presentText(offer.from.mobile), fromX + 16, y + 88, { width: colW - 28 });

    const greetX = LEFT + 2 * (colW + 6) + 8;
    drawCircleIcon(doc, greetX, y + 8, '"', NAVY);
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8).text(offer.greeting.salutation, greetX + 16, y + 9, {
      width: colW - 28,
    });
    doc.fillColor(MUTED).font('Helvetica').fontSize(6.8).text(offer.greeting.body, greetX, y + party.greeting.bodyTop, {
      width: colW - 16,
    });
    doc.fillColor(NAVY).font('Helvetica-Oblique').fontSize(7).text(offer.greeting.signOff, greetX, y + party.greeting.signTop, { width: colW - 16 });
    doc.font('Helvetica-Bold').fontSize(7.5).text(offer.greeting.signerName, greetX, y + party.greeting.nameTop, { width: colW - 16 });
    doc.font('Helvetica').fontSize(6.5).fillColor(MUTED).text(
      `${offer.greeting.signerTitle}\n${offer.greeting.companyName}`,
      greetX,
      y + party.greeting.titleTop,
      { width: colW - 16 }
    );
    y += partyH + 12;

    doc.rect(LEFT, y, WIDTH, 16).fill(NAVY);
    doc.fillColor('white').font('Helvetica-Bold').fontSize(8).text('1. COMMERCIAL OFFER', LEFT + 10, y + 4);
    y += 18;
    y = drawTableHeader(doc, y, offer.currency);

    const widths = tableWidths();
    const symbol = offer.currency;
    offer.lines.forEach((line, rowIndex) => {
      const description = presentText(line.itemDescription);
      const cells = [
        String(line.lineNumber),
        description,
        formatDocumentNumber(line.moqKm, 3),
        formatDocumentNumber(line.cuWeightKgPerKm, 2),
        formatDocumentNumber(line.alWeightKgPerKm, 2),
        `${symbol} ${formatDocumentNumber(line.unitSellingPrice, 2)}`,
        `${symbol} ${formatDocumentNumber(line.lineTotal, 2)}`,
      ];
      const otherCells = cells.map((text, index) => ({ text, width: widths[index] - 6 })).filter((_, index) => index !== 1);
      let row = layoutCableRow(metrics, y, description, widths[1] - 6, otherCells);
      if (row.bottom > PAGE_BOTTOM) {
        doc.addPage();
        y = drawHeader(doc, offer, true);
        y = drawTableHeader(doc, y, offer.currency);
        row = layoutCableRow(metrics, y, description, widths[1] - 6, otherCells);
      }
      if (rowIndex % 2 === 1) doc.rect(LEFT, row.top, WIDTH, row.height).fill(BAND);
      doc.fillColor(INK).font('Helvetica').fontSize(7);
      let x = LEFT + 3;
      cells.forEach((cell, index) => {
        const align = index >= 2 ? 'right' : 'left';
        if (index === 1) {
          doc.fillColor(INK).font('Helvetica').fontSize(7).text(row.mainText, x, row.mainTop, { width: widths[1] - 6, align });
          if (row.codeText) doc.fillColor(MUTED).font('Helvetica').fontSize(6.4).text(row.codeText, x, row.codeTop, { width: widths[1] - 6 });
        } else {
          doc.fillColor(INK).font(index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7).text(cell, x, row.top + 4, { width: widths[index] - 6, align });
        }
        x += widths[index];
      });
      y = row.bottom;
      doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.35).strokeColor(RULE).stroke();
    });

    const totals = [
      [offer.productsTotalLabel, formatDocumentMoney(offer.productsTotal, offer.currency), false],
      ...(offer.hideShipping ? [] : [[presentText(offer.shippingLabel), offerShipmentValueText(offer), false] as const]),
      ...(offer.extraRows ?? []).map((row) => [row.label, formatDocumentMoney(row.value, offer.currency), false] as const),
      [presentText(offer.grandTotalLabel), formatDocumentMoney(offer.grandTotal, offer.currency), true],
    ] as const;
    const totalsBlock = { x: 300, width: 267 };
    let totalsLayout = layoutTotals(metrics, y + 6, totals, totalsBlock);
    if (totalsLayout.bottom > PAGE_BOTTOM) {
      doc.addPage();
      y = drawHeader(doc, offer, true);
      totalsLayout = layoutTotals(metrics, y + 6, totals, totalsBlock);
    }
    totalsLayout.rows.forEach((row) => {
      if (row.last) doc.rect(totalsBlock.x, row.top, totalsBlock.width, row.height).fill(NAVY);
      doc.fillColor(row.last ? 'white' : NAVY).font(row.last ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).text(row.label, row.labelX, row.labelTop, {
        width: row.labelWidth,
      });
      doc.font('Helvetica-Bold').text(row.value, row.valueX, row.valueTop, { width: row.valueWidth, align: 'right' });
    });
    y = totalsLayout.bottom;

    y += 6;
    offer.notes.forEach((note, index) => {
      const prefix = index === 2 ? '**' : '*'.repeat(index + 1);
      doc.fillColor(index === 2 ? RED : MUTED).font(index === 2 ? 'Helvetica-Bold' : 'Helvetica-Oblique').fontSize(6.4);
      doc.text(`${prefix} ${note}`, LEFT, y, { width: WIDTH });
      y = doc.y + 2;
    });
    y += 8;

    // Terms & Conditions: clause cards on a two-column grid that stays together (see layoutTerms).
    const defsText = FORMULA_DEFINITIONS.map((row) => `${row.code} ${row.meaning}`).join('   ');
    const termInputs = offer.terms.map((term, index) => ({ code: term.code, text: term.text, title: `2.${index + 1} ${term.title}` }));
    const termsLayout = layoutTerms(metrics, termInputs, {
      startY: y,
      pageTop: COMPACT_PAGE_TOP,
      pageBottom: PAGE_BOTTOM,
      width: WIDTH,
      left: LEFT,
      defsText,
    });
    const firstTermsPage = doc.bufferedPageRange().count - 1;
    let termsPage = 0;
    const goToPage = (page: number) => {
      while (termsPage < page) {
        doc.addPage();
        drawHeader(doc, offer, true);
        termsPage += 1;
      }
    };
    goToPage(termsLayout.headingPage);
    doc.rect(LEFT, termsLayout.headingTop, WIDTH, 16).fill(NAVY);
    doc.rect(LEFT, termsLayout.headingTop, 4, 16).fill(RED);
    doc.fillColor('white').font('Helvetica-Bold').fontSize(8).text('2. TERMS & CONDITIONS', LEFT + 12, termsLayout.headingTop + 4);

    offer.terms.forEach((term, index) => {
      const slot = termsLayout.placements[index];
      goToPage(slot.page);
      const h = slot.bottom - slot.top;
      const tinted = Boolean(slot.adjustment);
      doc.roundedRect(slot.x, slot.top, slot.width, h, 5).fill(tinted ? '#EEF5FA' : '#FFFFFF');
      doc.save();
      doc.roundedRect(slot.x, slot.top, slot.width, h, 5).clip();
      doc.rect(slot.x, slot.top, 3, h).fill(tinted ? NAVY : TEAL);
      doc.restore();
      doc.roundedRect(slot.x, slot.top, slot.width, h, 5).lineWidth(0.7).strokeColor(tinted ? '#B9D3E6' : RULE).stroke();
      const innerX = slot.x + TERM_CARD_PAD;
      drawCircleIcon(doc, innerX, slot.titleTop - 2, String(index + 1), tinted ? NAVY : TEAL);
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(TERM_TITLE_STYLE.size).text(termInputs[index].title, innerX + 18, slot.titleTop, {
        width: slot.textWidth - 18,
      });
      doc
        .fillColor('#3E4C5C')
        .font(TERM_TEXT_STYLE.font)
        .fontSize(TERM_TEXT_STYLE.size)
        .text(term.text, innerX, slot.textTop, { width: slot.textWidth, lineGap: TERM_TEXT_STYLE.lineGap });
      if (slot.adjustment) {
        doc.roundedRect(innerX, slot.adjustment.boxTop, slot.textWidth, slot.adjustment.boxHeight, 3).fill('#FFFFFF');
        doc.roundedRect(innerX, slot.adjustment.boxTop, slot.textWidth, slot.adjustment.boxHeight, 3).lineWidth(0.6).strokeColor('#B9D3E6').stroke();
        doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8).text(offer.priceAdjustment.formula, innerX + 8, slot.adjustment.boxTop + 7, {
          width: slot.textWidth - 16,
        });
        doc.fillColor(MUTED).font(TERM_DEFS_STYLE.font).fontSize(TERM_DEFS_STYLE.size).text(defsText, innerX, slot.adjustment.defsTop, {
          width: slot.adjustment.defsWidth,
        });
      }
    });
    terms = termsLayout.placements.map((slot) => ({
      page: firstTermsPage + slot.page,
      top: slot.top,
      bottom: slot.bottom,
      left: slot.x,
      right: slot.x + slot.width,
    }));

    const range = doc.bufferedPageRange();
    pageCount = range.count;
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      drawFooter(doc, offer, i + 1, range.count);
    }
    doc.end();
  });
}
