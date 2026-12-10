import PDFDocument from 'pdfkit';
import { drumTypeLabelFromCode, type DrumScheduleDocument, type DrumScheduleSection } from '../domain/drumScheduleDocument';
import { calculateDrumCapacity } from '../domain/drumCapacityCalculator';
import type { DrumMasterRecord } from '../types';

/**
 * Standalone Drum Schedule PDF (rc8 redesign). A separate file from the commercial offer.
 *
 * Page 1 opens with a summary (lines, drums, metres, estimated cable and gross weight). Each cable line is a
 * block: a 3D-style drawing of its main drum with the drum dimensions on the left, and the drum rows on the right
 * with the drum master specification, cable weight per drum, gross weight per drum and how full the drum is
 * (cutting length ÷ maximum usable length for this cable). The document ends with the drum marking every drum
 * carries. Content comes from domain/drumScheduleDocument.ts.
 */

export interface DrumScheduleCableFacts {
  /** Overall diameter (mm) and weight (kg/km) — from Cable Master, or estimated from the construction. */
  outerDiameterMm?: number | null;
  weightKgKm?: number | null;
  estimated?: boolean;
  sheathColour?: string | null;
}

export interface DrumSchedulePdfInput {
  quotationNumber: string;
  versionNo: number;
  customerName: string;
  generatedAt: string;
  document: DrumScheduleDocument;
  /** Drum master records for the drum codes used in `document`. Missing codes are flagged in the row. */
  drumSpecs?: DrumMasterRecord[];
  inquiryNumber?: string | null;
  /** Cable facts per line number (for weights and drum fill). */
  cables?: Record<number, DrumScheduleCableFacts>;
}

const NAVY = '#0B2545';
const BLUE = '#0050A2';
const ACCENT = '#E23B2B';
const INK = '#1F2937';
const MUTED = '#6B7280';
const RULE = '#D1D5DB';
const BAND = '#EEF2F7';
const PAGE_W = 842;
const LEFT = 40;
const WIDTH = 762;
const PAGE_BOTTOM = 548;
const DRAW_W = 150;

type Align = 'left' | 'right' | 'center';
interface Column {
  key: string;
  label: string;
  w: number;
  align: Align;
}

const fmtNum = (v: unknown, digits = 2): string => {
  if (v === null || v === undefined || v === '') return 'n/a';
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: digits }) : String(v);
};
const positive = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const SHEATH: Record<string, string> = { black: '#23272b', red: '#b52a2a', orange: '#e8622c', blue: '#1f5fa8', grey: '#7d858d', green: '#2e7d4a', yellow: '#d9b42a' };
const sheathHex = (name?: string | null) => {
  const key = String(name || 'black').toLowerCase();
  return SHEATH[Object.keys(SHEATH).find((k) => key.includes(k)) || 'black'];
};

function shade(hex: string, k: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)));
  return `#${ch.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')}`;
}

/** 3D-style drum (seen from the front-right): back flange, wound cable, front flange with hub and bolts. */
function drawDrum(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { wood: boolean; cable: string; fillRatio: number; flange?: number | null; width?: number | null; barrel?: number | null }
) {
  const flangeColour = opts.wood ? '#b98b56' : '#8a939b';
  const ry = h / 2 - 4;
  const rx = ry * 0.32;
  const cx0 = x + rx + 4; // back flange centre
  const cx1 = x + w - rx - 22; // front flange centre
  const cy = y + h / 2;
  const barrelR = ry * Math.max(0.3, Math.min(0.7, (positive(opts.barrel) ?? 0.5) / (positive(opts.flange) ?? 1)));
  const woundR = barrelR + (ry * 0.92 - barrelR) * Math.max(0.15, Math.min(1, opts.fillRatio || 0.7));

  // Back flange.
  const back = doc.linearGradient(cx0 - rx, cy - ry, cx0 + rx, cy + ry);
  back.stop(0, shade(flangeColour, -0.35)).stop(1, shade(flangeColour, -0.15));
  doc.save().ellipse(cx0, cy, rx, ry).fill(back).restore();
  // Wound cable: a lit cylinder with winding lines.
  const body = doc.linearGradient(0, cy - woundR, 0, cy + woundR);
  body.stop(0, shade(opts.cable, -0.25)).stop(0.25, shade(opts.cable, 0.35)).stop(0.6, opts.cable).stop(1, shade(opts.cable, -0.5));
  doc.save().rect(cx0, cy - woundR, cx1 - cx0, 2 * woundR).fill(body).restore();
  doc.save().lineWidth(0.35).strokeOpacity(0.35);
  const turns = Math.max(6, Math.round((cx1 - cx0) / 3.2));
  for (let i = 1; i < turns; i++) {
    const xx = cx0 + ((cx1 - cx0) * i) / turns;
    doc.moveTo(xx, cy - woundR + 1).lineTo(xx + 1.6, cy + woundR - 1).stroke(shade(opts.cable, -0.6));
  }
  doc.restore();
  // Front flange with planks / ribs, hub and bolt circle.
  const front = doc.linearGradient(cx1 - rx, cy - ry, cx1 + rx, cy + ry);
  front.stop(0, shade(flangeColour, 0.35)).stop(0.5, flangeColour).stop(1, shade(flangeColour, -0.3));
  doc.save().ellipse(cx1, cy, rx, ry).fill(front).restore();
  doc.save().lineWidth(0.4).strokeOpacity(0.5);
  for (let k = -2; k <= 2; k++) {
    const yy = cy + (k * ry) / 3;
    const half = rx * Math.sqrt(Math.max(0, 1 - ((yy - cy) / ry) ** 2));
    doc.moveTo(cx1 - half, yy).lineTo(cx1 + half, yy).stroke(shade(flangeColour, -0.45));
  }
  doc.restore();
  doc.save().ellipse(cx1, cy, rx * 0.28, ry * 0.28).fill(shade(flangeColour, -0.5)).restore();
  doc.save().ellipse(cx1, cy, rx * 0.12, ry * 0.12).fill('#1b1e21').restore();
  for (let b = 0; b < 6; b++) {
    const a = (b * Math.PI * 2) / 6;
    doc.save().circle(cx1 + Math.cos(a) * rx * 0.45, cy + Math.sin(a) * ry * 0.45, 0.9).fill('#3b4147').restore();
  }
  doc.save().ellipse(cx1, cy, rx, ry).lineWidth(0.6).stroke(shade(flangeColour, -0.5)).restore();

  // Dimension call-outs.
  doc.save().lineWidth(0.5).strokeColor(BLUE).fillColor(BLUE);
  const dimX = cx1 + rx + 8;
  doc.moveTo(dimX, cy - ry).lineTo(dimX, cy + ry).stroke();
  doc.moveTo(dimX - 2, cy - ry).lineTo(dimX + 2, cy - ry).stroke();
  doc.moveTo(dimX - 2, cy + ry).lineTo(dimX + 2, cy + ry).stroke();
  doc.font('Helvetica-Bold').fontSize(6.2).text(`Ø ${fmtNum(opts.flange, 0)}`, dimX + 3, cy - 3.5, { lineBreak: false });
  const dimY = cy + ry + 6;
  doc.moveTo(cx0, dimY).lineTo(cx1, dimY).stroke();
  doc.font('Helvetica').fontSize(6.2).text(`W ${fmtNum(opts.width, 0)}`, (cx0 + cx1) / 2 - 12, dimY + 1.5, { width: 30, align: 'center', lineBreak: false });
  doc.restore();
}

export function renderDrumSchedulePdf(input: DrumSchedulePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const specFor = (code: string) => input.drumSpecs?.find((d) => d.drumCode === code);
    const usedCodes = Array.from(new Set(input.document.sections.flatMap((s) => s.rows.map((r) => r.drumCode))));
    // Empty weight is only shown when the drum master actually records it for a drum on this schedule.
    const showEmptyWeight = usedCodes.some((code) => {
      const w = Number(specFor(code)?.emptyDrumNetWeightKg);
      return Number.isFinite(w) && w > 0;
    });
    const cableOf = (s: DrumScheduleSection) => input.cables?.[s.lineNumber] || null;

    /** Per-row engineering: cable kg on the drum, gross kg, and fill (cut ÷ max usable length). */
    const rowFacts = (s: DrumScheduleSection, drumCode: string, cut: number) => {
      const cable = cableOf(s);
      const spec = specFor(drumCode);
      const w = positive(cable?.weightKgKm);
      const od = positive(cable?.outerDiameterMm);
      const cableKg = w ? (cut * w) / 1000 : null;
      const empty = positive(spec?.emptyDrumNetWeightKg);
      const gross = cableKg != null ? cableKg + (empty ?? 0) : null;
      let fill: number | null = null;
      if (spec && w && od && positive(spec.flange) && positive(spec.barrel) && positive(spec.innerWidth)) {
        const cap = calculateDrumCapacity(
          {
            drumCode,
            flange: Number(spec.flange),
            barrel: Number(spec.barrel),
            innerWidth: Number(spec.innerWidth),
            clearanceMm: spec.clearanceMm ?? null,
            maxLoadKg: spec.maxWeight ?? null,
            emptyDrumNetWeightKg: spec.emptyDrumNetWeightKg ?? null,
          },
          { cableDiameterMm: od, approxWeightKgKm: w }
        ).maximumUsableLengthMeters;
        if (cap && cap > 0) fill = cut / cap;
      }
      return { cableKg, gross, grossKnown: empty != null, fill };
    };

    const columns: Column[] = [
      { key: 'code', label: 'Drum code', w: 62, align: 'left' },
      { key: 'type', label: 'Type', w: 52, align: 'left' },
      { key: 'drums', label: 'Drums', w: 34, align: 'right' },
      { key: 'cut', label: 'Cutting (m)', w: 54, align: 'right' },
      { key: 'total', label: 'Total (m)', w: 54, align: 'right' },
      { key: 'tol', label: 'Tolerance', w: 50, align: 'right' },
      { key: 'maxLoad', label: 'Max load (kg)', w: 54, align: 'right' },
      ...(showEmptyWeight ? [{ key: 'empty', label: 'Empty wt (kg)', w: 54, align: 'right' as const }] : []),
      { key: 'cableKg', label: 'Cable kg', w: 56, align: 'right' },
      { key: 'gross', label: 'Gross kg', w: 58, align: 'right' },
      { key: 'fill', label: 'Drum fill', w: 70, align: 'left' },
    ];
    const tableLeft = LEFT + DRAW_W + 10;
    const tableWidth = WIDTH - DRAW_W - 10;
    const used = columns.reduce((acc, c) => acc + c.w, 0);
    const gap = (tableWidth - used) / columns.length;
    let cursor = tableLeft;
    const placed = columns.map((c) => {
      const x = cursor;
      cursor += c.w + gap;
      return { ...c, x, w: c.w + gap - 4 };
    });

    let y = 0;
    const drawHeader = (continued: boolean) => {
      doc.rect(0, 0, PAGE_W, 62).fill(NAVY);
      doc.rect(0, 62, PAGE_W, 3).fill(ACCENT);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(19).text('DRUM SCHEDULE', LEFT, 16, { width: 400, lineBreak: false });
      doc.fillColor('#9fc3ea').font('Helvetica').fontSize(8).text(`energya cables · packing & dispatch plan${continued ? ' · continued' : ''}`, LEFT, 40, { width: 400, lineBreak: false });
      const meta = [
        `Quotation ${input.quotationNumber} REV.${input.versionNo}`,
        `Customer: ${input.customerName || '—'}`,
        `${input.inquiryNumber ? `Inquiry ${input.inquiryNumber} · ` : ''}Date: ${input.generatedAt.slice(0, 10)}`,
      ];
      meta.forEach((m, i) =>
        doc.fillColor(i === 0 ? '#ffffff' : '#cfe0f3').font(i === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 0 ? 9.5 : 8).text(m, LEFT + WIDTH - 360, 14 + i * 13, { width: 360, align: 'right', lineBreak: false })
      );
      y = 80;
    };

    const drawColumnHeader = () => {
      placed.forEach((c) =>
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(6.3).text(c.label.toUpperCase(), c.x, y, { width: c.w, align: c.align, lineBreak: false })
      );
      y += 10;
      doc.moveTo(tableLeft, y).lineTo(LEFT + WIDTH, y).lineWidth(0.4).strokeColor(RULE).stroke();
      y += 4;
    };

    const ensureRoom = (needed: number) => {
      if (y + needed > PAGE_BOTTOM) {
        doc.addPage();
        drawHeader(true);
        return true;
      }
      return false;
    };

    drawHeader(false);

    // Summary cards.
    const sections = input.document.sections;
    let cableKgTotal = 0;
    let grossKgTotal = 0;
    let weightKnown = sections.length > 0;
    sections.forEach((s) =>
      s.rows.forEach((r) => {
        const f = rowFacts(s, r.drumCode, r.cuttingLengthM);
        if (f.cableKg == null) weightKnown = false;
        cableKgTotal += (f.cableKg ?? 0) * r.noOfDrums;
        grossKgTotal += (f.gross ?? 0) * r.noOfDrums;
      })
    );
    const anyEstimated = sections.some((s) => cableOf(s)?.estimated);
    const cards: Array<[string, string]> = [
      ['Cable lines', String(sections.length)],
      ['Drums', fmtNum(input.document.grandTotalDrums, 0)],
      ['Total length', `${fmtNum(input.document.grandTotalLengthM, 0)} m`],
      ['Cable weight', weightKnown ? `${fmtNum(cableKgTotal / 1000, 2)} t${anyEstimated ? ' *' : ''}` : 'n/a'],
      ['Gross weight', weightKnown ? `${fmtNum(grossKgTotal / 1000, 2)} t${anyEstimated ? ' *' : ''}` : 'n/a'],
      ['Drum types', String(usedCodes.length)],
    ];
    const cardW = (WIDTH - 5 * 8) / 6;
    cards.forEach(([label, value], i) => {
      const cx = LEFT + i * (cardW + 8);
      doc.rect(cx, y, cardW, 40).fill(BAND);
      doc.rect(cx, y, 3, 40).fill(i === 0 ? ACCENT : BLUE);
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(6.5).text(label.toUpperCase(), cx + 10, y + 7, { width: cardW - 14, lineBreak: false });
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(14).text(value, cx + 10, y + 18, { width: cardW - 14, lineBreak: false });
    });
    y += 54;

    if (sections.length === 0) {
      doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(9).text('No cables on this quotation.', LEFT, y, { width: WIDTH });
    }

    sections.forEach((section) => {
      const blockH = Math.max(96, 32 + section.rows.length * 13 + 22);
      ensureRoom(Math.min(blockH, 200));
      // Line band.
      const cable = cableOf(section);
      const title = `Line ${section.lineNumber}:  ${section.materialNumber ? `${section.materialNumber}   ` : ''}${section.cableDescription}`;
      doc.rect(LEFT, y, WIDTH, 17).fill(BAND);
      doc.rect(LEFT, y, 3, 17).fill(BLUE);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(title, LEFT + 8, y + 4.5, { width: WIDTH - 200, lineBreak: false, ellipsis: true });
      if (cable && (positive(cable.outerDiameterMm) || positive(cable.weightKgKm))) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(7)
          .text(
            `Ø ${fmtNum(cable.outerDiameterMm, 1)} mm · ${fmtNum(cable.weightKgKm, 0)} kg/km${cable.estimated ? ' (estimated)' : ''}`,
            LEFT + WIDTH - 190,
            y + 5.5,
            { width: 182, align: 'right', lineBreak: false }
          );
      }
      y += 22;
      const blockTop = y;

      if (!section.hasSchedule) {
        doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(8).text('Drum schedule not yet defined for this cable.', LEFT + 8, y, { width: WIDTH - 8 });
        doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('Energya plans the drums for the ordered length; the schedule follows with the order confirmation.', LEFT + 8, y + 12, { width: WIDTH - 8 });
        y += 32;
        return;
      }

      // Drawing of the line's main drum (the row with most metres).
      const main = [...section.rows].sort((a, b) => b.totalLengthM - a.totalLengthM)[0];
      const mainSpec = specFor(main.drumCode);
      const mainFacts = rowFacts(section, main.drumCode, main.cuttingLengthM);
      drawDrum(doc, LEFT, blockTop, DRAW_W - 20, 70, {
        wood: /wood/i.test(drumTypeLabelFromCode(main.drumCode, mainSpec?.drumType) || 'Wooden'),
        cable: sheathHex(cable?.sheathColour),
        fillRatio: mainFacts.fill ?? 0.75,
        flange: mainSpec?.flange,
        width: mainSpec?.outerWidth,
        barrel: mainSpec?.barrel,
      });
      doc
        .fillColor(INK)
        .font('Helvetica-Bold')
        .fontSize(7)
        .text(`${main.drumCode}  × ${main.noOfDrums}`, LEFT, blockTop + 82, { width: DRAW_W - 10, align: 'center', lineBreak: false });
      if (mainSpec) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(6.2)
          .text(`Barrel ${fmtNum(mainSpec.barrel, 0)} · inner ${fmtNum(mainSpec.innerWidth, 0)} · outer ${fmtNum(mainSpec.outerWidth, 0)}`, LEFT, blockTop + 91, { width: DRAW_W - 10, align: 'center', lineBreak: false });
      }

      y = blockTop;
      drawColumnHeader();
      section.rows.forEach((row, idx) => {
        if (ensureRoom(13)) drawColumnHeader();
        const spec = specFor(row.drumCode);
        const f = rowFacts(section, row.drumCode, row.cuttingLengthM);
        if (idx % 2 === 1) doc.rect(tableLeft, y - 2, tableWidth, 12.5).fill('#F7F9FC');
        const values: Record<string, string> = {
          code: row.drumCode,
          type: spec ? drumTypeLabelFromCode(row.drumCode, spec.drumType) || 'n/a' : 'not in drum master',
          drums: String(row.noOfDrums),
          cut: fmtNum(row.cuttingLengthM),
          total: fmtNum(row.totalLengthM),
          tol: row.toleranceLabel,
          maxLoad: spec ? fmtNum(spec.maxWeight) : '',
          empty: spec ? fmtNum(spec.emptyDrumNetWeightKg) : '',
          cableKg: f.cableKg != null ? fmtNum(f.cableKg, 0) : 'n/a',
          gross: f.gross != null ? `${fmtNum(f.gross, 0)}${f.grossKnown ? '' : ' +drum'}` : 'n/a',
          fill: '',
        };
        placed.forEach((c) => {
          if (c.key === 'fill') return;
          doc
            .fillColor(c.key === 'type' && !spec ? ACCENT : INK)
            .font(c.key === 'code' ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(7.4)
            .text(values[c.key], c.x, y, { width: c.w, align: c.align, lineBreak: false, ellipsis: true });
        });
        const fillCol = placed.find((c) => c.key === 'fill')!;
        if (f.fill != null) {
          const pct = Math.round(f.fill * 100);
          const barW = fillCol.w - 26;
          const colour = f.fill > 1 ? ACCENT : f.fill > 0.92 ? '#D98A00' : '#2E8B57';
          doc.rect(fillCol.x, y + 1, barW, 5.5).fill('#E5E7EB');
          doc.rect(fillCol.x, y + 1, Math.min(barW, barW * f.fill), 5.5).fill(colour);
          doc.fillColor(colour).font('Helvetica-Bold').fontSize(7).text(`${pct}%`, fillCol.x + barW + 3, y, { width: 24, lineBreak: false });
        } else {
          doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('n/a', fillCol.x, y, { width: fillCol.w, lineBreak: false });
        }
        y += 12.5;
      });

      y += 2;
      doc.moveTo(tableLeft, y).lineTo(LEFT + WIDTH, y).lineWidth(0.4).strokeColor(RULE).stroke();
      y += 3;
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(7.5).text(`Cable total: ${section.totalLengthM} m on ${section.totalDrums} drum(s)`, tableLeft, y, {
        width: tableWidth,
        align: 'right',
      });
      y = Math.max(doc.y + 6, blockTop + 102);
    });

    if (sections.length > 0) {
      ensureRoom(120);
      doc.moveTo(LEFT, y).lineTo(LEFT + WIDTH, y).lineWidth(0.8).strokeColor(NAVY).stroke();
      y += 6;
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9.5).text(`All cables: ${input.document.grandTotalLengthM} m on ${input.document.grandTotalDrums} drum(s)`, LEFT, y, {
        width: WIDTH,
        align: 'right',
      });
      y = doc.y + 10;

      // Drum marking: what every drum carries (stencil + label).
      const boxW = 360;
      doc.rect(LEFT, y, boxW, 76).lineWidth(0.6).strokeColor(BLUE).stroke();
      doc.rect(LEFT, y, boxW, 14).fill(BLUE);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5).text('DRUM MARKING (each drum, both flanges)', LEFT + 6, y + 3.5, { width: boxW - 12, lineBreak: false });
      const marks = [
        `Customer / PO · ${input.customerName || 'customer'} · ${input.quotationNumber}`,
        'Cable designation, standard, voltage and material no.',
        'Drum no. x / y · length (m) · net and gross weight (kg)',
        'Cable end positions (inner / outer) and sealing caps on both ends',
        'Arrow: direction of rolling · lifting point · "Do not lay flat"',
      ];
      marks.forEach((m, i) => doc.fillColor(INK).font('Helvetica').fontSize(7).text(`•  ${m}`, LEFT + 8, y + 19 + i * 10.5, { width: boxW - 16, lineBreak: false }));
      const nx = LEFT + boxW + 16;
      const notes = [
        'Drum fill = cutting length ÷ maximum usable length for this cable on this drum (flange clearance and max load applied). Above 100% the drum is too small.',
        'Gross weight = cable weight on the drum + empty drum weight from the drum master (“+drum” where the empty weight is not recorded).',
        anyEstimated ? '* Weights of cables without a Cable Master record are estimated from the construction (IEC 60502 build-up).' : 'Cable weights and diameters are taken from the Cable Master.',
        'Drum dimensions are shown as recorded in the drum master; the source workbook does not state the unit. Max load is the permitted cable payload, not gross weight.',
      ];
      let ny = y;
      notes.forEach((n) => {
        doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(6.6).text(n, nx, ny, { width: LEFT + WIDTH - nx });
        ny = doc.y + 3;
      });
    }

    // Page footer on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.moveTo(LEFT, 570).lineTo(LEFT + WIDTH, 570).lineWidth(0.4).strokeColor(RULE).stroke();
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(6.8)
        .text(`Energya Cables · Drum schedule · ${input.quotationNumber} REV.${input.versionNo}`, LEFT, 575, { width: 400, lineBreak: false });
      doc.text(`Page ${i - range.start + 1} of ${range.count}`, LEFT + WIDTH - 120, 575, { width: 120, align: 'right', lineBreak: false });
    }

    doc.end();
  });
}
