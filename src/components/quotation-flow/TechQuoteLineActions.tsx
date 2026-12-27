import React from 'react';
import { Download, Eye, Scissors, Trash2, Upload } from 'lucide-react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { TechQuotePackingButton } from './TechQuotePackingButton';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';

export interface TechQuoteLineActionsProps {
  line: TechnicalLine;
  busy: boolean;
  canEdit: boolean;
  /** R13-5: Costing uploads the technical offer (TDS) only. Defaults to canEdit. */
  canEditTds?: boolean;
  /** True when the cutting is edited in a row under the cable (the Technical Office page): only the button's tooltip differs. */
  cuttingInPlace: boolean;
  /** The "Cutting & Drums" button; leave out for no button. */
  onOpenCutting?: () => void;
  /** R13-7A: the Packing button of the cable; leave out for no button (Costing's read-only view). */
  onTogglePacking?: () => void;
  /** R13-7B: the cable's Lagging toggle (Technical Office page only). */
  laggingToggle?: React.ReactNode;
  /** The server's refusal of the last press of the Packing button, shown right beside it (the cable's row may be closed). */
  packingError?: string | null;
  onUploadTds: (line: TechnicalLine, file: File) => void;
  onDownloadTds: (line: TechnicalLine) => void;
  onRemoveTds: (line: TechnicalLine) => void;
  onUploadTechSheet?: (line: TechnicalLine, file: File) => void;
  onDownloadTechSheet?: (line: TechnicalLine) => void;
  onRemoveTechSheet?: (line: TechnicalLine) => void;
  onDelete: (line: TechnicalLine) => void;
  /** Opens and closes the cable's drums, Description 2 and version under its row. */
  drumsOpen?: boolean;
  onToggleDrums?: () => void;
}

/** One cable's Actions cell: Cutting & Drums, Packing and Lagging in view; the TDS file, the Costing-only Tech Sheet and Delete in the "⋯" menu. */
export const TechQuoteLineActions: React.FC<TechQuoteLineActionsProps> = ({
  line,
  busy,
  canEdit,
  canEditTds,
  cuttingInPlace,
  onOpenCutting,
  onTogglePacking,
  laggingToggle,
  packingError,
  onUploadTds,
  onDownloadTds,
  onRemoveTds,
  onUploadTechSheet,
  onDownloadTechSheet,
  onRemoveTechSheet,
  onDelete,
  drumsOpen,
  onToggleDrums,
}) => (
  <div className="flex flex-col items-start gap-2 [&_.eq-btn2]:whitespace-nowrap">
    {onOpenCutting && (
      <button
        type="button"
        className="eq-btn2 !border-transparent !bg-tint font-semibold"
        onClick={onOpenCutting}
        disabled={busy}
        title={cuttingInPlace ? 'Open the cutting lengths and drums of this cable' : undefined}
        data-testid="techquote-open-cutting"
      >
        <Scissors className="h-3.5 w-3.5" aria-hidden /> Cutting &amp; Drums
      </button>
    )}
    <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
    {onTogglePacking && <TechQuotePackingButton line={line} disabled={busy} onToggle={onTogglePacking} />}
    {laggingToggle}
    {onTogglePacking && packingError && (
      <p className="w-full text-[12px] font-semibold text-accent-700" role="alert" data-testid="techquote-packing-button-error">
        {packingError}
      </p>
    )}
    <RowMenu label={`More for line ${line.lineNumber}`}>
      {onToggleDrums && (
        <button
          type="button"
          role="menuitem"
          className={ROW_MENU_ITEM}
          aria-expanded={drumsOpen}
          aria-label={`${drumsOpen ? 'Hide' : 'Show'} drums of line ${line.lineNumber}`}
          onClick={onToggleDrums}
        >
          <Eye className="h-3.5 w-3.5" /> {drumsOpen ? 'Hide each drum' : 'Show each drum'}
        </button>
      )}
      {line.technicalOffer && (
        <button type="button" role="menuitem" className={ROW_MENU_ITEM} title="Download the technical offer (TDS)" aria-label={`Download TDS of line ${line.lineNumber}`} onClick={() => onDownloadTds(line)}>
          <Download className="h-3.5 w-3.5" /> TDS
        </button>
      )}
      {(canEditTds ?? canEdit) && (
        <label
          role="menuitem"
          className={`${ROW_MENU_ITEM} cursor-pointer ${busy ? 'pointer-events-none opacity-55' : ''}`}
          title={line.technicalOffer ? 'Replace the technical offer file (visible to Sales)' : 'Upload the technical offer file (visible to Sales)'}
        >
          <Upload className="h-3.5 w-3.5" />
          {line.technicalOffer ? 'Replace TDS' : 'Upload TDS'}
          <input
            type="file"
            className="hidden"
            disabled={busy}
            aria-label={`${line.technicalOffer ? 'Replace' : 'Upload'} TDS of line ${line.lineNumber}`}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onUploadTds(line, file);
            }}
          />
        </label>
      )}
      {(canEditTds ?? canEdit) && line.technicalOffer && (
        <button type="button" role="menuitem" className={ROW_MENU_ITEM} disabled={busy} onClick={() => onRemoveTds(line)}>
          Remove TDS
        </button>
      )}
      {line.technicalSheet && onDownloadTechSheet && (
        <button
          type="button"
          role="menuitem"
          className={ROW_MENU_ITEM}
          title="Download Technical Sheet / BOM (Costing only)"
          aria-label={`Download Technical Sheet of line ${line.lineNumber}`}
          data-testid="techquote-download-tech-sheet"
          onClick={() => onDownloadTechSheet(line)}
        >
          <Download className="h-3.5 w-3.5" /> Tech Sheet
        </button>
      )}
      {canEdit && onUploadTechSheet && (
        <label
          role="menuitem"
          className={`${ROW_MENU_ITEM} cursor-pointer ${busy ? 'pointer-events-none opacity-55' : ''}`}
          title="Upload Technical Sheet / BOM for Costing only (hidden from Sales)"
        >
          <Upload className="h-3.5 w-3.5" />
          {line.technicalSheet ? 'Replace Tech Sheet' : 'Upload Tech Sheet'}
          <input
            type="file"
            className="hidden"
            disabled={busy}
            aria-label={`${line.technicalSheet ? 'Replace' : 'Upload'} Technical Sheet of line ${line.lineNumber}`}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onUploadTechSheet(line, file);
            }}
          />
        </label>
      )}
      {canEdit && line.technicalSheet && onRemoveTechSheet && (
        <button type="button" role="menuitem" className={ROW_MENU_ITEM} disabled={busy} onClick={() => onRemoveTechSheet(line)}>
          Remove Tech Sheet
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          role="menuitem"
          className={`${ROW_MENU_ITEM} !text-late`}
          disabled={busy}
          title="Delete this cable"
          aria-label={`Delete line ${line.lineNumber}`}
          onClick={() => onDelete(line)}
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete this cable
        </button>
      )}
    </RowMenu>
    </div>
  </div>
);
