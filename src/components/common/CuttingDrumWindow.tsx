/**
 * The pieces of the "Cutting Length and Drum Selection" window, shared by the customer's inquiry line (VIP) and the
 * Technical Office quotation, so both windows look and read the same: the window itself, the cable band above the
 * drum plan, the foot, and the question asked when the drums do not add up to the required length.
 */
import React, { useEffect, useRef } from 'react';
import { Plus, Ruler, X } from 'lucide-react';
import { NoticeDialog } from '../ui/NoticeDialog';

export const CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE = 'Cutting Length and Drum Selection';

export const CuttingDrumWindow: React.FC<{
  onClose: () => void;
  /** Where the window sits above the page; a host whose own dialogs open over it puts it lower. */
  layerClassName?: string;
  children: React.ReactNode;
}> = ({ onClose, layerClassName = 'z-[70]', children }) => {
  const panel = useRef<HTMLDivElement>(null);
  // The keyboard moves into the window and goes back where it was when the window closes.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const before = document.activeElement as HTMLElement | null;
    const node = panel.current;
    if (node && !node.contains(before)) node.focus({ preventScroll: true });
    return () => {
      if (before && before !== document.body && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className={`fixed inset-0 ${layerClassName} flex items-center justify-center bg-brand-900/70 p-4 animate-fade-in`}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE} className="bg-white outline-none rounded-panel border border-slate-200 w-full max-w-[1440px] text-[13px] max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-field bg-brand-500 text-white shrink-0">
              <Ruler className="h-4 w-4" />
            </div>
            <h3 className="font-semibold text-sm text-slate-900 font-display">{CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE}</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-btn text-muted hover:text-slate-700" aria-label="Close cutting length and drum selection">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">{children}</div>
      </div>
    </div>
  );
};

export const CuttingDrumFooter: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-5 max-sm:bg-white max-sm:px-5 max-sm:pb-3">{children}</div>
);

/** The cable's band above the drum plan: code, description, the required length, the line tolerance and Add Drum Line. */
export const DrumPlanHeader: React.FC<{
  cableCode: string;
  cableDescription: string;
  /** The required length, as a figure to read or a field to type it in. */
  required: React.ReactNode;
  tolerance: string;
  onAddDrumLine: () => void;
  addDisabled: boolean;
}> = ({ cableCode, cableDescription, required, tolerance, onAddDrumLine, addDisabled }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-field border border-blue-100 bg-blue-50 to-white px-3.5 py-2.5">
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      <span className="shrink-0 rounded-chip bg-blue-600 px-2 py-1 tabular-nums text-[12px] font-semibold text-white shadow-sm">{cableCode || '—'}</span>
      <span className="min-w-0 truncate text-[13px] font-medium text-slate-700" title={cableDescription || undefined}>
        {cableDescription || ''}
      </span>
    </div>
    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
      {required}
      <span className="inline-flex items-center gap-1.5 border border-brand-200 bg-brand-50 px-2.5 py-1 text-[12px] text-brand-700">
        Tolerance <span className="font-semibold tabular-nums">{tolerance}</span>
      </span>
      <button type="button" onClick={onAddDrumLine} disabled={addDisabled} className="eq-btn min-h-[34px] px-3 text-[13px]">
        <Plus className="h-3.5 w-3.5" />
        Add Drum Line
      </button>
    </div>
  </div>
);

/** Done is pressed while the drums do not add up: put the difference on drums, or change the required length. */
export const DrumMismatchDialog: React.FC<{
  requiredM: number;
  scheduledM: number;
  choice: 'distribute' | 'total';
  onChoiceChange: (choice: 'distribute' | 'total') => void;
  /** "back" keeps editing; "ok" fixes it. */
  onAction: (action: string) => void;
  onClose: () => void;
  busy?: boolean;
  /** How the length is named to this reader: the customer's order, or the line's required length. */
  wording: 'order' | 'required';
}> = ({ requiredM, scheduledM, choice, onChoiceChange, onAction, onClose, busy = false, wording }) => {
  const fmtM = (m: number) => `${Math.round(m).toLocaleString('en-US')} m`;
  const diff = requiredM - scheduledM;
  const short = diff > 0;
  const order = wording === 'order';
  return (
    <NoticeDialog
      open
      tone="warning"
      testId="drum-mismatch"
      title={short ? `${fmtM(diff)} of cable is not on a drum yet` : `The drums hold ${fmtM(-diff)} more than the ${order ? 'order' : 'required length'}`}
      message={
        <>
          The {order ? 'order' : 'cable'} needs <b>{fmtM(requiredM)}</b>, but the drums {order ? 'you scheduled ' : ''}carry <b>{fmtM(scheduledM)}</b>. Choose how to fix it:
        </>
      }
      choices={[
        {
          id: 'distribute',
          label: short ? `Put the remaining ${fmtM(diff)} on drums` : `Take ${fmtM(-diff)} off the drums`,
          hint: short
            ? 'Adds drums using the same drum type and cutting length as your last row (a shorter drum for any remainder).'
            : `Removes or shortens drums from the end of the schedule. The ${order ? 'order total' : 'required length'} stays as it is.`,
        },
        {
          id: 'total',
          label: `Change the ${order ? 'order total' : 'required length'} to ${fmtM(scheduledM)}`,
          hint: order ? 'Keeps your drums exactly as they are and updates the required length of this line.' : 'Keeps your drums exactly as they are.',
        },
      ]}
      selectedChoice={choice}
      onChoiceChange={(id) => onChoiceChange(id as 'distribute' | 'total')}
      actions={[
        { id: 'back', label: 'Keep editing', variant: 'secondary' },
        { id: 'ok', label: busy ? 'Fixing…' : 'OK, fix it', variant: 'primary' },
      ]}
      busy={busy}
      onAction={onAction}
      onClose={onClose}
    />
  );
};
