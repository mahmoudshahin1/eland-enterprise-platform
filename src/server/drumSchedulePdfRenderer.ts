import fs from 'node:fs';
import { NOT_ENTERED, drumSizeText, packingTypeOf } from '../domain/packingType';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { drumTypeLabelFromCode, type DrumScheduleDocument, type DrumScheduleSection } from '../domain/drumScheduleDocument';
import { calculateDrumCapacity } from '../domain/drumCapacityCalculator';
import type { DrumMasterRecord } from '../types';

/**
 * Standalone Drum Schedule PDF. A separate file from the commercial offer.
 *
 * White Energya letterhead, then a summary strip (lines, drums, metres, estimated cable and gross weight). Each
 * cable line is a card: a shaded 3D drawing of its main drum (flanges with thickness, wound turns, hub and bolts,
 * floor shadow) with the drum dimensions on the left, and the drum rows on the right with the drum master
 * specification, cable weight per drum, gross weight per drum and how full the drum is (cutting length ÷ maximum
 * usable length for this cable). The document ends with the drum marking every drum carries. Content comes from
 * domain/drumScheduleDocument.ts.
 */

export interface DrumScheduleCableFacts {
  /** Overall diameter (mm) and weight (kg/km) — from Cable Master, or estimated from the construction. */
  outerDiameterMm?: number | null;
  weightKgKm?: number | null;
  estimated?: boolean;
  sheathColour?: string | null;
}

export interface DrumSchedulePdfInput {
  /** The issued quotation number; empty for a draft offer (no number before Sales issues it). */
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
  /** Shows each drum's Packing Type and flange x barrel x width. Off for a VIP (Eland) quotation, whose schedule stays as it is. */
  packing?: boolean;
}

const NAVY = '#003D7C';
const BLUE = '#0050A2';
const MID = '#3373B5';
const LIGHT = '#CCDCEC';
const PALE = '#F3F7FB';
const ACCENT = '#E23B2B';
const INK = '#1F2937';
const MUTED = '#64748B';
const RULE = '#DCE5EF';
const PAGE_W = 842;
const LEFT = 36;
const WIDTH = 770;
const PAGE_BOTTOM = 552;
/** Left panel of each cable card (drum drawing and its caption). */
const DRAW_W = 138;
const CARD_HEAD = 22;
const ROW_H = 13;
const MIN_BODY = 98;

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

const SHEATH: Record<string, string> = { black: '#2a2f35', red: '#b52a2a', orange: '#e8622c', blue: '#1f5fa8', grey: '#7d858d', green: '#2e7d4a', yellow: '#d9b42a' };
const sheathHex = (name?: string | null) => {
  const key = String(name || 'black').toLowerCase();
  return SHEATH[Object.keys(SHEATH).find((k) => key.includes(k)) || 'black'];
};

function shade(hex: string, k: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)));
  return `#${ch.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')}`;
}

function logoPath(): string {
  return path.join(process.cwd(), 'public', 'logo.png');
}

/** Cubic-Bezier constant for a quarter ellipse. */
const KAPPA = 0.5523;

/** Left half of the ellipse centred at (cx, cy), from the bottom point to the top point (the side facing the viewer). */
function leftHalfArc(doc: PDFKit.PDFDocument, cx: number, cy: number, rx: number, ry: number) {
  doc
    .bezierCurveTo(cx - KAPPA * rx, cy + ry, cx - rx, cy + KAPPA * ry, cx - rx, cy)
    .bezierCurveTo(cx - rx, cy - KAPPA * ry, cx - KAPPA * rx, cy - ry, cx, cy - ry);
}

/** One flange seen at an angle: rim (edge thickness) on its left, then the face. */
function drawFlange(
  doc: PDFKit.PDFDocument,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  thick: number,
  colour: string,
  opts: { wood: boolean; inner: boolean }
) {
  const rim = shade(colour, -0.42);
  doc.save().ellipse(cx - thick, cy, rx, ry).fill(rim).restore();
  doc.save().rect(cx - thick, cy - ry, thick, 2 * ry).fill(rim).restore();
  // Face: lit from the upper left; the inner face of the back flange sits in shade.
  const face = doc.radialGradient(cx - rx * 0.45, cy - ry * 0.45, 0, cx - rx * 0.2, cy - ry * 0.2, ry * 1.35);
  if (opts.inner) face.stop(0, shade(colour, -0.12)).stop(1, shade(colour, -0.48));
  else face.stop(0, shade(colour, 0.38)).stop(0.55, colour).stop(1, shade(colour, -0.32));
  doc.save().ellipse(cx, cy, rx, ry).fill(face).restore();
  if (opts.inner) return;

  doc.save().ellipse(cx, cy, rx, ry).clip();
  if (opts.wood) {
    // Boards across the flange and two battens over them.
    doc.lineWidth(0.35).strokeOpacity(0.45);
    for (let k = -4; k <= 4; k++) doc.moveTo(cx - rx, cy + (k * ry) / 4.5).lineTo(cx + rx, cy + (k * ry) / 4.5).stroke(shade(colour, -0.5));
    doc.strokeOpacity(1);
    doc.fillOpacity(0.9);
    for (const off of [-0.52, 0.52]) {
      const bx = cx + off * rx;
      doc.rect(bx - rx * 0.1, cy - ry, rx * 0.2, 2 * ry).fill(shade(colour, -0.14));
      doc.rect(bx - rx * 0.1, cy - ry, rx * 0.035, 2 * ry).fill(shade(colour, 0.25));
    }
  } else {
    // Pressed steel: radial ribs.
    doc.lineWidth(0.5).strokeOpacity(0.55);
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4;
      doc.moveTo(cx + Math.cos(ang) * rx * 0.3, cy + Math.sin(ang) * ry * 0.3).lineTo(cx + Math.cos(ang) * rx * 0.96, cy + Math.sin(ang) * ry * 0.96).stroke(shade(colour, -0.4));
    }
  }
  doc.restore();
  // Rim highlight on the lit side and a crisp outline.
  doc.save().ellipse(cx, cy, rx, ry).lineWidth(0.7).strokeOpacity(0.9).stroke(shade(colour, -0.5)).restore();
  doc.save().lineWidth(0.6).strokeOpacity(0.55);
  doc.moveTo(cx, cy - ry + 0.6);
  doc.bezierCurveTo(cx - KAPPA * rx, cy - ry + 0.6, cx - rx + 0.6, cy - KAPPA * ry, cx - rx + 0.6, cy).stroke(shade(colour, 0.6));
  doc.restore();
  // Hub plate, arbor hole and bolt circle.
  const hub = doc.radialGradient(cx - rx * 0.1, cy - ry * 0.1, 0, cx, cy, ry * 0.34);
  hub.stop(0, '#d5dade').stop(1, '#7b848c');
  doc.save().ellipse(cx, cy, rx * 0.34, ry * 0.34).fill(hub).restore();
  doc.save().ellipse(cx, cy, rx * 0.34, ry * 0.34).lineWidth(0.4).stroke('#5b636b').restore();
  doc.save().ellipse(cx + rx * 0.02, cy, rx * 0.12, ry * 0.12).fill('#16191c').restore();
  for (let b = 0; b < 6; b++) {
    const a = (b * Math.PI * 2) / 6 + Math.PI / 6;
    doc.save().ellipse(cx + Math.cos(a) * rx * 0.24, cy + Math.sin(a) * ry * 0.24, Math.max(0.5, rx * 0.035), Math.max(0.6, ry * 0.035)).fill('#3b4147').restore();
  }
}

/**
 * Cable drum standing on its flanges, seen three-quarter from the front right: floor shadow, back flange, the wound
 * cable as a lit cylinder with its turns and the outer end capped, then the front flange with boards (wood) or ribs
 * (steel), hub and bolts. The width : flange proportion follows the drum master; flange Ø and overall width are
 * dimensioned. The drawing is centred on `centreX`; returns its height.
 */
function drawDrum(
  doc: PDFKit.PDFDocument,
  centreX: number,
  y: number,
  h: number,
  opts: { wood: boolean; cable: string; fillRatio: number; flange?: number | null; width?: number | null; barrel?: number | null }
) {
  const flangeColour = opts.wood ? '#c39561' : '#8f989f';
  const ry = h / 2;
  const rx = ry * 0.4;
  const thick = Math.max(2.4, rx * 0.26);
  const proportion = Math.max(0.35, Math.min(1.3, (positive(opts.width) ?? 0.7) / (positive(opts.flange) ?? 1)));
  const axial = proportion * 2 * ry * 0.72;
  const span = rx + thick + axial + rx;
  const cy = y + ry;
  const cx0 = centreX - span / 2 + rx + thick - 8; // back flange face (room for the Ø call-out on the right)
  const cx1 = cx0 + axial; // front flange outer face
  const barrelR = ry * Math.max(0.3, Math.min(0.7, (positive(opts.barrel) ?? 0.5) / (positive(opts.flange) ?? 1)));
  const woundR = barrelR + (ry * 0.9 - barrelR) * Math.max(0.15, Math.min(1, opts.fillRatio || 0.7));
  const wrx = rx * (woundR / ry);

  // Floor shadow.
  const sx = (cx0 - thick - rx + cx1 + rx) / 2;
  const sw = (cx1 + rx - (cx0 - thick - rx)) / 2 + 4;
  const shadowY = cy + ry + 0.8;
  const sh = doc.radialGradient(sx, shadowY, 0, sx, shadowY, sw);
  sh.stop(0, '#0b1a2e', 0.32).stop(0.7, '#0b1a2e', 0.1).stop(1, '#0b1a2e', 0);
  doc.save().ellipse(sx, shadowY, sw, 3).fill(sh).restore();

  drawFlange(doc, cx0, cy, rx, ry, thick, flangeColour, { wood: opts.wood, inner: true });

  // Wound cable: cylinder from the back flange face to the front flange's inner face.
  const xr = cx1 - thick;
  const bodyPath = () => {
    doc.moveTo(cx0, cy - woundR).lineTo(xr, cy - woundR).lineTo(xr, cy + woundR).lineTo(cx0, cy + woundR);
    leftHalfArc(doc, cx0, cy, wrx, woundR);
    doc.closePath();
  };
  const body = doc.linearGradient(0, cy - woundR, 0, cy + woundR);
  body
    .stop(0, shade(opts.cable, -0.3))
    .stop(0.14, shade(opts.cable, 0.55))
    .stop(0.3, shade(opts.cable, 0.15))
    .stop(0.7, shade(opts.cable, -0.2))
    .stop(1, shade(opts.cable, -0.65));
  doc.save();
  bodyPath();
  doc.fill(body);
  doc.restore();
  // Turns: each one a curved groove and a highlight following the drum's curvature.
  const pitch = Math.max(2.4, Math.min(3.4, axial / 9));
  doc.save();
  bodyPath();
  doc.clip();
  for (let xx = cx0 - wrx + pitch * 0.5; xx < xr + wrx; xx += pitch) {
    doc.save().lineWidth(0.6).strokeOpacity(0.6).moveTo(xx, cy + woundR);
    leftHalfArc(doc, xx, cy, wrx, woundR);
    doc.stroke(shade(opts.cable, -0.78)).restore();
    doc.save().lineWidth(0.5).strokeOpacity(0.4).moveTo(xx + pitch * 0.42, cy + woundR);
    leftHalfArc(doc, xx + pitch * 0.42, cy, wrx, woundR);
    doc.stroke(shade(opts.cable, 0.72)).restore();
  }
  doc.restore();
  // Outer cable end: a short tail over the top turns, finished with a red sealing cap.
  const ty = cy - woundR;
  const tx = cx0 - wrx * 0.2;
  doc.save().lineWidth(Math.max(2, pitch * 0.75)).lineCap('round').strokeColor(shade(opts.cable, 0.08));
  doc.moveTo(xr - 1, ty + 0.8).bezierCurveTo(xr - axial * 0.4, ty - 0.6, tx + 5, ty - 0.8, tx, ty - 3.4).stroke();
  doc.restore();
  doc.save().circle(tx - 0.4, ty - 3.8, Math.max(1.6, pitch * 0.55)).fill('#c62828').restore();

  drawFlange(doc, cx1, cy, rx, ry, thick, flangeColour, { wood: opts.wood, inner: false });

  // Dimension call-outs.
  doc.save().lineWidth(0.5).strokeColor(MID);
  const dimX = cx1 + rx + 6;
  doc.moveTo(dimX, cy - ry).lineTo(dimX, cy + ry).stroke();
  doc.moveTo(dimX - 2, cy - ry).lineTo(dimX + 2, cy - ry).stroke();
  doc.moveTo(dimX - 2, cy + ry).lineTo(dimX + 2, cy + ry).stroke();
  doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6).text(`Ø ${fmtNum(opts.flange, 0)}`, dimX + 3, cy - 3, { lineBreak: false });
  const dimY = cy + ry + 7;
  const wx0 = cx0 - thick;
  const wx1 = cx1;
  doc.moveTo(wx0, dimY).lineTo(wx1, dimY).stroke();
  doc.moveTo(wx0, dimY - 2).lineTo(wx0, dimY + 2).stroke();
  doc.moveTo(wx1, dimY - 2).lineTo(wx1, dimY + 2).stroke();
  doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6).text(`W ${fmtNum(opts.width, 0)}`, wx1 + 4, dimY - 2.2, { width: 40, lineBreak: false });
  doc.restore();
  return h + 12;
}

export function renderDrumSchedulePdf(input: DrumSchedulePdfInput): Promise<Buffer> {
  const quoteRef = input.quotationNumber ? `${input.quotationNumber} REV.${input.versionNo}` : 'Draft (not yet issued)';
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
    const rowFacts = (s: DrumScheduleSection, drumCode: string, cut: number, laggedEmpty?: number | null) => {
      const cable = cableOf(s);
      const spec = specFor(drumCode);
      const w = positive(cable?.weightKgKm);
      const od = positive(cable?.outerDiameterMm);
      const cableKg = w ? (cut * w) / 1000 : null;
      // R13-7B: a lagged drum weighs what its lagged weight says (or the plain weight when that is missing).
      const empty = positive(laggedEmpty ?? spec?.emptyDrumNetWeightKg);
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
            emptyDrumNetWeightKg: laggedEmpty ?? spec.emptyDrumNetWeightKg ?? null,
          },
          { cableDiameterMm: od, approxWeightKgKm: w }
        ).maximumUsableLengthMeters;
        if (cap && cap > 0) fill = cut / cap;
      }
      return { cableKg, gross, grossKnown: empty != null, fill };
    };

    const columns: Column[] = [
      { key: 'code', label: 'Drum code', w: 62, align: 'left' },
      { key: 'type', label: input.packing ? 'Packing type' : 'Type', w: input.packing ? 66 : 52, align: 'left' },
      ...(input.packing ? [{ key: 'size', label: 'F x B x W (mm)', w: 72, align: 'left' as const }] : []),
      { key: 'drums', label: 'Drums', w: 32, align: 'right' },
      { key: 'cut', label: 'Cutting (m)', w: 52, align: 'right' },
      { key: 'total', label: 'Total (m)', w: 50, align: 'right' },
      { key: 'tol', label: 'Tolerance', w: 48, align: 'right' },
      { key: 'maxLoad', label: 'Max load (kg)', w: 56, align: 'right' },
      ...(showEmptyWeight ? [{ key: 'empty', label: 'Empty wt (kg)', w: 54, align: 'right' as const }] : []),
      { key: 'cableKg', label: 'Cable kg', w: 46, align: 'right' },
      { key: 'gross', label: 'Gross kg', w: 56, align: 'right' },
      { key: 'fill', label: 'Drum fill', w: 76, align: 'left' },
    ];
    const tableLeft = LEFT + DRAW_W + 12;
    const tableRight = LEFT + WIDTH - 10;
    const tableWidth = tableRight - tableLeft;
    const used = columns.reduce((acc, c) => acc + c.w, 0);
    const gap = (tableWidth - 6 - used) / columns.length;
    let cursor = tableLeft + 6;
    const placed = columns.map((c) => {
      const x = cursor;
      cursor += c.w + gap;
      return { ...c, x, w: c.w + gap - 6 };
    });

    let y = 0;
    const drawHeader = (continued: boolean) => {
      doc.rect(0, 0, PAGE_W, 66).fill('#ffffff');
      const logo = logoPath();
      let titleX = LEFT;
      if (fs.existsSync(logo)) {
        try {
          doc.image(logo, LEFT, 12, { fit: [104, 40] });
          doc.moveTo(LEFT + 114, 16).lineTo(LEFT + 114, 50).lineWidth(0.8).strokeColor(LIGHT).stroke();
          titleX = LEFT + 126;
        } catch {
          titleX = LEFT;
        }
      }
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(20).text('DRUM SCHEDULE', titleX, 15, { width: 300, lineBreak: false, characterSpacing: 1.2 });
      doc
        .fillColor(MID)
        .font('Helvetica')
        .fontSize(8)
        .text(`Packing & dispatch plan${continued ? '  ·  continued' : ''}`, titleX, 40, { width: 300, lineBreak: false, characterSpacing: 0.4 });

      // Reference panel.
      const pw = 236;
      const px = LEFT + WIDTH - pw;
      doc.roundedRect(px, 10, pw, 46, 5).fill(PALE);
      doc.rect(px, 10, 3, 46).fill(NAVY);
      const meta: Array<[string, string]> = [
        ['Quotation', quoteRef],
        ['Customer', input.customerName || '—'],
        [input.inquiryNumber ? 'Inquiry · Date' : 'Date', `${input.inquiryNumber ? `${input.inquiryNumber} · ` : ''}${input.generatedAt.slice(0, 10)}`],
      ];
      meta.forEach(([label, value], i) => {
        const my = 16 + i * 12.5;
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(6.3).text(label.toUpperCase(), px + 12, my + 1, { width: 70, lineBreak: false, characterSpacing: 0.3 });
        doc
          .fillColor(i === 0 ? NAVY : INK)
          .font(i === 0 ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(i === 0 ? 9 : 8)
          .text(value, px + 82, my, { width: pw - 92, align: 'right', lineBreak: false, ellipsis: true });
      });
      doc.rect(0, 64, PAGE_W, 3).fill(NAVY);
      doc.rect(0, 67, PAGE_W, 1.2).fill(ACCENT);
      y = 82;
    };

    const drawColumnHeader = () => {
      doc.roundedRect(tableLeft, y - 3, tableWidth, 14, 3).fill(PALE);
      placed.forEach((c) => {
        // Headings stay on one line: a heading wider than its column is set slightly smaller.
        const label = c.label.toUpperCase();
        const size = Math.max(5.2, Math.min(6.2, (6.2 * c.w) / Math.max(1, doc.font('Helvetica-Bold').fontSize(6.2).widthOfString(label))));
        doc.fillColor(MID).font('Helvetica-Bold').fontSize(size).text(label, c.x, y + 1, { width: c.w + 1, align: c.align, lineBreak: false });
      });
      y += 15;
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

    // Summary strip.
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
    const cardGap = 10;
    const cardW = (WIDTH - 5 * cardGap) / 6;
    cards.forEach(([label, value], i) => {
      const cx = LEFT + i * (cardW + cardGap);
      doc.roundedRect(cx, y, cardW, 40, 5).fill(i === 0 ? NAVY : PALE);
      if (i > 0) doc.roundedRect(cx, y, cardW, 40, 5).lineWidth(0.6).stroke(LIGHT);
      doc.rect(cx + 10, y + 9, 14, 2).fill(i === 0 ? ACCENT : MID);
      doc
        .fillColor(i === 0 ? '#BFD3EA' : MUTED)
        .font('Helvetica-Bold')
        .fontSize(6.3)
        .text(label.toUpperCase(), cx + 30, y + 7, { width: cardW - 36, lineBreak: false, characterSpacing: 0.4 });
      doc.fillColor(i === 0 ? '#ffffff' : NAVY).font('Helvetica-Bold').fontSize(15).text(value, cx + 10, y + 19, { width: cardW - 16, lineBreak: false });
    });
    y += 54;

    if (sections.length === 0) {
      doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(9).text('No cables on this quotation.', LEFT, y, { width: WIDTH });
    }

    /** Card frame plus its header strip (line badge, material no., description, cable facts). */
    const drawCardHead = (section: DrumScheduleSection, top: number, bodyH: number | null) => {
      const cable = cableOf(section);
      if (bodyH != null) {
        doc.roundedRect(LEFT, top, WIDTH, CARD_HEAD + bodyH, 6).fill('#ffffff');
        doc.roundedRect(LEFT, top, WIDTH, CARD_HEAD + bodyH, 6).lineWidth(0.7).stroke(LIGHT);
      }
      doc.save();
      doc.roundedRect(LEFT, top, WIDTH, CARD_HEAD + 6, 6).clip();
      doc.rect(LEFT, top, WIDTH, CARD_HEAD).fill(PALE);
      doc.restore();
      doc.moveTo(LEFT, top + CARD_HEAD).lineTo(LEFT + WIDTH, top + CARD_HEAD).lineWidth(0.6).strokeColor(LIGHT).stroke();
      doc.circle(LEFT + 15, top + CARD_HEAD / 2, 7.5).fill(NAVY);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5).text(String(section.lineNumber), LEFT + 7.5, top + CARD_HEAD / 2 - 3, { width: 15, align: 'center', lineBreak: false });
      const title = `Line ${section.lineNumber}:  ${section.materialNumber ? `${section.materialNumber}   ` : ''}${section.cableDescription}`;
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8.5).text(title, LEFT + 30, top + 7, { width: WIDTH - 250, lineBreak: false, ellipsis: true });
      if (cable && (positive(cable.outerDiameterMm) || positive(cable.weightKgKm))) {
        const facts = `Ø ${fmtNum(cable.outerDiameterMm, 1)} mm · ${fmtNum(cable.weightKgKm, 0)} kg/km${cable.estimated ? ' (estimated)' : ''}`;
        doc.font('Helvetica-Bold').fontSize(7);
        const fw = doc.widthOfString(facts) + 16;
        const fx = LEFT + WIDTH - 10 - fw;
        doc.roundedRect(fx, top + 5, fw, 12, 6).fill('#ffffff');
        doc.roundedRect(fx, top + 5, fw, 12, 6).lineWidth(0.5).stroke(LIGHT);
        doc.fillColor(MID).text(facts, fx + 8, top + 8, { width: fw - 16, lineBreak: false });
      }
    };

    sections.forEach((section) => {
      const cable = cableOf(section);
      if (!section.hasSchedule) {
        ensureRoom(CARD_HEAD + 40);
        const top = y;
        drawCardHead(section, top, 34);
        doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(8).text('Drum schedule not yet defined for this cable.', LEFT + 14, top + CARD_HEAD + 7, { width: WIDTH - 28 });
        doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('Energya plans the drums for the ordered length; the schedule follows with the order confirmation.', LEFT + 14, top + CARD_HEAD + 19, { width: WIDTH - 28 });
        y = top + CARD_HEAD + 34 + 10;
        return;
      }

      // The card stays on one page when it fits on one; a very long one continues without its frame.
      const tableH = 15 + section.rows.length * ROW_H + 22;
      const bodyH = Math.max(MIN_BODY, tableH + 12);
      const fitsOnePage = 82 + CARD_HEAD + bodyH <= PAGE_BOTTOM;
      ensureRoom(fitsOnePage ? CARD_HEAD + bodyH : CARD_HEAD + MIN_BODY);
      const top = y;
      drawCardHead(section, top, fitsOnePage ? bodyH : null);
      const blockTop = top + CARD_HEAD + 8;

      // Drawing of the line's main drum (the row with most metres).
      const main = [...section.rows].sort((a, b) => b.totalLengthM - a.totalLengthM)[0];
      const mainSpec = specFor(main.drumCode);
      const mainFacts = rowFacts(section, main.drumCode, main.cuttingLengthM);
      drawDrum(doc, LEFT + DRAW_W / 2, blockTop + 2, 50, {
        wood: /wood/i.test(drumTypeLabelFromCode(main.drumCode, mainSpec?.drumType) || 'Wooden'),
        cable: sheathHex(cable?.sheathColour),
        fillRatio: mainFacts.fill ?? 0.75,
        flange: mainSpec?.flange,
        width: mainSpec?.outerWidth,
        barrel: mainSpec?.barrel,
      });
      doc
        .fillColor(NAVY)
        .font('Helvetica-Bold')
        .fontSize(7.2)
        .text(`${main.drumCode}  × ${main.noOfDrums}`, LEFT + 4, blockTop + 67, { width: DRAW_W - 8, align: 'center', lineBreak: false });
      if (mainSpec) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(6)
          .text(`Barrel ${fmtNum(mainSpec.barrel, 0)} · inner ${fmtNum(mainSpec.innerWidth, 0)} · outer ${fmtNum(mainSpec.outerWidth, 0)}`, LEFT + 4, blockTop + 76, { width: DRAW_W - 8, align: 'center', lineBreak: false });
      }
      if (fitsOnePage) doc.moveTo(LEFT + DRAW_W + 4, top + CARD_HEAD + 8).lineTo(LEFT + DRAW_W + 4, top + CARD_HEAD + bodyH - 8).lineWidth(0.5).strokeColor(RULE).stroke();

      y = blockTop;
      drawColumnHeader();
      section.rows.forEach((row, idx) => {
        if (ensureRoom(ROW_H)) drawColumnHeader();
        const spec = specFor(row.drumCode);
        const f = rowFacts(section, row.drumCode, row.cuttingLengthM, row.lagged ? row.emptyWeightKg ?? null : undefined);
        if (idx % 2 === 1) doc.rect(tableLeft, y - 3, tableWidth, ROW_H).fill('#F8FAFD');
        const values: Record<string, string> = {
          code: row.lagged ? `${row.drumCode}*` : row.drumCode,
          type: !spec ? 'not in drum master' : input.packing ? packingTypeOf(spec) ?? NOT_ENTERED : drumTypeLabelFromCode(row.drumCode, spec.drumType) || 'n/a',
          size: spec ? drumSizeText({ flange: spec.flange, barrel: spec.barrel, width: spec.outerWidth }) : NOT_ENTERED,
          drums: String(row.noOfDrums),
          cut: fmtNum(row.cuttingLengthM),
          total: fmtNum(row.totalLengthM),
          tol: row.toleranceLabel,
          maxLoad: spec ? fmtNum(spec.maxWeight) : '',
          empty: spec ? fmtNum(row.lagged && row.emptyWeightKg != null ? row.emptyWeightKg : spec.emptyDrumNetWeightKg) : '',
          cableKg: f.cableKg != null ? fmtNum(f.cableKg, 0) : 'n/a',
          gross: f.gross != null ? `${fmtNum(f.gross, 0)}${f.grossKnown ? '' : ' +drum'}` : 'n/a',
          fill: '',
        };
        placed.forEach((c) => {
          if (c.key === 'fill') return;
          doc
            .fillColor(c.key === 'type' && !spec ? ACCENT : c.key === 'code' ? NAVY : INK)
            .font(c.key === 'code' || c.key === 'drums' ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(7.4)
            .text(values[c.key], c.x, y, { width: c.w, align: c.align, lineBreak: false, ellipsis: true });
        });
        const fillCol = placed.find((c) => c.key === 'fill')!;
        if (f.fill != null) {
          const pct = Math.round(f.fill * 100);
          const barW = fillCol.w - 28;
          const colour = f.fill > 1 ? ACCENT : f.fill > 0.92 ? '#D98A00' : '#2E8B57';
          doc.roundedRect(fillCol.x, y + 0.8, barW, 6, 3).fill('#E5EAF0');
          doc.roundedRect(fillCol.x, y + 0.8, Math.max(6, Math.min(barW, barW * f.fill)), 6, 3).fill(colour);
          doc.fillColor(colour).font('Helvetica-Bold').fontSize(7).text(`${pct}%`, fillCol.x + barW + 4, y, { width: 24, lineBreak: false });
        } else {
          doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('n/a', fillCol.x, y, { width: fillCol.w, lineBreak: false });
        }
        y += ROW_H;
      });

      y += 1;
      doc.moveTo(tableLeft, y).lineTo(tableRight, y).lineWidth(0.5).strokeColor(RULE).stroke();
      y += 5;
      const totalText = `Cable total: ${section.totalLengthM} m on ${section.totalDrums} drum(s)`;
      doc.font('Helvetica-Bold').fontSize(7.5);
      const tw = doc.widthOfString(totalText) + 18;
      doc.roundedRect(tableRight - tw, y - 2, tw, 13, 6.5).fill(NAVY);
      doc.fillColor('#ffffff').text(totalText, tableRight - tw + 9, y + 1.2, { width: tw - 18, align: 'right', lineBreak: false });
      // R13-7B: which drums are lagged, said on the cable's own card.
      if (section.rows.some((r) => r.lagged)) {
        const note = `* Lagged drum: the weights include the lagging.${section.rows.some((r) => r.lagged && r.understated) ? ' Where a lagged weight is not available the weight without lagging is shown.' : ''}`;
        doc.fillColor(MUTED).font('Helvetica').fontSize(6.5).text(note, tableLeft, y + 1.5, { width: Math.max(60, tableWidth - tw - 10), lineBreak: false, ellipsis: true });
      }
      y = fitsOnePage ? top + CARD_HEAD + bodyH + 10 : Math.max(y + 22, blockTop + MIN_BODY);
    });

    if (sections.length > 0) {
      ensureRoom(118);
      const allText = `All cables: ${input.document.grandTotalLengthM} m on ${input.document.grandTotalDrums} drum(s)`;
      doc.font('Helvetica-Bold').fontSize(9.5);
      const aw = doc.widthOfString(allText) + 28;
      doc.roundedRect(LEFT + WIDTH - aw, y, aw, 20, 4).fill(NAVY);
      doc.fillColor('#ffffff').text(allText, LEFT + WIDTH - aw + 14, y + 5.5, { width: aw - 28, align: 'right', lineBreak: false });
      y += 30;

      // Drum marking: what every drum carries (stencil + label).
      const boxW = 372;
      const boxH = 84;
      doc.roundedRect(LEFT, y, boxW, boxH, 6).fill(PALE);
      doc.roundedRect(LEFT, y, boxW, boxH, 6).lineWidth(0.6).stroke(LIGHT);
      doc.save();
      doc.roundedRect(LEFT, y, boxW, boxH, 6).clip();
      doc.rect(LEFT, y, boxW, 16).fill(NAVY);
      doc.restore();
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5).text('DRUM MARKING (each drum, both flanges)', LEFT + 10, y + 4.5, { width: boxW - 20, lineBreak: false, characterSpacing: 0.3 });
      const marks = [
        `Customer / PO · ${input.customerName || 'customer'} · ${input.quotationNumber || input.inquiryNumber || 'draft offer'}`,
        'Cable designation, standard, voltage and material no.',
        'Drum no. x / y · length (m) · net and gross weight (kg)',
        'Cable end positions (inner / outer) and sealing caps on both ends',
        'Arrow: direction of rolling · lifting point · "Do not lay flat"',
      ];
      marks.forEach((m, i) => {
        const my = y + 23 + i * 11.5;
        doc.circle(LEFT + 14, my + 3, 1.6).fill(MID);
        doc.fillColor(INK).font('Helvetica').fontSize(7).text(m, LEFT + 21, my, { width: boxW - 30, lineBreak: false });
      });
      const nx = LEFT + boxW + 18;
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(7).text('NOTES', nx, y, { width: 200, characterSpacing: 0.6, lineBreak: false });
      const notes = [
        'Drum fill = cutting length ÷ maximum usable length for this cable on this drum (flange clearance and max load applied). Above 100% the drum is too small.',
        'Gross weight = cable weight on the drum + empty drum weight from the drum master (“+drum” where the empty weight is not recorded).',
        anyEstimated ? '* Weights of cables without a Cable Master record are estimated from the construction (IEC 60502 build-up).' : 'Cable weights and diameters are taken from the Cable Master.',
        'Drum dimensions are shown as recorded in the drum master; the source workbook does not state the unit. Max load is the permitted cable payload, not gross weight.',
      ];
      let ny = y + 12;
      notes.forEach((n) => {
        doc.rect(nx, ny + 1, 1.5, 7).fill(LIGHT);
        doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(6.6).text(n, nx + 7, ny, { width: LEFT + WIDTH - nx - 7 });
        ny = doc.y + 3.5;
      });
    }

    // Page footer on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.moveTo(LEFT, 568).lineTo(LEFT + WIDTH, 568).lineWidth(0.5).strokeColor(LIGHT).stroke();
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(6.8)
        .text(`Energya Cables · Drum schedule · ${quoteRef}`, LEFT, 574, { width: 400, lineBreak: false });
      doc.fillColor(NAVY).font('Helvetica-Bold').text(`Page ${i - range.start + 1} of ${range.count}`, LEFT + WIDTH - 120, 574, { width: 120, align: 'right', lineBreak: false });
    }

    doc.end();
  });
}
