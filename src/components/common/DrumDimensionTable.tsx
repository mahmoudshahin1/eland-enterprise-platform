import React from 'react';

export interface DrumDimensionValues {
  flange: number;
  barrel: number;
  innerWidth: number;
  outerWidth: number;
}

const COLUMNS: Array<{ key: keyof DrumDimensionValues; label: string }> = [
  { key: 'flange', label: 'Flange Ø (mm)' },
  { key: 'barrel', label: 'Barrel Ø (mm)' },
  { key: 'innerWidth', label: 'Inner W (mm)' },
  { key: 'outerWidth', label: 'Outer W (mm)' },
];

export function drumMaterialLabel(drum: { drumType?: string | null; description?: string | null } | null | undefined): string {
  const type = String(drum?.drumType || '').trim();
  if (type) return type;
  const description = String(drum?.description || '').trim();
  if (description) return description;
  return '—';
}

export function DrumDimensionTable({ drum }: { drum: DrumDimensionValues }) {
  return (
    <div
      role="group"
      aria-label="Drum dimensions in millimetres"
      className="grid w-full grid-cols-4 max-sm:grid-cols-2 gap-px overflow-hidden rounded-panel border border-slate-200 bg-slate-200"
    >
      {COLUMNS.map((column) => (
        <div key={column.key} className="min-w-0 bg-slate-50 px-2 py-1.5">
          <div className="whitespace-nowrap text-[12px] font-semibold leading-tight text-slate-500">{column.label}</div>
          <div className="mt-0.5 font-bold tabular-nums text-slate-900">
            {Number.isFinite(drum[column.key]) ? drum[column.key].toLocaleString() : '—'}
          </div>
        </div>
      ))}
    </div>
  );
}
