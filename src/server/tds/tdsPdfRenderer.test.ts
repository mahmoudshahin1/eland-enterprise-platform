import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TDS_PALETTE as P } from '../../domain/tds/tdsPalette';
import { buildTdsSheet, type TdsCableInput } from '../../domain/tds/tdsSheetModel';
import { createPdfKitCanvas, type PdfCanvas, type ShapeStyle, type TextOptions } from './tdsPdfCanvas';
import PDFDocument from 'pdfkit';
import { renderTdsPdfFile } from './tdsPdfDocument';
import { renderTdsPdf } from './tdsPdfRenderer';

const issuedOn = new Date(2026, 10, 24);

const lv: TdsCableInput = {
  materialNumber: '10000654',
  description: 'Cu / XLPE / PVC 0.6/1 kV 1X95 mm2 IEC 60502-1',
  voltage: '0.6/1 kV',
  conductorSize: '95',
  cores: '1',
  standard: 'IEC 60502-1',
  approvalStatus: 'APPROVED',
};

const mv: TdsCableInput = {
  materialNumber: '10009900',
  description: 'Cu / XLPE/CWS/SWA / MDPE 6/10 kV 3X120 mm2 IEC 60502-2',
  voltage: '6/10 kV',
  conductorSize: '120',
  cores: '3',
  standard: 'IEC 60502-2',
  approvalStatus: 'PENDING_TO_APPROVAL',
};

/** Records every drawing call so the layout can be checked without parsing a PDF. */
function recordingCanvas() {
  const rects: Array<{ x: number; y: number; width: number; height: number; style: ShapeStyle }> = [];
  const texts: Array<{ text: string; x: number; y: number; options: TextOptions }> = [];
  const logos: Array<{ x: number; y: number; height: number }> = [];
  const canvas: PdfCanvas = {
    rect: (x, y, width, height, style) => void rects.push({ x, y, width, height, style }),
    circle: () => undefined,
    ellipse: () => undefined,
    ring: () => undefined,
    line: () => undefined,
    path: () => undefined,
    text: (text, x, y, options) => {
      texts.push({ text, x, y, options });
      return options.size * 1.2;
    },
    measureText: (text, width, options) => Math.max(1, Math.ceil((text.length * options.size * 0.5) / Math.max(width, 1))) * options.size * 1.2,
    textWidth: (text, options) => text.length * options.size * 0.55 + text.length * (options.letterSpacing ?? 0),
    icon: () => undefined,
    logo: (x, y, height) => {
      logos.push({ x, y, height });
      return height * 2.4;
    },
  };
  return { canvas, rects, texts, logos };
}

describe('TDS PDF layout', () => {
  it('headerBand_isNavy: the footer strip and card title bands use the navy palette colour', () => {
    const rec = recordingCanvas();
    renderTdsPdf(buildTdsSheet(lv, { issuedOn }), rec.canvas);
    const strip = rec.rects.find((r) => r.y > 285 && r.width === 210);
    assert.equal(strip?.style.fill, P.navy);
    const bands = rec.rects.filter((r) => r.style.fill === P.navy);
    assert.ok(bands.length >= 8, 'eight card title bands plus the strip');
  });

  it('headerBand_logoAndElsewedyHelal: navy band across the top with the white logo and the Elsewedy Helal lockup', () => {
    const rec = recordingCanvas();
    renderTdsPdf(buildTdsSheet(lv, { issuedOn }), rec.canvas);
    const band = rec.rects.find((r) => r.y === 0 && r.width === 210 && r.style.fill === P.navy);
    assert.ok(band, 'navy band at the top of the page');
    assert.ok(rec.logos.length === 1 && rec.logos[0].y + rec.logos[0].height <= band.height, 'logo inside the band');
    for (const word of ['ELSEWEDY', 'HELAL', 'TECHNICAL DATA SHEET']) {
      const t = rec.texts.find((x) => x.text === word);
      assert.ok(t && t.y < band.height, `${word} in the band`);
    }
  });

  it('draws the accent rule under every card title', () => {
    const rec = recordingCanvas();
    renderTdsPdf(buildTdsSheet(lv, { issuedOn }), rec.canvas);
    assert.ok(rec.rects.filter((r) => r.style.fill === P.accent).length >= 8);
  });

  it('draftBadge_onlyWhenNotApproved', () => {
    const approved = recordingCanvas();
    renderTdsPdf(buildTdsSheet(lv, { issuedOn }), approved.canvas);
    assert.equal(approved.texts.some((t) => /DRAFT/.test(t.text)), false);
    const draft = recordingCanvas();
    renderTdsPdf(buildTdsSheet(mv, { issuedOn }), draft.canvas);
    const notice = draft.texts.find((t) => /DRAFT/.test(t.text));
    assert.ok(notice);
    assert.equal(notice?.options.color, P.draftRed);
  });

  it('noPreparedFor_noCustomerLogo: one Energya logo and no customer wording', () => {
    const rec = recordingCanvas();
    renderTdsPdf(buildTdsSheet(mv, { issuedOn }), rec.canvas);
    assert.equal(rec.logos.length, 1);
    assert.equal(rec.texts.some((t) => /Prepared for/i.test(t.text)), false);
    assert.equal(rec.texts.some((t) => /customer/i.test(t.text)), false);
    assert.equal(rec.texts.some((t) => t.text === 'Prepared By:'), true);
  });

  it('shows the same table headings as the HTML sheet', () => {
    const rec = recordingCanvas();
    renderTdsPdf(buildTdsSheet(lv, { issuedOn }), rec.canvas);
    assert.ok(rec.texts.some((t) => t.text === 'Current Rating Laid In Ground (A)'));
    assert.ok(rec.texts.some((t) => t.text === 'Approximate Cable Weight (kg/km) ± 15%'));
  });
});

/** Real pdfkit measurements with every drawing call recorded, so wrapping is the same as in the file. */
function recordingOverPdfKit() {
  const real = createPdfKitCanvas(new PDFDocument({ size: 'A4', margin: 0 }));
  const rects: Array<{ x: number; y: number; width: number; height: number; style: ShapeStyle }> = [];
  const circles: Array<{ cx: number; cy: number; r: number; style: ShapeStyle }> = [];
  const texts: Array<{ text: string; x: number; y: number; height: number; options: TextOptions }> = [];
  const canvas: PdfCanvas = {
    ...real,
    rect: (x, y, width, height, style) => {
      rects.push({ x, y, width, height, style });
      real.rect(x, y, width, height, style);
    },
    circle: (cx, cy, r, style) => {
      circles.push({ cx, cy, r, style });
      real.circle(cx, cy, r, style);
    },
    text: (text, x, y, options) => {
      const height = real.text(text, x, y, options);
      texts.push({ text, x, y, height, options });
      return height;
    },
  };
  return { canvas, real, rects, circles, texts };
}

describe('TDS PDF header geometry', () => {
  for (const [name, cable] of [['LV', lv], ['MV', mv]] as const) {
    it(`sheathingHeader_clearsSwatch (${name}): one line, above the accent rule, above the swatch circle`, () => {
      const rec = recordingOverPdfKit();
      renderTdsPdf(buildTdsSheet(cable, { issuedOn }), rec.canvas);
      const title = rec.texts.find((t) => t.text === 'SHEATHING MATERIAL / COLOR');
      assert.ok(title);
      assert.ok(title.height < title.options.size * 1.6, 'the title stays on one line');
      const rule = rec.rects.find((r) => r.style.fill === P.accent && r.x < title.x && r.x + r.width > title.x && Math.abs(r.y - title.y) < 6);
      assert.ok(rule, 'accent rule under the title');
      const headerBottom = title.y + title.height;
      assert.ok(headerBottom <= rule.y, 'headerBottom is above the accent rule');
      const swatch = rec.circles.find((c) => c.r === 6 && c.style.stroke === P.text);
      assert.ok(swatch);
      const circleTop = swatch.cy - swatch.r;
      assert.ok(headerBottom < circleTop, 'headerBottom < circleTop');
      assert.ok(rule.y + rule.height <= circleTop);
    });

    it(`everyCardTitle_isOneLine (${name})`, () => {
      const rec = recordingOverPdfKit();
      renderTdsPdf(buildTdsSheet(cable, { issuedOn }), rec.canvas);
      const titles = ['GENERAL INFORMATION', 'CONSTRUCTION', 'TESTS', 'CABLE MARKING', 'PACKING', 'SHEATHING MATERIAL / COLOR', 'ELECTRICAL DATA', 'SPECIFICATIONS'];
      for (const label of titles) {
        const t = rec.texts.find((x) => x.text === label);
        assert.ok(t, label);
        assert.ok(t.height < t.options.size * 1.6, `${label} stays on one line`);
      }
    });

    it(`tableHeadings_noMidWordBreak (${name}): every word of every heading fits its column`, () => {
      const rec = recordingOverPdfKit();
      renderTdsPdf(buildTdsSheet(cable, { issuedOn }), rec.canvas);
      const heads = rec.texts.filter((t) => t.options.bold && t.options.size < 1.9 && t.options.width !== undefined && t.text.includes(' '));
      assert.ok(heads.length >= 14, `found ${heads.map((h) => h.text + "@" + h.options.size).join(" | ")}: ` + 'electrical and specification headings found');
      for (const head of heads) {
        for (const word of head.text.split(' ')) {
          const width = rec.real.textWidth(word, { size: head.options.size, bold: true });
          assert.ok(width <= (head.options.width as number), `"${word}" fits ${head.options.width} mm in "${head.text}"`);
        }
      }
    });
  }
});

describe('TDS PDF file', () => {
  it('pdfkitAdapter_producesPdfBuffer: a valid single-page A4 PDF for an LV and an MV cable', async () => {
    for (const cable of [lv, mv]) {
      const { buffer, pageCount } = await renderTdsPdfFile(buildTdsSheet(cable, { issuedOn }));
      assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
      assert.ok(buffer.length > 5000, 'has real content');
      assert.equal(pageCount, 1, `${cable.materialNumber} fits one page`);
      assert.match(buffer.toString('latin1'), /\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/);
    }
  });
});
