/** Under a proposed cable that is on a line of the quotation already: the line that takes the item's length, or a line of its own. */
import React from 'react';
import type { LineWithCable } from '../../services/cableLibraryApiService';

/** "Add as a new line" among the choices, beside the line ids. */
export const NEW_LINE = 'NEW_LINE';
/** What is chosen before the engineer touches it: the only line that has the cable. */
export const startChoice = (lines: readonly LineWithCable[]): string | null => (lines.length === 1 ? lines[0].lineId : null);
/** As the server reads it. */
export const lineChoiceInput = (lines: readonly LineWithCable[], choice: string | null) => {
  const line = lines.find((l) => l.lineId === choice);
  return line ? { updateLine: { lineId: line.lineId, stamp: line.stamp } } : choice === NEW_LINE && lines.length ? { addAsNew: true } : {};
};

export const ItemOnLineChoice: React.FC<{ id: string; material: string; lines: readonly LineWithCable[]; choice: string | null; lengthMeters: number | null; onChoose: (choice: string) => void }> = ({ id, material, lines, choice, lengthMeters, onChoose }) => {
  const line = lines.find((l) => l.lineId === choice);
  const longer = line && lengthMeters !== null && lengthMeters !== line.lengthMeters;
  const option = (value: string, label: string) => (
    <label key={value} className="inline-flex items-center gap-2">
      <input type="radio" name={`item-line-${id}`} checked={choice === value} onChange={() => onChoose(value)} aria-label={`${label} for ${material}`} /> {label}
    </label>
  );
  return (
    <div className="space-y-1 border-l-4 border-[#99b9da] pl-3 text-[12px]" data-testid="item-on-line" data-material={material}>
      <div className="flex flex-wrap items-center gap-4">
        <span className="font-semibold text-[#002f60]">Already on line {lines.map((l) => l.lineNumber).join(' and line ')}</span>
        <span className="flex flex-wrap gap-4 font-semibold" role="radiogroup" aria-label={`Where ${material} goes`}>
          {lines.map((l) => option(l.lineId, `Update line ${l.lineNumber}${lines.length > 1 ? ` (${l.lengthMeters} m)` : ''}`))}
          {option(NEW_LINE, 'Add as a new line')}
        </span>
      </div>
      {line && lengthMeters !== null && <p className="text-slate-600" data-testid="item-on-line-change">{longer ? `Length of line ${line.lineNumber}: ${line.lengthMeters} m now, ${lengthMeters} m after Use this. The rest of the line stays.` : `Line ${line.lineNumber} has this length already.`}</p>}
      {line?.hasDrums && longer && <p className="font-semibold text-[#9a3412]">Its Cutting &amp; Drums are taken off and have to be saved again; the container plan is planned again after them.</p>}
    </div>
  );
};
