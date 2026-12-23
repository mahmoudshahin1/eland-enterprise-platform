import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { HttpError } from '../../../api/httpClient';
import { cableImportApi, type CableImportBatchView, type CableImportRowView } from '../../../services/cableImportApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import { CableImportBatch } from './CableImportBatch';
import { CableImportChangeList } from './CableImportChangeList';
import type { TdsActions } from './CableImportRowTds';
import { CableImportUpload } from './CableImportUpload';
import { useTdsUploads } from './useTdsUploads';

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

  const uploads = useTdsUploads(token, load);
  const changeTds = (change: () => Promise<unknown>, fallback: string) =>
    void run(async () => {
      // Read again whatever the answer: a refusal usually means the screen is behind.
      try {
        await change();
      } finally {
        await load();
      }
    }, fallback);
  const tdsActions: TdsActions = {
    open: (batchId, tdsId) => void run(() => cableImportApi.openTds(token, batchId, tdsId), 'The PDF could not be opened.'),
    remove: (batchId, tdsId) => changeTds(() => cableImportApi.removeTds(token, batchId, tdsId), 'The file was not removed.'),
    match: (batchId, tdsId, rowId) => changeTds(() => cableImportApi.matchTds(token, batchId, tdsId, rowId), 'The file was not matched.'),
  };

  const decide = (b: CableImportBatchView, decision: 'APPROVE' | 'REJECT', reason: string, rowIds: string[], fingerprint?: string) =>
    run(async () => {
      const input = { decision, ...(reason ? { reason } : {}), ...(rowIds.length ? { rowIds } : {}) };
      const r = await cableImportApi.decide(token, b.id, input, fingerprint).catch(async (e: unknown) => {
        // Something changed under the screen: it is read again, and the server's words say why.
        if (e instanceof HttpError && e.status === 409) await load();
        throw e;
      });
      const tds = r.tdsFiles ? ` ${r.tdsFiles} TDS file${r.tdsFiles === 1 ? '' : 's'} ${decision === 'APPROVE' ? 'approved' : 'rejected'} with them.` : '';
      setNotice(
        (decision === 'APPROVE'
          ? `Approved: ${r.createdCables.length} new cable${r.createdCables.length === 1 ? '' : 's'} created${(r.versioned ?? []).length ? `, ${(r.versioned ?? []).length} existing cable${(r.versioned ?? []).length === 1 ? '' : 's'} got a new version` : ''}.`
          : `Rejected ${r.rejected} row${r.rejected === 1 ? '' : 's'}.`) + tds
      );
      await load();
    }, 'The decision was not saved.');

  return (
    <div className="space-y-4" data-testid="cable-import-page">
      <CableImportUpload
        token={token}
        busy={busy || uploads.running}
        error={error}
        notice={notice}
        onTemplate={() => void run(() => cableImportApi.downloadTemplate(token), 'The template could not be downloaded.')}
        onUpload={(send, then) =>
          run(async () => {
            const r = await send();
            then(r);
            setNotice(`${r.fileName}: ${r.rows} cable${r.rows === 1 ? '' : 's'} staged${r.existingMaterials ? ` (${r.existingMaterials} already in the Cable Master)` : ''}. ${r.managersNotified} Technical Office manager${r.managersNotified === 1 ? ' was' : 's were'} told.${r.readNotes?.length ? ` ${r.readNotes.join(' ')}` : ''}`);
            await load();
          }, 'The file was not uploaded.')
        }
        onPdfs={(batchId, files) => void uploads.send(batchId, files)}
      />

      <div className="space-y-3">
        <h3 className="font-bold text-[#002f60]">Approval queue</h3>
        {queue && queue.batches.length === 0 && <p className="text-[12px] text-slate-600">No import has been uploaded yet.</p>}
        {queue?.batches.map((b) => <CableImportBatch key={b.id} token={token} b={b} busy={busy || uploads.running} queueLoad={queueLoad} onDecide={decide} tdsActions={tdsActions} uploads={uploads} />)}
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
