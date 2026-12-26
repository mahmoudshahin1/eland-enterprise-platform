/**
 * Under a reviewed cable that is on the quotation already: the line it updates or a line of its own, what the update changes on the line, and
 * what has to be done again after it. Nothing is saved here; the engineer saves the whole review.
 */
import React from 'react';
import { NEW_LINE, changesOnLine, lineOf, withTarget, type CableDraft } from './cableUploadModel';

export const CableOnLineChoice: React.FC<{ d: CableDraft; onChange: (next: CableDraft) => void }> = ({ d, onChange }) => {
  const { cable } = d;
  const no = cable.materialNumber;
  const lines = cable.onLines ?? [];
  const line = lineOf(d);
  const update = changesOnLine(d);
  const option = (value: string, label: string) => (
    <label key={value} className="inline-flex items-center gap-2">
      <input type="radio" name={`line-${no}`} checked={d.target === value} onChange={() => onChange(withTarget(d, value))} aria-label={`${label} for ${no}`} /> {label}
    </label>
  );
  return (
    <div className="space-y-2 border-l-4 border-[#99b9da] pl-3" data-testid={`cable-on-line-${no}`}>
      <div className="flex flex-wrap items-center gap-4">
        <span className="font-semibold text-[#002f60]">Already on line {lines.map((l) => l.lineNumber).join(' and line ')}</span>
        <span className="flex flex-wrap gap-4 font-semibold" role="radiogroup" aria-label={`Where ${no} goes`}>
          {lines.map((l) => option(l.lineId, `Update line ${l.lineNumber}${lines.length > 1 ? ` (${l.lengthMeters} m)` : ''}`))}
          {/* A cable built on its line stays there until it is in the master. */}
          {cable.ownOfLine !== 'BUILT' && option(NEW_LINE, 'Add as a new line')}
        </span>
      </div>
      {line && update && (
        <>
          {update.changes.length === 0 ? (
            <p className="text-slate-600" data-testid={`cable-on-line-same-${no}`}>Nothing differs from line {line.lineNumber}.</p>
          ) : (
            <table className="eq-table max-w-2xl bg-white text-[12px]" data-testid={`cable-on-line-changes-${no}`}>
              <thead><tr><th>What changes</th><th>On line {line.lineNumber} now</th><th>After the update</th></tr></thead>
              <tbody>{update.changes.map((c) => <tr key={c.what}><td>{c.what}</td><td>{c.from}</td><td className="font-semibold">{c.to}</td></tr>)}</tbody>
            </table>
          )}
          {update.drumsToRedo && <p className="font-semibold text-[#9a3412]" data-testid={`cable-on-line-drums-${no}`}>The Cutting &amp; Drums of line {line.lineNumber} are taken off and have to be saved again; the container plan is planned again after them.</p>}
          {update.tdsRemoved && <p className="font-semibold text-[#9a3412]">The TDS {update.tdsRemoved} is of the design before, so it is taken off. Upload the new one.</p>}
          <p className="text-slate-600">The line keeps its history, notes and other files.</p>
        </>
      )}
    </div>
  );
};
