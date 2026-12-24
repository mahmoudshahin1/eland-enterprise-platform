/**
 * SVG painter for the Technical Data Sheet diagrams. The drawing itself (shapes and colours) comes from
 * domain/tds/tdsDiagramGeometry, which the server PDF uses as well, so preview and PDF show the same picture.
 * Only numbers, palette colours and the fixed marking brand are written into the markup (text is escaped).
 */

import {
  buildCableHeroScene,
  buildCrossSectionScene,
  type DiagramScene,
  type DiagramShape,
  type GradientPaint,
  type Paint,
} from '../../domain/tds/tdsDiagramGeometry';
import type { PhysicalModel, TdsPayload } from '../../domain/tds/tdsEngineering';
import type { TdsSheet } from '../../domain/tds/tdsSheetModel';

const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const FONT = 'Inter, Arial, sans-serif';

function paintAttr(paint: Paint, uid: string, gradients: Map<string, GradientPaint>): string {
  if (typeof paint === 'string') return paint;
  gradients.set(paint.id, paint);
  return `url(#${uid}${paint.id})`;
}

function gradientDef(g: GradientPaint, uid: string): string {
  const stops = g.stops
    .map((s) => `<stop offset="${f(s.offset)}" stop-color="${s.color}"${s.opacity === undefined ? '' : ` stop-opacity="${f(s.opacity)}"`}/>`)
    .join('');
  return g.kind === 'radial'
    ? `<radialGradient id="${uid}${g.id}" cx="${f(g.cx * 100)}%" cy="${f(g.cy * 100)}%" r="${f(g.r * 100)}%">${stops}</radialGradient>`
    : `<linearGradient id="${uid}${g.id}" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient>`;
}

const opacityAttr = (opacity: number | undefined) => (opacity === undefined ? '' : ` opacity="${f(opacity)}"`);

function shapeMarkup(shape: DiagramShape, uid: string, gradients: Map<string, GradientPaint>): string {
  switch (shape.kind) {
    case 'circle': {
      const stroke = shape.stroke
        ? ` stroke="${shape.stroke}" stroke-width="${f(shape.strokeWidth ?? 1)}"${shape.strokeOpacity === undefined ? '' : ` stroke-opacity="${f(shape.strokeOpacity)}"`}`
        : '';
      return `<circle cx="${f(shape.cx)}" cy="${f(shape.cy)}" r="${f(shape.r)}" fill="${paintAttr(shape.fill, uid, gradients)}"${stroke}${opacityAttr(shape.opacity)}/>`;
    }
    case 'ring': {
      const { cx, cy, rInner: r0, rOuter: r1 } = shape;
      return `<path fill="${shape.fill}" fill-rule="evenodd" d="M${f(cx - r1)},${f(cy)}a${f(r1)},${f(r1)} 0 1,0 ${f(2 * r1)},0a${f(r1)},${f(r1)} 0 1,0 ${f(-2 * r1)},0ZM${f(cx - r0)},${f(cy)}a${f(r0)},${f(r0)} 0 1,1 ${f(2 * r0)},0a${f(r0)},${f(r0)} 0 1,1 ${f(-2 * r0)},0Z"/>`;
    }
    case 'ellipse': {
      const stroke = shape.stroke
        ? ` stroke="${shape.stroke}" stroke-width="${f(shape.strokeWidth ?? 1)}"${shape.strokeOpacity === undefined ? '' : ` stroke-opacity="${f(shape.strokeOpacity)}"`}`
        : '';
      return `<ellipse cx="${f(shape.cx)}" cy="${f(shape.cy)}" rx="${f(shape.rx)}" ry="${f(shape.ry)}" fill="${paintAttr(shape.fill, uid, gradients)}"${stroke}${opacityAttr(shape.opacity)}/>`;
    }
    case 'rect':
      return `<rect x="${f(shape.x)}" y="${f(shape.y)}" width="${f(shape.width)}" height="${f(shape.height)}" rx="${f(shape.rx)}" fill="${paintAttr(shape.fill, uid, gradients)}"/>`;
    case 'line':
      return `<line x1="${f(shape.x1)}" y1="${f(shape.y1)}" x2="${f(shape.x2)}" y2="${f(shape.y2)}" stroke="${shape.stroke}" stroke-width="${f(shape.strokeWidth)}"${shape.strokeOpacity === undefined ? '' : ` stroke-opacity="${f(shape.strokeOpacity)}"`}/>`;
    case 'path': {
      const d = shape.points.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)},${f(y)}`).join('') + (shape.closed ? 'Z' : '');
      const fill = shape.fill === undefined ? 'none' : paintAttr(shape.fill, uid, gradients);
      const stroke = shape.stroke
        ? ` stroke="${shape.stroke}" stroke-width="${f(shape.strokeWidth ?? 1)}" stroke-linecap="round" stroke-linejoin="round"${shape.strokeOpacity === undefined ? '' : ` stroke-opacity="${f(shape.strokeOpacity)}"`}`
        : '';
      return `<path d="${d}" fill="${fill}"${stroke}/>`;
    }
    case 'text':
      return `<text x="${f(shape.x)}" y="${f(shape.y)}"${shape.anchor === 'middle' ? ' text-anchor="middle"' : ''} fill="${shape.fill}" font-size="${f(shape.size)}" font-weight="${shape.weight}" font-family="${FONT}"${shape.letterSpacing ? ` letter-spacing="${f(shape.letterSpacing)}"` : ''}>${esc(shape.text)}</text>`;
  }
}

function sceneMarkup(scene: DiagramScene, uid: string, label: string): string {
  const gradients = new Map<string, GradientPaint>();
  const body = scene.shapes.map((shape) => shapeMarkup(shape, uid, gradients)).join('');
  const defs = gradients.size ? `<defs>${[...gradients.values()].map((g) => gradientDef(g, uid)).join('')}</defs>` : '';
  const { x, y, width, height } = scene.viewBox;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(width)} ${f(height)}" width="100%" height="100%" role="img" aria-label="${label}">${defs}${body}</svg>`;
}

/** Stand-alone face-on cross-section SVG. `uid` keeps gradient ids unique when several drawings share a page. */
export function crossSectionSvgMarkup(q: TdsPayload, pm: PhysicalModel, uid = 'cs'): string {
  return sceneMarkup(buildCrossSectionScene(q, pm), uid, 'Cable cross-section');
}

/** Longitudinal cut-away with the face-on cross-section and numbered call-outs. */
export function cableHeroSvgMarkup(sheet: TdsSheet): string {
  return sceneMarkup(buildCableHeroScene(sheet), 'hero', 'Cable cut-away and cross-section');
}
