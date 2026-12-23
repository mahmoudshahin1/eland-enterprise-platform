/** One drum, and one cable's drum list, as the approver of a cable import reads them: in the file, now, state. R13-14.6. */
import React from 'react';
import type { ImportCableDrumLine, ImportCableDrumReview, ImportDrumReview, ImportDrumReviewField } from '../../../services/cableImportApiService';

const HEAD = 'bg-[#eef4fa] text-left uppercase tracking-wide text-[#003d7c]';
const LINE_STATE: Record<ImportCableDrumLine['state'], string> = { ADDED: 'Added', SAME: 'Same', CHANGED: 'Changed', REMOVED: 'Removed' };

function fieldState(f: ImportDrumReviewField, isNew: boolean): string {
  if (f.state === 'FILLED') return `Filled in by the system: ${f.filled}`;
  if (f.state === 'NOT_GIVEN') return !isNew && f.current ? 'Not given: the current value stays' : 'Not given';
  return f.state === 'NEW' ? 'New' : f.state === 'SAME' ? 'Same' : 'Changed';
}

const Blockers: React.FC<{ blockers: string[] }> = ({ blockers }) =>
  blockers.length ? (
    <ul className="m-0 list-none pl-0 text-[12px] font-semibold text-red-700" role="alert" data-testid="cable-import-drum-blockers">
      {blockers.map((b) => <li key={b}>{b}</li>)}
    </ul>
  ) : null;

export const CableImportDrumReview: React.FC<{ review: ImportDrumReview }> = ({ review }) => (
  <div className="space-y-2" data-testid="cable-import-drum-review" data-drum={review.drumCode}>
    <Blockers blockers={review.blockers} />
    {review.notes.map((n) => <p key={n} className="text-[12px] font-semibold text-[#003d7c]">{n}</p>)}
    {!review.live && <p className="text-[12px] text-slate-600">This row is decided: it is shown as it was when the file was uploaded.</p>}
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[12px]" aria-label={`All fields of drum ${review.drumCode}`}>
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
              <td className="p-1">{f.file || '—'}</td>
              <td className="p-1">{f.current || '—'}</td>
              <td className={`p-1 ${f.state === 'CHANGED' || f.state === 'FILLED' ? 'font-semibold' : ''}`}>{fieldState(f, review.isNew)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

const mark = (isDefault: boolean | null) => (isDefault === null ? '—' : isDefault ? 'Default' : 'In the list');

export const CableImportCableDrumReview: React.FC<{ review: ImportCableDrumReview }> = ({ review }) => (
  <div className="space-y-2" data-testid="cable-import-cable-drum-review" data-material={review.materialNumber}>
    <Blockers blockers={review.blockers} />
    {review.notes.map((n) => <p key={n} className="text-[12px] text-[#003d7c]">{n}</p>)}
    {!review.live && <p className="text-[12px] text-slate-600">This list is decided: it is shown against the list at the time of the upload.</p>}
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[12px]" aria-label={`Drum list of ${review.materialNumber}`}>
        <thead>
          <tr className={HEAD}>
            <th className="p-1">Drum code</th>
            <th className="p-1">Length per drum (m)</th>
            <th className="p-1">In the file</th>
            <th className="p-1">{review.live ? 'Now' : 'Before'}</th>
            <th className="p-1">State</th>
          </tr>
        </thead>
        <tbody>
          {review.lines.map((l) => (
            <tr key={`${l.drumCode}|${l.lengthM}|${l.state}`} className="border-t border-[#ccdcec] align-top" data-drum={l.drumCode} data-state={l.state}>
              <td className="p-1 font-semibold">{l.drumCode}</td>
              <td className="p-1">
                {l.lengthM}
                {l.warnings.map((w) => <div key={w} className="font-semibold text-red-700" data-testid="cable-import-drum-warning">Warning: {w}</div>)}
              </td>
              <td className="p-1">{mark(l.isDefault)}</td>
              <td className="p-1">{mark(l.currentDefault)}</td>
              <td className={`p-1 ${l.state === 'SAME' ? '' : 'font-semibold'}`}>{LINE_STATE[l.state]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);
