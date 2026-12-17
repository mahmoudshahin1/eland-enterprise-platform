import { WORDMARK_COLOURS, buildElsewedyHelalWordmark } from '../../domain/tds/elsewedyHelalWordmark';
import { buildCableHeroScene, type DiagramScene, type DiagramShape } from '../../domain/tds/tdsDiagramGeometry';
import { TDS_ICON_PATHS, TDS_PALETTE as P, TDS_SHEATH_SWATCH } from '../../domain/tds/tdsPalette';
import { SPECIFICATION_HEADERS, electricalHeaders } from '../../domain/tds/tdsTableLabels';
import type { TdsSheet } from '../../domain/tds/tdsSheetModel';
import {
  COMPACT_SCALE,
  NORMAL_SCALE,
  bulletList,
  drawCardRow,
  numberedList,
  stack,
  tableBlock,
  textBlock,
  type Block,
  type Card,
  type TdsScale,
} from './tdsPdfBlocks';
import type { PdfCanvas } from './tdsPdfCanvas';

/**
 * Full-colour A4 Technical Data Sheet, drawn from the same TdsSheet model and the same diagram geometry as the
 * HTML preview. Presentation only; there is no customer name or customer logo, and the DRAFT notice appears
 * only while the cable is not approved by the Technical Office.
 */

export const TDS_PAGE = { width: 210, height: 297, marginX: 11, marginTop: 9, footerBottom: 12, stripHeight: 8 } as const;

function paintScene(c: PdfCanvas, scene: DiagramScene, x: number, y: number, width: number, height: number): void {
  const { viewBox } = scene;
  const k = Math.min(width / viewBox.width, height / viewBox.height);
  const ox = x + (width - viewBox.width * k) / 2 - viewBox.x * k;
  const oy = y + (height - viewBox.height * k) / 2 - viewBox.y * k;
  const px = (v: number) => v * k + ox;
  const py = (v: number) => v * k + oy;
  scene.shapes.forEach((shape: DiagramShape) => {
    switch (shape.kind) {
      case 'circle':
        c.circle(px(shape.cx), py(shape.cy), shape.r * k, {
          fill: shape.fill,
          stroke: shape.stroke,
          strokeWidth: shape.strokeWidth === undefined ? undefined : shape.strokeWidth * k,
          opacity: shape.opacity,
          strokeOpacity: shape.strokeOpacity,
        });
        break;
      case 'ellipse':
        c.ellipse(px(shape.cx), py(shape.cy), shape.rx * k, shape.ry * k, {
          fill: shape.fill,
          stroke: shape.stroke,
          strokeWidth: shape.strokeWidth === undefined ? undefined : shape.strokeWidth * k,
          opacity: shape.opacity,
          strokeOpacity: shape.strokeOpacity,
        });
        break;
      case 'path':
        c.path(
          shape.points.map(([x, y]) => [px(x), py(y)] as [number, number]),
          shape.closed ?? false,
          {
            fill: shape.fill,
            stroke: shape.stroke,
            strokeWidth: shape.strokeWidth === undefined ? undefined : shape.strokeWidth * k,
            strokeOpacity: shape.strokeOpacity,
          }
        );
        break;
      case 'ring':
        c.ring(px(shape.cx), py(shape.cy), shape.rInner * k, shape.rOuter * k, shape.fill);
        break;
      case 'rect':
        c.rect(px(shape.x), py(shape.y), shape.width * k, shape.height * k, { fill: shape.fill, radius: shape.rx * k });
        break;
      case 'line':
        c.line(px(shape.x1), py(shape.y1), px(shape.x2), py(shape.y2), shape.stroke, shape.strokeWidth * k, shape.strokeOpacity);
        break;
      case 'text': {
        const size = shape.size * k;
        const width = size * shape.text.length * 0.75 + 4;
        const left = shape.anchor === 'middle' ? px(shape.x) - width / 2 : px(shape.x);
        c.text(shape.text, left, py(shape.y) - size * 0.8, {
          size,
          color: shape.fill,
          bold: shape.weight >= 600,
          width,
          align: shape.anchor === 'middle' ? 'center' : 'left',
          letterSpacing: shape.letterSpacing === undefined ? undefined : shape.letterSpacing * k,
        });
        break;
      }
    }
  });
}

/** Paints the Elsewedy Helal wordmark (white and orange, for the navy band) `height` mm tall; returns its width. */
export function drawWordmark(c: PdfCanvas, x: number, y: number, height: number): number {
  const mark = buildElsewedyHelalWordmark();
  const k = height / mark.height;
  const colours = WORDMARK_COLOURS.onDark;
  mark.shapes.forEach((shape) => {
    const colour = colours[shape.tone];
    if (shape.kind === 'stroke') {
      c.vectorPath(shape.d, x, y, k, { stroke: colour, strokeWidth: shape.width });
    } else {
      c.circle(x + shape.cx * k, y + shape.cy * k, shape.r * k, shape.fill ? { fill: colour } : { stroke: colour, strokeWidth: shape.width * k });
    }
  });
  return mark.width * k;
}

/** Height of the navy header band (logo, Elsewedy Helal lockup, document title and references). */
export const TDS_HEADER_BAND = 31;

function drawHeader(c: PdfCanvas, sheet: TdsSheet): number {
  const { marginX, width } = TDS_PAGE;
  const band = TDS_HEADER_BAND;
  c.rect(0, 0, width, band, { fill: P.navy });
  // Soft light from the top edge, an orange accent rule along the bottom.
  c.rect(0, 0, width, band * 0.55, { fill: { kind: 'linear-v', id: 'hdr', stops: [{ offset: 0, color: '#ffffff', opacity: 0.08 }, { offset: 1, color: '#ffffff', opacity: 0 }] } });
  c.rect(0, band - 0.9, width, 0.9, { fill: P.accent });

  const logoHeight = 15;
  const logoY = (band - logoHeight) / 2 - 0.6;
  const logoWidth = c.logo(marginX - 1.5, logoY, logoHeight);

  // Elsewedy Helal wordmark after a hairline divider, centred on the band.
  const dx = marginX - 1.5 + logoWidth + 4;
  c.line(dx, band / 2 - 7, dx, band / 2 + 6, P.white, 0.2, 0.35);
  const lx = dx + 4.5;
  const wordmarkHeight = 10;
  const wordWidth = drawWordmark(c, lx, band / 2 - wordmarkHeight / 2 - 0.4, wordmarkHeight);

  // Document title and references, right-aligned in the band.
  const rightX = lx + wordWidth + 6;
  const rightW = width - marginX - rightX;
  let y = 6.2;
  y += c.text('TECHNICAL DATA SHEET', rightX, y, { size: 5.4, color: P.white, bold: true, width: rightW, align: 'right', letterSpacing: 1.25 });
  y += 0.6 + c.text(sheet.categoryTitle, rightX, y + 0.6, { size: 3, color: '#9cc3ee', width: rightW, align: 'right', letterSpacing: 0.55 });
  y += 1.4 + c.text(`Document: ${sheet.documentNumber} · Rev. ${sheet.revision} · Issued: ${sheet.issued}`, rightX, y + 1.4, { size: 2.3, color: '#dbe6f4', width: rightW, align: 'right' });
  y += 0.6 + c.text(`Material no.: ${sheet.materialNumber}`, rightX, y + 0.6, { size: 2.3, color: '#dbe6f4', width: rightW, align: 'right' });
  if (sheet.draft) {
    // Draft notice on a white pill so the red stays legible on navy.
    const w = c.textWidth(sheet.draftNotice, { size: 2.3, bold: true }) + 4;
    const px = width - marginX - w;
    c.rect(px, band + 1.6, w, 4, { fill: '#fdeceb', radius: 2 });
    c.text(sheet.draftNotice, px, band + 2.4, { size: 2.3, color: P.draftRed, bold: true, width: w, align: 'center' });
    return band + 6.4;
  }
  return band + 1.5;
}

function drawHero(c: PdfCanvas, sheet: TdsSheet, y: number, compact: boolean): number {
  const { marginX, width } = TDS_PAGE;
  const inner = width - 2 * marginX;
  const legendWidth = compact ? 100 : 52;
  const leftWidth = inner - legendWidth - 6;
  let left = y;
  left += c.text(sheet.designation, marginX, left, { size: 16, color: P.blue, bold: true, width: leftWidth, letterSpacing: -0.5 });
  left += 0.5 + c.text(sheet.voltageLabel, marginX, left + 0.5, { size: 9.6, color: P.accent, bold: true, width: leftWidth });
  left += 2 + c.text(sheet.keySpecs.map((spec) => `• ${spec}`).join('   '), marginX, left + 2, { size: 2.9, color: P.blue, width: leftWidth });

  const entry = compact ? 2.5 : 2.7;
  const step = compact ? 3.7 : 4.2;
  const legendX = marginX + leftWidth + 6;
  const columns = compact ? 2 : 1;
  const perColumn = Math.ceil(sheet.legend.length / columns);
  const labelWidth = legendWidth / columns - 7;
  // Each entry is as tall as its label, so a label that wraps pushes the next entry down instead of overlapping it.
  const columnBottoms: number[] = [];
  sheet.legend.forEach((layer, index) => {
    const col = Math.floor(index / perColumn);
    const lx = legendX + col * (legendWidth / columns);
    const ly = index % perColumn === 0 ? y : columnBottoms[col];
    c.circle(lx + 2.2, ly + 2.2, 2.2, { fill: P.blue });
    c.text(String(layer.n), lx, ly + 1.3, { size: 2.4, color: P.white, bold: true, width: 4.4, align: 'center' });
    const labelHeight = c.text(layer.label, lx + 6.6, ly + 0.9, { size: entry, color: P.muted, width: labelWidth });
    columnBottoms[col] = ly + Math.max(step, labelHeight + 1.5);
  });
  return Math.max(left, ...columnBottoms);
}

function cardsFor(c: PdfCanvas, sheet: TdsSheet, s: TdsScale) {
  const e = sheet.electrical;
  const spec = sheet.specification;
  const general: Card = {
    title: 'GENERAL INFORMATION',
    content: stack([tableBlock(c, s, [33, 67], sheet.general.map((row) => ({ cells: [row.label, row.value], keyFirst: true }))), textBlock(c, '* Tapes may be used when necessary', s.small, P.muted)], 1.1),
  };
  const construction: Card = { title: 'CONSTRUCTION', content: numberedList(c, sheet.construction, s) };
  const tests: Card = { title: 'TESTS', content: bulletList(c, sheet.tests, s) };
  const marking: Card = {
    title: 'CABLE MARKING',
    content: stack([
      textBlock(c, sheet.marking.brand, 2.5, P.text, true),
      textBlock(c, sheet.marking.line1, s.body, P.text),
      textBlock(c, sheet.marking.line2, s.body, P.text),
      textBlock(c, sheet.marking.meter, s.body, P.text),
      textBlock(c, sheet.marking.note, s.small, P.muted),
    ], 0.5),
  };
  const packing: Card = { title: 'PACKING', content: bulletList(c, sheet.packing, s) };
  const swatch = TDS_SHEATH_SWATCH[sheet.sheathing.colour] || TDS_SHEATH_SWATCH.Black;
  const sheathingText = stack([textBlock(c, `${sheet.sheathing.material} / ${sheet.sheathing.colour}`, 2.5, P.text, true), textBlock(c, sheet.sheathing.note, s.small, P.muted)], 0.6);
  const sheathing: Card = {
    title: 'SHEATHING MATERIAL / COLOR',
    content: {
      height: (w) => Math.max(12, sheathingText.height(w - 14.6)),
      draw(x, y, w) {
        c.circle(x + 6, y + 6, 6, { fill: swatch, stroke: P.text, strokeWidth: 0.5 });
        sheathingText.draw(x + 14.6, y, w - 14.6);
      },
    },
  };
  const temps: Block = {
    height: () => sheet.electricalTemps.length * (s.body * 1.2 + 0.2) + 1.4,
    draw(x, y, w) {
      sheet.electricalTemps.forEach((t, i) => {
        const ty = y + i * (s.body * 1.2 + 0.2);
        c.text(t.label, x, ty, { size: s.body, color: P.text, width: w * 0.6 });
        c.text(t.value, x + w * 0.4, ty, { size: s.body, color: P.text, bold: true, width: w * 0.6, align: 'right' });
      });
    },
  };
  const tempLabel = sheet.electricalTemps[0].value.replace(' °C', '');
  const electrical: Card = {
    title: 'ELECTRICAL DATA',
    content: stack([
      temps,
      tableBlock(c, s, [0.75, ...Array(8).fill(1)], [
        { cells: electricalHeaders(tempLabel), head: true },
        { cells: [e.size, e.r20, e.rTheta, e.reactance, e.capacitance, e.chargingCurrent, e.dielectricLoss, e.currentAir, e.currentGround] },
      ]),
      textBlock(c, sheet.electricalNote, s.small, P.muted),
    ], 1.1),
  };
  const specification: Card = {
    title: 'SPECIFICATIONS',
    content: stack([
      tableBlock(c, s, Array(6).fill(1), [
        { cells: [...SPECIFICATION_HEADERS], head: true },
        { cells: [spec.coresBySize, spec.overallDiameter, spec.weight, spec.bendingRadius, spec.screenCsa, spec.packingType] },
      ]),
      ...sheet.specificationNotes.map((note) => textBlock(c, note, s.small, P.muted)),
    ], 1.1),
  };
  return { general, construction, tests, marking, packing, sheathing, electrical, specification };
}

function drawFooter(c: PdfCanvas, sheet: TdsSheet): void {
  const { marginX, width, height, footerBottom, stripHeight } = TDS_PAGE;
  const top = height - footerBottom - 9;
  c.text('Prepared By:', marginX, top, { size: 2.4, color: P.navy, bold: true });
  c.text(sheet.preparedBy, marginX, top + 3.6, { size: 2.4, color: P.blue, bold: true });
  c.text('Date:', marginX + 62, top, { size: 2.4, color: P.navy, bold: true });
  c.text(sheet.date, marginX + 62, top + 3.6, { size: 2.4, color: P.blue, bold: true });
  const iconWidth = 23;
  let ix = width - marginX - sheet.icons.length * iconWidth - (sheet.icons.length - 1) * 5;
  sheet.icons.forEach((icon) => {
    const paths = TDS_ICON_PATHS[icon.key];
    const style = icon.key === 'flame' ? { fill: P.draftRed } : { stroke: P.accent, strokeWidth: icon.key === 'bend' ? 2 : 1.8 };
    c.icon(paths, ix + (iconWidth - 8) / 2, top - 2.6, 8, style);
    // The subtitle follows the title's real height, so a title that wraps does not run into it.
    const titleHeight = c.text(icon.title, ix, top + 5.6, { size: 1.8, color: P.muted, bold: true, width: iconWidth, align: 'center' });
    c.text(icon.subtitle, ix, top + 5.8 + titleHeight, { size: 1.7, color: P.muted, width: iconWidth, align: 'center' });
    ix += iconWidth + 5;
  });
  c.rect(0, height - stripHeight, width, stripHeight, { fill: P.navy });
  const ty = height - stripHeight + 2.7;
  c.text('ENERGYA CABLES · ELSEWEDY HELAL', marginX, ty, { size: 2.4, color: P.white, bold: true, letterSpacing: 0.3 });
  c.text('POWERING CONNECTIONS. ENERGIZING GENERATIONS.', marginX, ty, { size: 2.4, color: P.white, bold: true, letterSpacing: 0.3, width: width - 2 * marginX, align: 'right' });
}

/** Draws the whole sheet (one A4 page) onto the canvas. */
export function renderTdsPdf(sheet: TdsSheet, c: PdfCanvas): void {
  const { marginX, width } = TDS_PAGE;
  const inner = width - 2 * marginX;
  const compact = sheet.legend.length > 6;
  const s = compact ? COMPACT_SCALE : NORMAL_SCALE;

  let y = drawHeader(c, sheet);
  y = drawHero(c, sheet, y + 2, compact);
  const diagramHeight = compact ? 36 : 41;
  paintScene(c, buildCableHeroScene(sheet), marginX, y + (compact ? 1 : 2), inner, diagramHeight);
  y += (compact ? 1 : 2) + diagramHeight;

  const k = cardsFor(c, sheet, s);
  y += s.gap + drawCardRow(c, [k.general, k.construction, k.tests], compact ? [1.15, 1.25, 0.9] : [1.25, 1, 1], marginX, y + s.gap, inner, s);
  y += s.gap + drawCardRow(c, [k.marking, k.packing, k.sheathing], [1, 1.1, 0.9], marginX, y + s.gap, inner, s);
  drawCardRow(c, [k.electrical, k.specification], [1.12, 1], marginX, y + s.gap, inner, s);
  drawFooter(c, sheet);
}
