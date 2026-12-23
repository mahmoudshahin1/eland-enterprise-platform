import React from 'react';
import type { CableVersionDifference } from '../../domain/cableVersions/cableVersionDiff';

export function formatVersionDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 10);
}

const show = (v: string | number | null) => (v === null ? 'none' : String(v));

/** What differs between two cable versions: one row per field, then a note when the BOM version differs. */
export const CableVersionDifferences: React.FC<{ differences: CableVersionDifference[]; bomChanged: boolean; fieldCount?: number }> = ({ differences, bomChanged }) => {
  if (differences.length === 0 && !bomChanged) return <p className="text-xs text-slate-500" data-testid="cable-version-no-differences">No difference in the design or weight.</p>;
  return (
    <div data-testid="cable-version-differences">
      {differences.length > 0 && (
        <table className="w-full text-[11px] mt-1">
          <thead className="bg-slate-50"><tr><th className="p-1 text-left">Field</th><th className="p-1 text-left">Was</th><th className="p-1 text-left">Now</th></tr></thead>
          <tbody>
            {differences.map((d) => (
              <tr key={d.key} className="border-t border-slate-100" data-testid={`cable-version-diff-${d.key}`}>
                <td className="p-1 font-bold">{d.label}</td>
                <td className="p-1">{show(d.from)}</td>
                <td className="p-1">{show(d.to)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bomChanged && <p className="text-xs text-amber-700 mt-1" data-testid="cable-version-bom-changed">The BOM is a different version, so the cost will change.</p>}
    </div>
  );
};
