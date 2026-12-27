import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { CableVersionDifference } from '../../domain/cableVersions/cableVersionDiff';
import { WINDOW_PHONE_LIST } from '../ui/Modal';

export function formatVersionDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 10);
}

const show = (v: string | number | null) => (v === null ? 'none' : String(v));

/** What differs between two cable versions: one row per field, then a note when the BOM version differs. */
export const CableVersionDifferences: React.FC<{ differences: CableVersionDifference[]; bomChanged: boolean; fieldCount?: number; /** In a window: the table runs to its edges. */ fullBleed?: boolean }> = ({ differences, bomChanged, fullBleed }) => {
  if (differences.length === 0 && !bomChanged) return <p className="text-xs text-slate-500" data-testid="cable-version-no-differences">No difference in the design or weight.</p>;
  return (
    <div data-testid="cable-version-differences">
      {differences.length > 0 && (
        <table className={`eq-table text-[13px] ${WINDOW_PHONE_LIST} ${fullBleed ? '-mx-[22px] !w-[calc(100%+44px)]' : 'mt-1'}`}>
          <thead><tr><th>Field</th><th>Was</th><th>Now</th></tr></thead>
          <tbody>
            {differences.map((d) => (
              <tr key={d.key} data-testid={`cable-version-diff-${d.key}`}>
                <td data-label="Field">{d.label}</td>
                <td data-label="Was">{show(d.from)}</td>
                <td data-label="Now" className="font-semibold">{show(d.to)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bomChanged && (
        <p className="mt-3 flex items-center gap-3 rounded-panel bg-warning-50 px-5 py-4 text-[13px] text-ink" data-testid="cable-version-bom-changed">
          <AlertTriangle className="h-4 w-4 flex-none text-warning-700" aria-hidden /> The BOM is a different version, so the cost will change.
        </p>
      )}
    </div>
  );
};
