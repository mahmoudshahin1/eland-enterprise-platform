import React from 'react';
import type { TechnicalDrumInfo, TechnicalLine } from '../../services/quotationFlowApiService';
import { displayValue } from './TechQuoteHelpers';
import { InlineEdit } from './TechQuoteInlineEdit';
import { TechQuoteDrumRows } from './TechQuoteDrumRows';
import { TechQuoteCuttingRow } from './TechQuoteCuttingRow';
import type { TechQuoteCableGridCutting } from './TechQuoteCableGrid';
import { TechQuotePackingPanel } from './TechQuotePackingPanel';
import type { LinePackingControl } from './useLinePacking';

export interface TechQuoteOpenRowBodyProps {
  line: TechnicalLine;
  busy: boolean;
  canEdit: boolean;
  drums?: Record<string, TechnicalDrumInfo>;
  /** Without it (Costing's read-only view) the cutting row is not drawn. */
  cutting?: TechQuoteCableGridCutting;
  onDirtyChange: (lineId: string, dirty: boolean) => void;
  onRequestClose: () => void;
  onSaveDescription2: (line: TechnicalLine, value: string) => void;
  onSaveColour?: (line: TechnicalLine, value: string) => void;
  renderLineExtra?: (line: TechnicalLine) => React.ReactNode;
  /** R13-7A: the Packing of the cable (Technical Office page only). */
  packing?: LinePackingControl;
}

/** What shows under an opened cable: Description 2, Colour coding, the cutting row (R13-6), the drums and the cable's own panel. */
export const TechQuoteOpenRowBody: React.FC<TechQuoteOpenRowBodyProps> = ({
  line,
  busy,
  canEdit,
  drums,
  cutting,
  onDirtyChange,
  onRequestClose,
  onSaveDescription2,
  onSaveColour,
  renderLineExtra,
  packing,
}) => (
  <>
    {/* One block as wide as the visible grid: a wide drum table scrolls inside it, and the row's Save and Cancel stay in view. */}
    <div className="space-y-3 overflow-x-auto" style={{ width: 'calc(100cqw - 8rem)' }} data-testid="techquote-open-row-body">
      <div className="grid grid-cols-1 gap-3 border border-[#e2ebf5] bg-[#f8fbff] p-2.5 md:grid-cols-2">
        <label className="block text-[11px] font-semibold text-slate-600">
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
        <label className="block text-[11px] font-semibold text-slate-600">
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
        <TechQuoteCuttingRow
          token={cutting.token}
          inquiryId={cutting.inquiryId}
          line={line}
          drumMaster={cutting.drumMaster}
          canEdit={canEdit}
          busy={busy}
          readOnlyReason={cutting.readOnlyReason}
          onUpdated={cutting.onUpdated}
          onDirtyChange={onDirtyChange}
          onRequestClose={onRequestClose}
        />
      )}
      {packing && cutting && <TechQuotePackingPanel line={line} token={cutting.token} inquiryId={cutting.inquiryId} canEdit={canEdit} control={packing} />}
      <TechQuoteDrumRows line={line} drums={drums} />
      {renderLineExtra?.(line)}
    </div>
  </>
);
