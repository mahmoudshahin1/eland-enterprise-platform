import React from 'react';
import { CheckCircle2, Package, Sparkles } from 'lucide-react';
import { CONTAINER_SPECS, type ContainerType } from '../customer/vipCableCatalogData';
import type { ContainerDrum, ContainerStudyTotals, ContainerTypePlan } from './TechQuoteContainerModel';
import { formatKg, formatMetres } from './TechQuoteHelpers';

/** The four container sizes, the containers each needs for these drums, and which one fits best. */
export const TechQuoteContainerCards: React.FC<{
  plans: ContainerTypePlan[];
  selected: ContainerType;
  best: ContainerType | null;
  onSelect: (type: ContainerType) => void;
}> = ({ plans, selected, best, onSelect }) => (
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label="Container size">
    {plans.map((p) => {
      const spec = CONTAINER_SPECS[p.type];
      const isSelected = p.type === selected;
      return (
        <button
          type="button"
          key={p.type}
          role="radio"
          aria-checked={isSelected}
          onClick={() => onSelect(p.type)}
          className={`relative space-y-2 border-2 p-3 text-start ${isSelected ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-[#ccdcec] bg-white hover:border-[#0050a2]'}`}
          data-testid={`techquote-container-type-${p.type}`}
        >
          {best === p.type && (
            <span className="absolute -top-2.5 right-3 flex items-center gap-1 bg-green-700 px-2 py-0.5 text-[10px] font-bold text-white">
              <Sparkles className="h-2.5 w-2.5" /> Best fit
            </span>
          )}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className={`h-4 w-4 ${isSelected ? 'text-[#0050a2]' : 'text-slate-500'}`} />
              <div>
                <p className="text-[12px] font-bold text-[#002f60]">{spec.name}</p>
                <p className="font-mono text-[10px] text-slate-500">{spec.dims}</p>
              </div>
            </div>
            {isSelected && <CheckCircle2 className="h-4 w-4 text-[#0050a2]" />}
          </div>
          <dl className="grid grid-cols-2 gap-1 border-t border-[#e3ebf4] pt-1 text-[11px]">
            <dt className="text-slate-500">Max payload</dt>
            <dd className="text-right font-semibold tabular-nums">{(spec.maxPayloadKg / 1000).toFixed(1)} t</dd>
            <dt className="text-slate-500">Volume</dt>
            <dd className="text-right font-semibold tabular-nums">{spec.volumeM3} m³</dd>
            <dt className="text-slate-500">Weight load</dt>
            <dd className="text-right font-semibold tabular-nums">{p.weightLoadPercent}%</dd>
            <dt className="text-slate-500">Length load</dt>
            <dd className="text-right font-semibold tabular-nums">{p.lengthLoadPercent}%</dd>
          </dl>
          <div className="flex items-center justify-between bg-slate-50 px-2 py-1 text-[12px]">
            <span>Containers needed</span>
            <span className="font-bold tabular-nums" data-testid={`techquote-container-count-${p.type}`}>
              {p.containers} × {p.type}
            </span>
          </div>
        </button>
      );
    })}
  </div>
);

/** What goes in the containers: drums, cable length, weights and the space the drums take. */
export const TechQuoteContainerTotals: React.FC<{ totals: ContainerStudyTotals; plan: ContainerTypePlan }> = ({ totals, plan }) => {
  const items: Array<[string, string]> = [
    ['Containers', `${plan.containers} × ${plan.type}`],
    ['Drums', String(totals.drums)],
    ['Cable length', formatMetres(totals.cableLengthM)],
    ['Net weight (cable)', formatKg(totals.netWeightKg)],
    ['Gross weight (cable + drums)', formatKg(totals.grossWeightKg)],
    ['Drum volume', `${totals.drumVolumeM3.toLocaleString('en-US')} m³`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="techquote-container-totals">
      {items.map(([label, value]) => (
        <div key={label} className="border border-[#ccdcec] bg-white px-3 py-2">
          <dt className="text-[10px] font-semibold uppercase text-slate-500">{label}</dt>
          <dd className="text-[14px] font-bold tabular-nums text-[#002f60]">{value}</dd>
        </div>
      ))}
    </dl>
  );
};

/** The drums planned into the containers, by cable. */
export const TechQuoteContainerDrums: React.FC<{ drums: ContainerDrum[] }> = ({ drums }) => (
  <table className="eq-table w-full text-[12px]" data-testid="techquote-container-drums">
    <thead>
      <tr>
        <th className="text-left">Line</th>
        <th className="text-left">Drum</th>
        <th className="text-right">Drums</th>
        <th className="text-right">Cutting length</th>
        <th className="text-right">Flange × width</th>
        <th className="text-right">Gross per drum</th>
      </tr>
    </thead>
    <tbody>
      {drums.map((d, i) => (
        <tr key={`${d.lineNumber}-${d.drumCode}-${i}`}>
          <td>{d.lineNumber}</td>
          <td className="font-semibold text-[#002f60]">{d.drumCode}</td>
          <td className="text-right tabular-nums">{d.quantity}</td>
          <td className="text-right tabular-nums">{formatMetres(d.cuttingLengthM ?? null)}</td>
          <td className="text-right tabular-nums" title={d.sizeEstimated ? 'Standard size: this drum has no size or empty weight in the Drum Master' : undefined}>
            {Math.round(d.flangeMm)} × {Math.round(d.widthMm)} mm{d.sizeEstimated ? ' *' : ''}
          </td>
          <td className="text-right tabular-nums">{formatKg(d.grossWeightKg)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);
