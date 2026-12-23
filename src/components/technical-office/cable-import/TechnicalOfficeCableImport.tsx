import React, { useCallback, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { HttpError } from '../../../api/httpClient';
import { fileToBase64 } from '../../../services/rfqIntakeApiService';
import { cableImportApi, type CableImportBatchView, type CableImportRowView } from '../../../services/cableImportApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import { CableImportBatch } from './CableImportBatch';
import { CableImportChangeList } from './CableImportChangeList';

/**
 * R13-9 (D6): the cable import. Download the Excel template, upload it filled in (the cables are STAGED, usable nowhere), and the queue where a
 * Technical Office manager approves or rejects them. The Approve and Reject buttons are shown only where the server says the viewer may decide:
 * not on their own upload, and not to anyone without the manager role. The server checks the same rules again.
 */
export const TechnicalOfficeCableImport: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const [queue, setQueue] = useState<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[] } | null>(null);
  const [queueLoad, setQueueLoad] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setQueue(await cableImportApi.list(token));
      setQueueLoad((n) => n + 1);
    } catch (e) {
      setError(flowErrorMessage(e, 'The import queue could not be loaded.'));
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  /** True when it went through; a refusal is shown and answers false. */
  const run = async (fn: () => Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const decide = (b: CableImportBatchView, decision: 'APPROVE' | 'REJECT', reason: string, rowIds: string[], fingerprint?: string) =>
    run(async () => {
      const input = { decision, ...(reason ? { reason } : {}), ...(rowIds.length ? { rowIds } : {}) };
      const r = await cableImportApi.decide(token, b.id, input, fingerprint).catch(async (e: unknown) => {
        // Something changed under the screen: it is read again, and the server's words say why.
        if (e instanceof HttpError && e.status === 409) await load();
        throw e;
      });
      setNotice(
        decision === 'APPROVE'
          ? `Approved: ${r.createdCables.length} new cable${r.createdCables.length === 1 ? '' : 's'} created${(r.versioned ?? []).length ? `, ${(r.versioned ?? []).length} existing cable${(r.versioned ?? []).length === 1 ? '' : 's'} got a new version` : ''}.`
          : `Rejected ${r.rejected} row${r.rejected === 1 ? '' : 's'}.`
      );
      await load();
    }, 'The decision was not saved.');

  return (
    <div className="space-y-4" data-testid="cable-import-page">
      <section className="border border-[#ccdcec] bg-white p-3 space-y-3">
        <h2 className="font-bold text-[#002f60]">Cable import</h2>
        <p className="text-[12px] text-slate-600">
          Download the template, fill it in from C2 and upload it. The cables are kept apart until a Technical Office manager other than you approves them: until then they are in no quotation, no costing and no search.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" data-testid="cable-import-template" onClick={() => void run(() => cableImportApi.downloadTemplate(token), 'The template could not be downloaded.')}>
            <Download className="h-3.5 w-3.5" /> Download template
          </button>
          <label className="eq-btn3 inline-flex cursor-pointer items-center gap-1">
            <input type="file" accept=".xlsx,.xlsm,.xls" className="sr-only" aria-label="Template file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            Choose file
          </label>
          <span className="text-[12px] text-slate-600">{file ? file.name : 'No file chosen'}</span>
          <button
            type="button"
            className="eq-btn2 inline-flex items-center gap-1"
            disabled={busy || !file}
            data-testid="cable-import-upload"
            onClick={() =>
              void run(async () => {
                const r = await cableImportApi.upload(token, { fileName: file!.name, contentBase64: await fileToBase64(file!) });
                setNotice(`${r.fileName}: ${r.rows} cable${r.rows === 1 ? '' : 's'} staged${r.existingMaterials ? ` (${r.existingMaterials} already in the Cable Master)` : ''}. ${r.managersNotified} Technical Office manager${r.managersNotified === 1 ? ' was' : 's were'} told.${r.readNotes?.length ? ` ${r.readNotes.join(' ')}` : ''}`);
                setFile(null);
                await load();
              }, 'The file was not uploaded.')
            }
          >
            <Upload className="h-3.5 w-3.5" /> Upload
          </button>
        </div>
        {error && <p className="text-[12px] text-red-700" role="alert" data-testid="cable-import-error">{error}</p>}
        {notice && <p className="text-[12px] text-[#003d7c]" role="status" data-testid="cable-import-notice">{notice}</p>}
      </section>

      <div className="space-y-3">
        <h3 className="font-bold text-[#002f60]">Approval queue</h3>
        {queue && queue.batches.length === 0 && <p className="text-[12px] text-slate-600">No import has been uploaded yet.</p>}
        {queue?.batches.map((b) => <CableImportBatch key={b.id} token={token} b={b} busy={busy} queueLoad={queueLoad} onDecide={decide} />)}
      </div>

      {queue && queue.notAppliedChanges.length > 0 && (
        <section className="border border-[#ccdcec] bg-white p-3 space-y-2" data-testid="cable-import-not-applied">
          <h3 className="font-bold text-[#002f60]">Approved changes still waiting to be applied</h3>
          <p className="text-[12px] text-slate-600">An existing cable is never overwritten: an approved change becomes a new version of the cable. These were approved before versions existed and are applied by the cable versions script.</p>
          <ul className="m-0 list-disc pl-5 text-[12px]">
            {queue.notAppliedChanges.map((r) => (
              <li key={r.id}>
                <span className="font-semibold">{r.materialNumber}</span>
                <CableImportChangeList row={r} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
