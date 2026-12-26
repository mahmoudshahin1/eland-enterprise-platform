import React, { Suspense, useMemo, useState } from 'react';
import { buildCable3DModel, type Cable3DInput, type Cable3DModel } from '../../domain/cable3d/cableLayerModel';

/**
 * rc8: drop-in 3D view of a cable from its construction values (configurator selections, a catalog row or a TDS
 * payload mapped to `Cable3DInput`). The WebGL scene is loaded on demand; without WebGL a cross-section drawing of the
 * same model is shown instead.
 */
const Canvas3D = React.lazy(() => import('./CableModel3DCanvas'));

function webglAvailable(): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (/jsdom/i.test(navigator.userAgent)) return false;
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function CrossSectionSvg({ model, size = 180 }: { model: Cable3DModel; size?: number }) {
  const s = (size / 2 - 4) / model.outerR;
  const layers = [...model.layers].reverse();
  return (
    <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} role="img" aria-label="Cable cross-section">
      {layers.map((l) => (
        <circle key={l.key} r={l.rOuter * s} fill={l.metal === 'copper' ? '#c4773a' : l.metal ? '#a9b1b8' : l.colour} stroke="#00000033" strokeWidth={0.5} />
      ))}
      {model.cores.map((c, i) => (
        <g key={i} transform={`translate(${c.y * s} ${c.z * s})`}>
          {c.screenR > c.outerSemiR && <circle r={c.screenR * s} fill="#c4773a" />}
          {c.outerSemiR > c.insulationR && <circle r={c.outerSemiR * s} fill="#141618" />}
          <circle r={c.insulationR * s} fill={c.colour} stroke="#00000040" strokeWidth={0.5} />
          {c.innerSemiR > c.conductorR && <circle r={c.innerSemiR * s} fill="#141618" />}
          <circle r={c.conductorR * s} fill={model.conductorMetal === 'Al' ? '#c9ced3' : '#d4834a'} />
          {c.strands.length > 1 &&
            c.strands.map(([y, z], k) => <circle key={k} cx={y * s} cy={z * s} r={c.strandR * s} fill="none" stroke="#00000030" strokeWidth={0.4} />)}
        </g>
      ))}
    </svg>
  );
}

export interface CableModel3DProps {
  selections?: Cable3DInput | Record<string, unknown> | null;
  model?: Cable3DModel | null;
  height?: number;
  /** Small preview: no legend, no dimension strip. */
  compact?: boolean;
  autoRotate?: boolean;
  /** Real values from the Cable Master (replace the estimate in the dimension strip). */
  actual?: { outerDiameterMm?: number | null; weightKgKm?: number | null } | null;
}

export function CableModel3D({ selections, model: given, height = 320, compact = false, autoRotate, actual }: CableModel3DProps) {
  const model = useMemo(() => given ?? buildCable3DModel((selections || {}) as Cable3DInput), [given, selections]);
  const [gl] = useState(webglAvailable);
  const [showLegend, setShowLegend] = useState(!compact);

  if (!model) {
    return (
      <div
        className="flex items-center justify-center rounded-field bg-[radial-gradient(circle_at_center,#1e293b_0%,#0b1220_75%)] px-4 text-center text-[13px] text-slate-200"
        style={{ height }}
        data-testid="cable-3d-empty"
      >
        Choose the conductor material, size and cores to see the cable in 3D.
      </div>
    );
  }
  const od = actual?.outerDiameterMm && actual.outerDiameterMm > 0 ? actual.outerDiameterMm : model.geometry.outerDiameterMm;
  const wt = actual?.weightKgKm && actual.weightKgKm > 0 ? actual.weightKgKm : model.geometry.weightKgKm;
  const odEst = !(actual?.outerDiameterMm && actual.outerDiameterMm > 0);
  const wtEst = !(actual?.weightKgKm && actual.weightKgKm > 0);

  return (
    <div className="relative overflow-hidden rounded-field bg-[radial-gradient(circle_at_40%_35%,#26354d_0%,#0b1220_78%)]" data-testid="cable-3d">
      {gl ? (
        <Suspense
          fallback={
            <div className="flex items-center justify-center text-[13px] text-slate-200" style={{ height }}>
              Loading 3D model…
            </div>
          }
        >
          <Canvas3D model={model} height={height} autoRotate={autoRotate ?? compact} />
        </Suspense>
      ) : (
        <div className="flex items-center justify-center" style={{ height }}>
          <CrossSectionSvg model={model} size={Math.min(height - 16, 260)} />
        </div>
      )}
      <div className="pointer-events-none absolute left-2 top-2 flex flex-wrap gap-1 text-[12px] font-semibold text-slate-200">
        <span className="rounded-field border border-white/15 bg-brand-900/80 px-2 py-0.5" data-testid="cable-3d-od">
          Ø {od.toLocaleString('en-US', { maximumFractionDigits: 1 })} mm{odEst ? ' est.' : ''}
        </span>
        {!compact && (
          <span className="rounded-field border border-white/15 bg-brand-900/80 px-2 py-0.5">
            {Math.round(wt).toLocaleString('en-US')} kg/km{wtEst ? ' est.' : ''}
          </span>
        )}
        {!compact && gl && <span className="rounded-field border border-white/15 bg-brand-900/80 px-2 py-0.5">Drag to turn · scroll to zoom</span>}
      </div>
      {!compact && (
        <div className="absolute bottom-2 right-2 max-w-[60%]">
          <button
            type="button"
            className="pointer-events-auto mb-1 ml-auto block min-h-8 rounded-btn border border-white/15 bg-brand-900/80 px-3 text-[12px] font-semibold text-white hover:bg-brand-700"
            onClick={() => setShowLegend((v) => !v)}
          >
            {showLegend ? 'Hide layers' : 'Show layers'}
          </button>
          {showLegend && (
            <ol className="rounded-field border border-white/15 bg-brand-900/80 px-3 py-2 text-[12px] leading-snug text-slate-100" data-testid="cable-3d-legend">
              {model.legend.map((l, i) => (
                <li key={l.key}>
                  <span className="mr-1 inline-block w-4 text-right font-bold text-brand-200">{i + 1}</span>
                  {l.label}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
