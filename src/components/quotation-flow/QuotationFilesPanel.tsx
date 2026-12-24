import React, { useRef, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type QuotationFile } from '../../services/quotationFlowApiService';

const DEPARTMENT_LABEL: Record<string, string> = { TECHNICAL_OFFICE: 'Technical Office', COSTING: 'Costing', SALES: 'Sales', ADMIN: 'Administrator' };
const VISIBILITY_LABEL: Record<string, string> = { INTERNAL: 'Internal (technical path only)', SALES_AND_CUSTOMER: 'Sales and customer' };

interface Props {
  token: string;
  inquiryId: string;
  /** The owning department of the quotation (Technical Office holder, or Costing). Only they upload and remove. */
  canWrite: boolean;
  /** The files of the quotation, as the page loaded them. */
  files: QuotationFile[] | null;
  /** Called after an upload or removal, so the page reads the files again. */
  onChanged: () => void;
}

/**
 * R13-5: files on the quotation itself. The Technical Office and Costing add them and choose who sees each one:
 * Internal (the technical path only) or Sales and customer (Sales at once, the customer after Sales issued the quotation).
 */
export const QuotationFilesPanel: React.FC<Props> = ({ token, inquiryId, canWrite, files, onChanged }) => {
  const [visibility, setVisibility] = useState<'INTERNAL' | 'SALES_AND_CUSTOMER'>('INTERNAL');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (input.current) input.current.value = '';
      onChanged();
    } catch (e) {
      setError(flowErrorMessage(e, 'That did not go through.'));
    } finally {
      setBusy(false);
    }
  };

  const mine = (files ?? []).filter((f) => f.uploadedByDepartment === 'TECHNICAL_OFFICE' || f.uploadedByDepartment === 'COSTING' || f.uploadedByDepartment === 'ADMIN');
  if (!canWrite && mine.length === 0) return null;
  return (
    <section className="eq-card space-y-2 p-3 text-[13px]" aria-label="Files added by the Technical Office and Costing" data-testid="quotation-files-panel">
      <h3 className="font-semibold text-brand-900">Files added by the Technical Office and Costing</h3>
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            Who sees it
            <select className="h-8 rounded border border-brand-200 bg-white px-2" value={visibility} onChange={(e) => setVisibility(e.target.value as 'INTERNAL' | 'SALES_AND_CUSTOMER')} data-testid="quotation-file-visibility">
              <option value="INTERNAL">{VISIBILITY_LABEL.INTERNAL}</option>
              <option value="SALES_AND_CUSTOMER">{VISIBILITY_LABEL.SALES_AND_CUSTOMER}</option>
            </select>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2">
            <span className="eq-btn2" role="button">Add a file</span>
            <input ref={input} type="file" className="sr-only" aria-label="Add a file to the quotation" data-testid="quotation-file-input" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(() => quotationFlowApi.uploadQuotationFile(token, inquiryId, f, visibility)); }} />
          </label>
        </div>
      )}
      {mine.length === 0 ? (
        <p className="text-slate-600">No file added yet.</p>
      ) : (
        <ul className="divide-y divide-[#ccdcec]">
          {mine.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 py-1" data-testid="quotation-file-row">
              <span className="font-semibold">{f.fileName}</span>
              <span className="text-slate-600">{DEPARTMENT_LABEL[f.uploadedByDepartment ?? ''] ?? 'Staff'} · {VISIBILITY_LABEL[f.visibility ?? ''] ?? 'Internal'}</span>
              <span className="ml-auto flex gap-2">
                <button type="button" className="eq-btn2" onClick={() => void quotationFlowApi.downloadFile(token, inquiryId, f).catch((e) => setError(flowErrorMessage(e, 'The file could not be downloaded.')))} data-testid="quotation-file-download">Download</button>
                {canWrite && <button type="button" className="eq-btn2" disabled={busy} onClick={() => void run(() => quotationFlowApi.removeQuotationFile(token, inquiryId, f.id))} data-testid="quotation-file-remove">Remove</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-red-700" role="alert" data-testid="quotation-file-error">{error}</p>}
    </section>
  );
};
