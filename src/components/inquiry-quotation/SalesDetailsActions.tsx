import React from 'react';
import { Download, Save, XCircle } from 'lucide-react';

/**
 * The Details section's own actions on the Sales quotation page: Save and Discard for the header form (only while
 * the version is a draft with Sales), Export data, and Cancel. The page header carries the next step.
 */
export const SalesDetailsActions: React.FC<{
  canSave: boolean;
  saving: boolean;
  dirty: boolean;
  canCancel: boolean;
  noun: string;
  onSave: () => void;
  onDiscard: () => void;
  onExport: () => void;
  onCancel: () => void;
}> = ({ canSave, saving, dirty, canCancel, noun, onSave, onDiscard, onExport, onCancel }) => (
  <div className="flex flex-wrap items-center gap-2" data-testid="sales-details-actions">
    {canSave ? (
      <>
        <button type="button" className="eq-btn" onClick={onSave} disabled={saving}>
          <Save className="h-4 w-4" aria-hidden />
          {saving ? 'Saving…' : 'Save'}
        </button>
        {dirty && (
          <button type="button" className="eq-btn2" onClick={onDiscard} disabled={saving}>
            Discard
          </button>
        )}
      </>
    ) : (
      <span className="text-[13px] text-slate-600" data-testid="sales-details-read-only">
        Read-only. The details can be changed only while this version is a draft with Sales.
      </span>
    )}
    <span className="ml-auto" />
    <button type="button" className="eq-btn2" onClick={onExport}>
      <Download className="h-4 w-4" aria-hidden />
      Export data
    </button>
    {canCancel && (
      <button type="button" className="eq-btn2 text-red-700" onClick={onCancel}>
        <XCircle className="h-4 w-4" aria-hidden />
        Cancel {noun.toLowerCase()}
      </button>
    )}
  </div>
);
