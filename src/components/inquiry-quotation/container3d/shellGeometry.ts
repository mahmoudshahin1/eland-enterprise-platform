import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

/**
 * ISO-style trapezoidal corrugation profile (metres).
 * Typical dry-van side wall: ~278 mm pitch, ~36 mm depth.
 */
export const CORRUGATION = { pitch: 0.278, depth: 0.036, sheet: 0.003 } as const;

/** Points of one corrugated profile along x (0..span), offset in y (0..depth). */
export function corrugationProfile(span: number, pitch = CORRUGATION.pitch, depth = CORRUGATION.depth): Array<[number, number]> {
  const flat = pitch * 0.26;
  const slope = pitch * 0.24;
  const points: Array<[number, number]> = [[0, 0]];
  let x = 0;
  let out = false;
  const clampPush = (px: number, py: number) => points.push([Math.min(px, span), py]);
  while (x < span) {
    x += flat;
    clampPush(x, out ? depth : 0);
    if (x >= span) break;
    x += slope;
    out = !out;
    clampPush(x, out ? depth : 0);
  }
  return points;
}

/**
 * Corrugated wall panel. Extrusion runs along +Y (height); the wall runs along +X;
 * corrugation depth points toward -Z. Origin at the wall's bottom-left corner.
 */
export function buildCorrugatedPanel(span: number, height: number): THREE.BufferGeometry {
  const profile = corrugationProfile(span);
  const shape = new THREE.Shape();
  shape.moveTo(profile[0][0], profile[0][1]);
  for (const [px, py] of profile.slice(1)) shape.lineTo(px, py);
  for (const [px, py] of [...profile].reverse()) shape.lineTo(px, py - CORRUGATION.sheet);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1, curveSegments: 1 });
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

export function useDisposable<T extends { dispose: () => void }>(factory: () => T, deps: unknown[]): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(factory, deps);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

function canvasTexture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) paint(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Hardwood container floor boards with joints and subtle grain. */
export function createFloorTexture(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx) => {
    const boards = 8;
    const h = 512 / boards;
    for (let b = 0; b < boards; b += 1) {
      const tone = 96 + ((b * 37) % 28);
      ctx.fillStyle = `rgb(${tone + 34}, ${tone - 6}, ${tone - 42})`;
      ctx.fillRect(0, b * h, 512, h);
      for (let g = 0; g < 14; g += 1) {
        ctx.strokeStyle = `rgba(60, 32, 12, ${0.08 + ((g * 13) % 10) / 100})`;
        ctx.beginPath();
        const y = b * h + ((g * 9) % h);
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(170, y + 2, 340, y - 2, 512, y + 1);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(25, 12, 4, 0.7)';
      ctx.fillRect(0, b * h + h - 2, 512, 2);
      const joint = (b * 173) % 512;
      ctx.fillRect(joint, b * h, 2, h);
    }
  });
}

/** Wound cable turns around the drum barrel (bands along the drum axis). */
export function createCableTurnsTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 64, (ctx) => {
    ctx.fillStyle = '#16181c';
    ctx.fillRect(0, 0, 64, 64);
    const grad = ctx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.42, 'rgba(148,163,184,0.38)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  });
}

/** Painted plywood flange: plank seams + light wear. */
export function createFlangeTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = '#c2621a';
    ctx.fillRect(0, 0, 256, 256);
    for (let p = 0; p < 6; p += 1) {
      ctx.fillStyle = p % 2 === 0 ? 'rgba(255,190,120,0.10)' : 'rgba(60,20,0,0.10)';
      ctx.fillRect(p * 43, 0, 43, 256);
      ctx.fillStyle = 'rgba(40,14,2,0.45)';
      ctx.fillRect(p * 43, 0, 1.5, 256);
    }
    for (let s = 0; s < 220; s += 1) {
      ctx.fillStyle = `rgba(30,10,0,${0.04 + (s % 7) / 100})`;
      ctx.fillRect((s * 97) % 256, (s * 53) % 256, 2, 1);
    }
  });
}

/** Diagonal hatch for the free-buffer floor zone. */
export function createHatchTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 64, (ctx) => {
    ctx.clearRect(0, 0, 64, 64);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = 'rgba(167, 243, 208, 0.85)';
    ctx.lineWidth = 6;
    for (let i = -64; i < 128; i += 22) {
      ctx.beginPath();
      ctx.moveTo(i, 64);
      ctx.lineTo(i + 64, 0);
      ctx.stroke();
    }
  });
}
