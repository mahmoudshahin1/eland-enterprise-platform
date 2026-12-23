import React, { useState } from 'react';
import { footprintOf } from '../../domain/containerStudy/arrangementGeometry';
import { stackTargetsOf } from '../../domain/containerStudy/arrangementMoves';
import type { LoadUnit } from '../../domain/containerStudy/containerStudyTypes';
import type { ContainerArrangeControl } from './useContainerArrangement';

/**
 * R13-8B: the drums and pallets of the container being arranged, and the controls that move the selected one: the same moves as
 * dragging in the 3D view, by buttons and fields (and the arrow keys), so every move can be made without a mouse.
 */

const word = (u: LoadUnit) => `${u.kind === 'DRUM' ? 'Drum' : 'Pallet'} ${u.code}`;
const kg = (n: number | null) => (n === null ? 'weight not known' : `${Math.round(n).toLocaleString('en-US')} kg`);

export const TechQuoteArrangeUnits: React.FC<{ control: ContainerArrangeControl; canEdit: boolean }> = ({ control, canEdit }) => {
  const { arrangement, unitById, activeContainer, selectedId } = control;
  const container = arrangement.containers[activeContainer];
  const rows = (container?.units ?? []).map((au) => ({ au, unit: unitById.get(au.unitId) })).filter((r): r is { au: (typeof r)['au']; unit: LoadUnit } => Boolean(r.unit));
  const selected = selectedId ? rows.find((r) => r.unit.id === selectedId) ?? null : null;
  return (
    <div className="space-y-3" data-testid="techquote-arrange-units">
      <ul className="max-h-64 space-y-1 overflow-auto border border-[#ccdcec] bg-white p-1 text-[12px]">
        {rows.length === 0 && <li className="p-2 text-slate-500">This container is empty. Move a drum or pallet here from another container.</li>}
        {rows.map(({ au, unit }) => (
          <li key={unit.id}>
            <button
              type="button"
              className={`flex w-full flex-wrap items-center justify-between gap-2 border px-2 py-1 text-left ${selectedId === unit.id ? 'border-[#0050a2] bg-[#eaf2fb] font-semibold' : 'border-transparent hover:bg-slate-50'}`}
              aria-pressed={selectedId === unit.id}
              onClick={() => control.select(selectedId === unit.id ? null : unit.id)}
              data-testid="techquote-arrange-unit"
              data-unit-id={unit.id}
            >
              <span>
                {word(unit)} · line {unit.lineNumber}
                {unit.display?.cuttingLengthM ? ` · ${unit.display.cuttingLengthM} m` : ''}
              </span>
              <span className="text-slate-600">
                {kg(unit.grossWeightKg)} ·{' '}
                {au.layer === 2 ? 'on top of another drum' : typeof au.xMm === 'number' ? `${Math.round(au.xMm as number)} along, ${Math.round(au.yMm as number)} across${au.rotated ? ', turned' : ''}` : 'no position'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {selected ? <SelectedUnit control={control} unit={selected.unit} layer={selected.au.layer} x={selected.au.xMm} y={selected.au.yMm} turned={selected.au.rotated === true} canEdit={canEdit} /> : <p className="text-[12px] text-slate-500">Select a drum or pallet to move it (or click it in the 3D view).</p>}
    </div>
  );
};

const SelectedUnit: React.FC<{ control: ContainerArrangeControl; unit: LoadUnit; layer: 1 | 2; x?: number; y?: number; turned: boolean; canEdit: boolean }> = ({ control, unit, layer, x, y, turned, canEdit }) => {
  const [along, setAlong] = useState<string>(typeof x === 'number' ? String(Math.round(x)) : '');
  const [across, setAcross] = useState<string>(typeof y === 'number' ? String(Math.round(y)) : '');
  const [toContainer, setToContainer] = useState<string>(String(control.activeContainer));
  const [under, setUnder] = useState<string>('');
  // The fields follow the unit when it is moved by another control (a drag, an arrow key, Undo).
  const key = `${unit.id}|${typeof x === 'number' ? Math.round(x) : ''}|${typeof y === 'number' ? Math.round(y) : ''}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setAlong(typeof x === 'number' ? String(Math.round(x)) : '');
    setAcross(typeof y === 'number' ? String(Math.round(y)) : '');
  }
  const fp = footprintOf(unit, turned);
  const targets = stackTargetsOf(control.arrangement, control.units, unit.id);
  const disabled = !canEdit || control.busy;
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    if (e.key === 'Escape') {
      control.select(null);
      return;
    }
    if ((e.key === 'r' || e.key === 'R') && unit.kind === 'PALLET') {
      e.preventDefault();
      void control.rotate(unit.id);
      return;
    }
    const step = control.keyStep(e.key, e.shiftKey);
    if (step === null || disabled) return;
    e.preventDefault();
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    void control.nudge(unit.id, dx, dy);
  };
  const go = () => {
    const xn = Number(along);
    const yn = Number(across);
    if (!Number.isFinite(xn) || !Number.isFinite(yn) || along.trim() === '' || across.trim() === '') return;
    void control.moveTo(unit.id, { containerIndex: control.activeContainer, xMm: xn, yMm: yn });
  };
  return (
    <div className="space-y-2 border border-[#0050a2] bg-white p-3 text-[12px]" role="group" aria-label={`Move ${word(unit)}`} tabIndex={0} onKeyDown={onKey} data-testid="techquote-arrange-selected">
      <p className="font-semibold text-[#002f60]">
        {word(unit)} (line {unit.lineNumber}){fp ? ` · ${fp.alongMm} mm along × ${fp.acrossMm} mm across` : ' · no size known'}
      </p>
      {layer === 1 ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            Along the container (mm from the front)
            <input className="mt-0.5 block w-28 border border-[#ccdcec] p-1" inputMode="numeric" value={along} onChange={(e) => setAlong(e.target.value)} aria-label="Position along the container (mm)" data-testid="techquote-arrange-along" disabled={disabled} />
          </label>
          <label className="block">
            Across the container (mm from the port side)
            <input className="mt-0.5 block w-28 border border-[#ccdcec] p-1" inputMode="numeric" value={across} onChange={(e) => setAcross(e.target.value)} aria-label="Position across the container (mm)" data-testid="techquote-arrange-across" disabled={disabled} />
          </label>
          <button type="button" className="eq-btn2 font-semibold" onClick={go} disabled={disabled} data-testid="techquote-arrange-move-here">
            Move here
          </button>
        </div>
      ) : (
        <p className="text-slate-600">This drum stands on another one. Lift it off to the floor, or move the drum under it (they move together).</p>
      )}
      {layer === 1 && (
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Nudge by 50 mm">
          {(
            [
              ['left', '← 50 mm', -50, 0],
              ['right', '→ 50 mm', 50, 0],
              ['up', '↑ 50 mm', 0, -50],
              ['down', '↓ 50 mm', 0, 50],
            ] as const
          ).map(([name, label, dx, dy]) => (
            <button key={name} type="button" className="eq-btn2" onClick={() => void control.nudge(unit.id, dx, dy)} disabled={disabled} data-testid={`techquote-arrange-nudge-${name}`}>
              {label}
            </button>
          ))}
          {unit.kind === 'PALLET' && (
            <button type="button" className="eq-btn2" onClick={() => void control.rotate(unit.id)} disabled={disabled} data-testid="techquote-arrange-rotate">
              Turn 90°
            </button>
          )}
        </div>
      )}
      {layer === 2 && (
        <button type="button" className="eq-btn2" onClick={() => void control.liftOff(unit.id)} disabled={disabled} data-testid="techquote-arrange-liftoff">
          Take it off the drum below
        </button>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          Move to container
          <select className="mt-0.5 block border border-[#ccdcec] p-1" value={toContainer} onChange={(e) => setToContainer(e.target.value)} aria-label="Move to container" data-testid="techquote-arrange-container-select" disabled={disabled}>
            {control.arrangement.containers.map((c, i) => (
              <option key={i} value={String(i)}>
                Container {i + 1} ({c.typeCode})
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="eq-btn2" onClick={() => void control.moveToContainerOf(unit.id, Number(toContainer))} disabled={disabled} data-testid="techquote-arrange-to-container">
          Move to that container
        </button>
      </div>
      {unit.kind === 'DRUM' && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            Put on top of
            <select className="mt-0.5 block border border-[#ccdcec] p-1" value={under} onChange={(e) => setUnder(e.target.value)} aria-label="Put on top of" data-testid="techquote-arrange-stack-select" disabled={disabled}>
              <option value="">Choose a drum…</option>
              {targets.map((id) => (
                <option key={id} value={id}>
                  {control.unitById.get(id) ? `${word(control.unitById.get(id) as LoadUnit)} (line ${control.unitById.get(id)?.lineNumber})` : id}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="eq-btn2" onClick={() => under && void control.stackOn(unit.id, under)} disabled={disabled || !under} data-testid="techquote-arrange-stack">
            Put on top
          </button>
        </div>
      )}
      <p className="text-slate-500">Keyboard: arrow keys move it by 50 mm (Shift: 200 mm){unit.kind === 'PALLET' ? ', R turns it' : ''}, Esc lets go.</p>
    </div>
  );
};
