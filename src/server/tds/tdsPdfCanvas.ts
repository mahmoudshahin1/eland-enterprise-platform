import fs from 'node:fs';
import path from 'node:path';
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
  /** Opacity of the fill, and of the stroke unless `strokeOpacity` is given. */
  opacity?: number;
  strokeOpacity?: number;
  radius?: number;
}

export interface PdfCanvas {
  rect(x: number, y: number, width: number, height: number, style: ShapeStyle): void;
  circle(cx: number, cy: number, r: number, style: ShapeStyle): void;
  ellipse(cx: number, cy: number, rx: number, ry: number, style: ShapeStyle): void;
  ring(cx: number, cy: number, rInner: number, rOuter: number, fill: string): void;
  line(x1: number, y1: number, x2: number, y2: number, color: string, width: number, opacity?: number): void;
  /** Polyline (closed and filled when `closed`) with round caps and joins. */
  path(points: Array<[number, number]>, closed: boolean, style: ShapeStyle): void;
  /** Draws text with its top edge at `y`; returns the height used. */
  text(text: string, x: number, y: number, options: TextOptions): number;
  measureText(text: string, width: number, options: Omit<TextOptions, 'color'>): number;
  /** Width in mm of `text` on a single line. */
  textWidth(text: string, options: Omit<TextOptions, 'color'>): number;
  /** 24x24 outline icon scaled to `size` mm. */
  icon(paths: readonly string[], x: number, y: number, size: number, style: { fill?: string; stroke?: string; strokeWidth?: number }): void;
  /**
   * Absolute SVG path (M, L, C, Z) given in its own units, drawn at (`x`, `y`) mm and scaled by `scale` mm per unit.
   * `strokeWidth` is in the path's units.
   */
  vectorPath(d: string, x: number, y: number, scale: number, style: { fill?: string; stroke?: string; strokeWidth?: number }): void;
  /** Energya Cables logo (white, for the navy header band), `height` mm tall; returns its width. */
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

/**
 * Energya Cables logo in white on a transparent background, for the navy header band. Made from the brand logo
 * the company supplied (white wordmark and swoosh, orange CABLES); 712 x 272 px.
 */
const LOGO_FILES = [
  path.join(process.cwd(), 'public', 'brand', 'energya-cables-logo-white.png'),
  path.join(process.cwd(), 'dist', 'brand', 'energya-cables-logo-white.png'),
];
const LOGO_ASPECT = 712 / 272;
let logoCache: Buffer | null | undefined;
function logoImage(): Buffer | null {
  if (logoCache === undefined) {
    const file = LOGO_FILES.find((candidate) => fs.existsSync(candidate));
    try {
      logoCache = file ? fs.readFileSync(file) : null;
    } catch {
      logoCache = null;
    }
  }
  return logoCache;
}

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
      const strokeOpacity = style.strokeOpacity ?? style.opacity;
      if (strokeOpacity !== undefined) doc.strokeOpacity(strokeOpacity);
      doc.lineWidth(pt(style.strokeWidth ?? 0.2)).lineCap('round').lineJoin('round').stroke(style.stroke);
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
    path(points, closed, style) {
      if (points.length < 2) return;
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      const box = { x: pt(Math.min(...xs)), y: pt(Math.min(...ys)), w: pt(Math.max(...xs) - Math.min(...xs)), h: pt(Math.max(...ys) - Math.min(...ys)) };
      const build = () => {
        doc.moveTo(pt(points[0][0]), pt(points[0][1]));
        for (let i = 1; i < points.length; i++) doc.lineTo(pt(points[i][0]), pt(points[i][1]));
        if (closed) doc.closePath();
      };
      paint(build, closed ? style : { ...style, fill: undefined }, box);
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
    vectorPath(d, x, y, scale, style) {
      doc.save();
      doc.translate(pt(x), pt(y)).scale(pt(scale));
      doc.lineCap('round').lineJoin('round').lineWidth(style.strokeWidth ?? 1);
      doc.path(d);
      if (style.fill && style.stroke) doc.fillAndStroke(style.fill, style.stroke);
      else if (style.fill) doc.fill(style.fill);
      else if (style.stroke) doc.stroke(style.stroke);
      doc.restore();
    },
    logo(x, y, height) {
      const width = height * LOGO_ASPECT;
      const image = logoImage();
      if (image) {
        doc.image(image, pt(x), pt(y), { width: pt(width), height: pt(height) });
        return width;
      }
      // Fallback when the image file is missing: the wordmark in white and orange on the navy band.
      doc.font('Helvetica-Bold').fillColor('#ffffff').fontSize(pt(height * 0.46)).text('energya', pt(x), pt(y + height * 0.18), { lineBreak: false });
      doc.font('Helvetica-Bold').fillColor('#f0703a').fontSize(pt(height * 0.17)).text('CABLES', pt(x + height * 0.3), pt(y + height * 0.7), { characterSpacing: pt(height * 0.03), lineBreak: false });
      return width;
    },
  };
}
