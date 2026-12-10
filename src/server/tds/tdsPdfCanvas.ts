import type PDFKit from 'pdfkit';
import type { GradientPaint, Paint } from '../../domain/tds/tdsDiagramGeometry';

/**
 * Drawing surface used by the TDS PDF renderer. All coordinates and sizes are millimetres with the origin at
 * the top-left of the page. The renderer only talks to this interface, so its layout can be tested with a
 * recording canvas, and the real file is produced by the pdfkit adapter below.
 */

export interface TextOptions {
  size: number;
  color: string;
  bold?: boolean;
  width?: number;
  align?: 'left' | 'center' | 'right';
  letterSpacing?: number;
  lineGap?: number;
}

export interface ShapeStyle {
  fill?: Paint;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  radius?: number;
}

export interface PdfCanvas {
  rect(x: number, y: number, width: number, height: number, style: ShapeStyle): void;
  circle(cx: number, cy: number, r: number, style: ShapeStyle): void;
  ellipse(cx: number, cy: number, rx: number, ry: number, style: ShapeStyle): void;
  ring(cx: number, cy: number, rInner: number, rOuter: number, fill: string): void;
  line(x1: number, y1: number, x2: number, y2: number, color: string, width: number, opacity?: number): void;
  /** Draws text with its top edge at `y`; returns the height used. */
  text(text: string, x: number, y: number, options: TextOptions): number;
  measureText(text: string, width: number, options: Omit<TextOptions, 'color'>): number;
  /** Width in mm of `text` on a single line. */
  textWidth(text: string, options: Omit<TextOptions, 'color'>): number;
  /** 24x24 outline icon scaled to `size` mm. */
  icon(paths: readonly string[], x: number, y: number, size: number, style: { fill?: string; stroke?: string; strokeWidth?: number }): void;
  /** Energya Cables logo, `height` mm tall; returns its width. */
  logo(x: number, y: number, height: number): number;
}

const PT = 72 / 25.4;
const pt = (mm: number) => mm * PT;

/** Standard PDF fonts use WinAnsi: replace the few glyphs the sheet uses that it cannot show. */
export function pdfSafeText(text: string): string {
  return text
    .replace(/Ω/g, 'ohm')
    .replace(/≈/g, '~')
    .replace(/[→⇒]/g, '->')
    .replace(/[^\u0000-ÿ–—‘’“”•…€]/g, '?');
}

const LOGO_BLUE = '#004A99';
const LOGO_RED = '#E23B2B';

type Box = { x: number; y: number; w: number; h: number };

function gradientFor(doc: PDFKit.PDFDocument, paint: GradientPaint, box: Box) {
  const grad =
    paint.kind === 'radial'
      ? doc.radialGradient(
          box.x + paint.cx * box.w,
          box.y + paint.cy * box.h,
          0,
          box.x + paint.cx * box.w,
          box.y + paint.cy * box.h,
          paint.r * box.w
        )
      : doc.linearGradient(box.x, box.y, box.x, box.y + box.h);
  for (const stop of paint.stops) grad.stop(stop.offset, stop.color, stop.opacity ?? 1);
  return grad;
}

export function createPdfKitCanvas(doc: PDFKit.PDFDocument): PdfCanvas {
  /** pdfkit consumes the path on fill / stroke, so the path is built again for each paint operation. */
  const paint = (buildPath: () => void, style: ShapeStyle, box: Box) => {
    if (style.fill !== undefined) {
      doc.save();
      buildPath();
      if (style.opacity !== undefined) doc.fillOpacity(style.opacity);
      doc.fill(typeof style.fill === 'string' ? style.fill : gradientFor(doc, style.fill, box));
      doc.restore();
    }
    if (style.stroke) {
      doc.save();
      buildPath();
      if (style.opacity !== undefined) doc.strokeOpacity(style.opacity);
      doc.lineWidth(pt(style.strokeWidth ?? 0.2)).stroke(style.stroke);
      doc.restore();
    }
  };

  const font = (bold?: boolean) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');

  return {
    rect(x, y, width, height, style) {
      const box = { x: pt(x), y: pt(y), w: pt(width), h: pt(height) };
      paint(() => (style.radius ? doc.roundedRect(box.x, box.y, box.w, box.h, pt(style.radius)) : doc.rect(box.x, box.y, box.w, box.h)), style, box);
    },
    circle(cx, cy, r, style) {
      const box = { x: pt(cx - r), y: pt(cy - r), w: pt(2 * r), h: pt(2 * r) };
      paint(() => doc.circle(pt(cx), pt(cy), pt(r)), style, box);
    },
    ellipse(cx, cy, rx, ry, style) {
      const box = { x: pt(cx - rx), y: pt(cy - ry), w: pt(2 * rx), h: pt(2 * ry) };
      paint(() => doc.ellipse(pt(cx), pt(cy), pt(rx), pt(ry)), style, box);
    },
    ring(cx, cy, rInner, rOuter, fill) {
      doc.save();
      doc.circle(pt(cx), pt(cy), pt(rOuter)).circle(pt(cx), pt(cy), pt(rInner)).fill(fill, 'even-odd');
      doc.restore();
    },
    line(x1, y1, x2, y2, color, width, opacity = 1) {
      doc.save();
      doc.strokeOpacity(opacity).lineWidth(pt(width)).moveTo(pt(x1), pt(y1)).lineTo(pt(x2), pt(y2)).stroke(color);
      doc.restore();
    },
    text(text, x, y, options) {
      font(options.bold).fontSize(pt(options.size)).fillColor(options.color);
      const settings = {
        width: options.width === undefined ? undefined : pt(options.width),
        align: options.align ?? 'left',
        lineGap: pt(options.lineGap ?? 0),
        characterSpacing: pt(options.letterSpacing ?? 0),
      };
      const safe = pdfSafeText(text);
      const height = doc.heightOfString(safe, settings);
      doc.text(safe, pt(x), pt(y), settings);
      return height / PT;
    },
    measureText(text, width, options) {
      font(options.bold).fontSize(pt(options.size));
      return (
        doc.heightOfString(pdfSafeText(text), {
          width: pt(width),
          lineGap: pt(options.lineGap ?? 0),
          characterSpacing: pt(options.letterSpacing ?? 0),
        }) / PT
      );
    },
    textWidth(text, options) {
      font(options.bold).fontSize(pt(options.size));
      return doc.widthOfString(pdfSafeText(text), { characterSpacing: pt(options.letterSpacing ?? 0) }) / PT;
    },
    icon(paths, x, y, size, style) {
      doc.save();
      doc.translate(pt(x), pt(y)).scale(pt(size) / 24);
      doc.lineCap('round').lineJoin('round').lineWidth(style.strokeWidth ?? 1.8);
      for (const d of paths) {
        doc.path(d);
        if (style.fill && style.stroke) doc.fillAndStroke(style.fill, style.stroke);
        else if (style.fill) doc.fill(style.fill);
        else if (style.stroke) doc.stroke(style.stroke);
      }
      doc.restore();
    },
    logo(x, y, height) {
      // Vector redraw of public/brand/energya-cables-logo.svg (viewBox 360x150) with standard PDF fonts.
      doc.save();
      doc.translate(pt(x), pt(y)).scale(pt(height) / 150);
      doc.save();
      doc.translate(8, 8);
      const mark = doc.linearGradient(0, 0, 100, 100);
      mark.stop(0, '#1E5BB8').stop(1, LOGO_BLUE);
      doc.path('M18 58 C10 28 28 6 58 8 C86 10 96 34 84 54 C72 74 34 78 18 58 Z').fill(mark);
      const swoosh: Array<[string, number, number]> = [
        ['M28 50 C34 28 56 20 74 30', 3.2, 0.9],
        ['M32 54 C40 34 58 28 72 40', 2.5, 0.75],
        ['M36 58 C44 40 58 36 68 48', 2, 0.6],
      ];
      for (const [d, w, o] of swoosh) {
        doc.save();
        doc.strokeOpacity(o).lineWidth(w).lineCap('round').path(d).stroke('#ffffff');
        doc.restore();
      }
      doc.restore();
      doc.font('Helvetica-Bold').fillColor(LOGO_BLUE).fontSize(48).text('energya', 108, 58 - 48 * 0.8, { lineBreak: false });
      doc.font('Helvetica-Bold').fillColor(LOGO_RED).fontSize(16).text('CABLES', 148, 86 - 16 * 0.8, { characterSpacing: 6, lineBreak: false });
      doc.rect(108, 102, 118, 28).fill(LOGO_BLUE);
      doc.rect(226, 102, 86, 28).fill(LOGO_RED);
      doc.font('Helvetica-Bold').fillColor('#ffffff');
      doc.fontSize(15).text('elsewedy', 108, 102 + 6, { width: 118, align: 'center', lineBreak: false });
      doc.fontSize(14).text('HELAL', 226, 102 + 7, { width: 86, align: 'center', characterSpacing: 1.5, lineBreak: false });
      doc.restore();
      return (height * 360) / 150;
    },
  };
}
