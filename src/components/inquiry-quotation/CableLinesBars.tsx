import React from 'react';
import { ArrowDown, ArrowUp, FileSpreadsheet, Plus, Ruler } from 'lucide-react';

const SMALL = 'min-h-[36px] px-3 text-[13px]';

/** Title of the cable lines with its actions; the actions of a selected line stand in CableLinesSelectionBar. */
export function CableLinesToolbarLeft(props: {
  isEditable: boolean;
  isCustomer: boolean;
  canExport: boolean;
  onAddLine: () => void;
  onExportExcel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="eq-h2 me-2">Cables & Requirements</h3>
      {props.isEditable && (
        <button type="button" data-tour="inquiry-add-cable" onClick={props.onAddLine} className={`eq-btn ${SMALL}`}>
          <Plus className="h-4 w-4" aria-hidden />
          <span>{props.isCustomer ? 'Add Cable Line' : 'Add Line'}</span>
        </button>
      )}
      {props.canExport ? (
        <button type="button" onClick={props.onExportExcel} className={`eq-btn2 ${SMALL}`}>
          <FileSpreadsheet className="h-4 w-4" aria-hidden />
          <span>Export Excel</span>
        </button>
      ) : null}
    </div>
  );
}

export function CableLinesSelectionBar(props: {
  selectedCount: number;
  hasSingleSelection: boolean;
  deleting: boolean;
  onEditSelected: () => void;
  onOpenCuttingDrums: () => void;
  onDuplicateSelected: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRequestTo: () => void;
  onDeleteSelected: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-panel bg-tint p-2.5 text-[14px]">
      <span className="px-2 font-semibold text-ink">{props.selectedCount} selected</span>
      {props.hasSingleSelection && (
        <>
          <button type="button" onClick={props.onOpenCuttingDrums} className={`eq-btn2 ${SMALL}`}>
            <Ruler className="h-4 w-4" aria-hidden />
            <span>Cutting & Drums</span>
          </button>
          <button type="button" onClick={props.onEditSelected} className={`eq-btn2 ${SMALL}`}>
            Edit Line
          </button>
          <button type="button" onClick={props.onDuplicateSelected} className={`eq-btn2 ${SMALL}`}>
            Duplicate
          </button>
          <button type="button" onClick={props.onMoveUp} className={`eq-btn2 ${SMALL}`} title="Move Up" aria-label="Move Up">
            <ArrowUp className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" onClick={props.onMoveDown} className={`eq-btn2 ${SMALL}`} title="Move Down" aria-label="Move Down">
            <ArrowDown className="h-4 w-4" aria-hidden />
          </button>
        </>
      )}
      <button type="button" onClick={props.onRequestTo} className={`eq-btn2 ${SMALL}`}>
        Request TO
      </button>
      <button type="button" disabled={props.deleting} onClick={props.onDeleteSelected} className={`eq-btn2 ${SMALL} text-late sm:ml-auto`}>
        Delete Selected
      </button>
    </div>
  );
}
