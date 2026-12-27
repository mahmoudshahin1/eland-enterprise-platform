import React, { useState } from 'react';
import { Scissors } from 'lucide-react';
import { TechQuoteFootSlot } from './TechQuoteFootSlot';
import type { TechnicalDrumInfo, TechnicalLine } from '../../services/quotationFlowApiService';
import { displayValue } from './TechQuoteHelpers';
import { InlineEdit } from './TechQuoteInlineEdit';
import { TechQuoteDrumRows } from './TechQuoteDrumRows';
import type { TechQuoteCableGridCutting } from './TechQuoteCableGrid';
import { TechQuotePackingWindow } from './TechQuotePackingPanel';
import type { LinePackingControl } from './useLinePacking';

export interface TechQuoteOpenRowBodyProps {
  line: TechnicalLine;
  busy: boolean;
  canEdit: boolean;
  drums?: Record<string, TechnicalDrumInfo>;
  /** Without it (Costing's read-only view) no Packing is drawn. */
  cutting?: TechQuoteCableGridCutting;
  onSaveDescription2: (line: TechnicalLine, value: string) => void;
  onSaveColour?: (line: TechnicalLine, value: string) => void;
  renderLineExtra?: (line: TechnicalLine) => React.ReactNode;
  /** R13-7A: the Packing of the cable (Technical Office page only). */
  packing?: LinePackingControl;
  onOpenCutting?: (line: TechnicalLine) => void;
}

/** What shows under an opened cable: Description 2, Colour coding, Packing, the drums and the cable's own panel. */
export const TechQuoteOpenRowBody: React.FC<TechQuoteOpenRowBodyProps> = ({
  line,
  busy,
  canEdit,
  drums,
  cutting,
  onSaveDescription2,
  onSaveColour,
  renderLineExtra,
  packing,
  onOpenCutting,
}) => {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
  <>
    {/* One block as wide as the visible grid: a wide drum table scrolls inside it, and the row's Save and Cancel stay in view. */}
    <div className="space-y-3 overflow-x-auto" style={{ width: 'calc(100cqw - 1.5rem)' }} data-testid="techquote-open-row-body">
      <div className="rounded-panel border border-line bg-white p-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="block text-[12px] font-semibold text-slate-600">
          Description 2
          <div className="mt-1">
            {canEdit ? (
              <InlineEdit
                label={`Description 2 of line ${line.lineNumber}`}
                value={line.description2 ?? ''}
                disabled={busy}
                onSave={(v) => onSaveDescription2(line, v)}
              />
            ) : (
              <span className="font-normal text-slate-800">{displayValue(line.description2)}</span>
            )}
          </div>
        </label>
        <label className="block text-[12px] font-semibold text-slate-600">
          Color Coding
          <div className="mt-1">
            {canEdit && onSaveColour ? (
              <InlineEdit
                label={`Colour coding of line ${line.lineNumber}`}
                value={line.colorCoding ?? ''}
                disabled={busy}
                onSave={(v) => onSaveColour(line, v)}
              />
            ) : (
              <span className="font-normal text-slate-800">{displayValue(line.colorCoding)}</span>
            )}
          </div>
        </label>
      </div>
      {cutting && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
          {onOpenCutting && (
            <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => onOpenCutting(line)}>
              <Scissors className="h-3.5 w-3.5" aria-hidden /> Cutting &amp; Drums
            </button>
          )}
          {packing && <TechQuotePackingWindow line={line} token={cutting.token} inquiryId={cutting.inquiryId} canEdit={canEdit} control={packing} />}
          <div ref={setSlot} className="contents" />
        </div>
      )}
      </div>
      <TechQuoteDrumRows line={line} drums={drums} />
      <TechQuoteFootSlot.Provider value={slot}>{renderLineExtra?.(line)}</TechQuoteFootSlot.Provider>
    </div>
  </>
);
};
