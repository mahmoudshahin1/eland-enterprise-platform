/** One row of a cable import as the approver reads it: every template column, and every BOM line. R13-14.1. */
import React from 'react';
import type { ImportReviewBomLine, ImportReviewField, ImportRowReview } from '../../../services/cableImportApiService';

const FIELD_STATE: Record<ImportReviewField['state'], string> = { NEW: 'New', SAME: 'Same', CHANGED: 'Changed', NOT_GIVEN: 'Not given' };
const BOM_STATE: Record<ImportReviewBomLine['state'], string> = { ADDED: 'Added', REMOVED: 'Removed', CHANGED: 'Changed', SAME: 'Same' };
const NUMBER_FIELDS = new Set<ImportReviewField['label']>(['Outer Diameter mm', 'Weight kg/km']);

const HEAD = 'bg-[#eef4fa] text-left uppercase tracking-wide text-[#003d7c]';

function fieldState(f: ImportReviewField, existing: boolean): string {
  if (f.keptByRule) return 'Stays as now (an import does not change it)';
  if (f.state === 'NOT_GIVEN' && existing) return f.current ? 'Not given: the current value stays' : 'Not given';
  return FIELD_STATE[f.state];
}

export const CableImportRowReview: React.FC<{ review: ImportRowReview; material: string; existing: boolean }> = ({ review, material, existing }) => (
  <div className="space-y-2" data-testid="cable-import-review" data-material={material}>
    {review.blockers?.length ? (
      <ul className="m-0 list-none pl-0 text-[12px] font-semibold text-red-700" role="alert" data-testid="cable-import-blockers">
        {review.blockers.map((b) => <li key={b}>{b}</li>)}
      </ul>
    ) : null}
    {review.tds && (
      <p className="text-[12px]" data-testid="cable-import-review-tds">
        {review.tds.length ? <>TDS to approve: <span className="font-semibold">{review.tds.map((t) => `${t.fileName} (matched by ${t.matchedBy === 'PERSON' ? 'a person' : 'file name'})`).join(', ')}</span></> : 'No TDS'}
      </p>
    )}
    {!review.live && <p className="text-[12px] text-slate-600">This row is decided: it is shown as it was when the file was uploaded.</p>}
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[12px]" data-testid="cable-import-fields" aria-label={`All fields of ${material}`}>
        <thead>
          <tr className={HEAD}>
            <th className="p-1">Field</th>
            <th className="p-1">In the file</th>
            <th className="p-1">{review.live ? 'Now' : 'Before'}</th>
            <th className="p-1">State</th>
          </tr>
        </thead>
        <tbody>
          {review.fields.map((f) => (
            <tr key={f.label} className="border-t border-[#ccdcec] align-top" data-field={f.label} data-state={f.state}>
              <td className="p-1 font-semibold">{f.label}</td>
              <td className="p-1">{f.file || (NUMBER_FIELDS.has(f.label) && !existing ? 'Not given' : '—')}</td>
              <td className="p-1">{f.current || '—'}</td>
              <td className={`p-1 ${f.state === 'CHANGED' ? 'font-semibold' : ''}`}>{fieldState(f, existing)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {review.bomKept ? (
      <p className="text-[12px] text-slate-600" data-testid="cable-import-bom-kept">The file gives no BOM; the current BOM stays.</p>
    ) : review.bom.length === 0 ? (
      <p className="text-[12px] text-slate-600">The file gives no BOM for this cable.</p>
    ) : (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]" data-testid="cable-import-bom" aria-label={`BOM of ${material}`}>
          <thead>
            <tr className={HEAD}>
              <th className="p-1">Raw material</th>
              <th className="p-1">Description</th>
              <th className="p-1">Stage</th>
              <th className="p-1">Consumption</th>
              <th className="p-1">UoM</th>
              <th className="p-1">{review.live ? 'Now' : 'Before'}</th>
              <th className="p-1">State</th>
            </tr>
          </thead>
          <tbody>
            {review.bom.map((l, i) => (
              <tr key={`${l.rawMaterialCode}|${l.processStage}|${i}`} className="border-t border-[#ccdcec] align-top" data-raw={l.rawMaterialCode} data-state={l.state}>
                <td className="p-1 font-semibold">{l.rawMaterialCode}</td>
                <td className="p-1">{l.description ?? '—'}</td>
                <td className="p-1">{l.processStage.toLowerCase()}</td>
                <td className="p-1">{l.consumption ?? '—'}</td>
                <td className="p-1">{l.uom ?? '—'}</td>
                <td className="p-1">{l.currentConsumption === null ? '—' : `${l.currentConsumption} ${l.currentUom ?? ''}`}</td>
                <td className={`p-1 ${l.state === 'SAME' ? '' : 'font-semibold'}`}>{BOM_STATE[l.state]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </div>
);
