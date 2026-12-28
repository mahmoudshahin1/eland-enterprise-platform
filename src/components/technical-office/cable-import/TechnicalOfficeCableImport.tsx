import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { CableBomEdit } from '../../../services/cableImportApiService';
import { useAuth } from '../../../context/AuthContext';
import { HttpError } from '../../../api/httpClient';
import { cableImportApi, type CableImportBatchView, type CableImportRowView, type ImportedCablesBatch, type NotTakenCable, type QuotationCableWaiting } from '../../../services/cableImportApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import { cableLibraryApi } from '../../../services/cableLibraryApiService';
import { fileToBase64 } from '../../../services/rfqIntakeApiService';
import { CableImportBatch } from './CableImportBatch';
import { CableImportChangeList } from './CableImportChangeList';
import type { TdsActions } from './CableImportRowTds';
import { CablesFromQuotations, type BuiltCableActions } from './CablesFromQuotations';
import { ImportedCablesWaiting, type ImportedCableActions } from './ImportedCablesWaiting';
import { CableImportUpload, type CableImportFiles } from './CableImportUpload';
import { decidedSentence, queueWords, stagedSentence } from './cableImportLabels';
import { useTdsUploads } from './useTdsUploads';

/** New cables, and cables the import changes nothing on (their TDS): what "Upload and add to master" adds without a look at a difference. */
const addsWithoutLooking = (r: CableImportRowView) => r.status === 'PENDING_APPROVAL' && !r.cannotApprove?.length && (!r.existingMaterial || Object.keys(r.proposedChange ?? {}).length === 0);

/**
 * R13-9 (D6): the cable import. Every file at once (the cables are STAGED, usable nowhere), and the queue where a Technical Office manager or
 * Section Head adds them to the Cable Master or rejects them, their own uploads included. They may also add the new cables with the upload; a
 * change to a cable that is already there always waits in the queue, where the difference is shown. The cables built on quotations wait in the
 * same queue. The server checks the same rules again.
 */
export const TechnicalOfficeCableImport: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const [queue, setQueue] = useState<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[]; canAddToMaster?: boolean; quotationCables?: QuotationCableWaiting[]; importedCables?: ImportedCablesBatch[] } | null>(null);
  const [notTaken, setNotTaken] = useState<NotTakenCable[]>([]);
  /** The files of the last upload, to take from them the cables a person accepts. */
  const lastFiles = useRef<{ workbooks: File[]; pdfs: File[] }>({ workbooks: [], pdfs: [] });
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

  const decide = (b: CableImportBatchView, decision: 'APPROVE' | 'REJECT', reason: string, rowIds: string[], fingerprint?: string, edits?: CableBomEdit[]) =>
    run(async () => {
      const input = { decision, ...(reason ? { reason } : {}), ...(rowIds.length ? { rowIds } : {}), ...(edits?.length ? { edits } : {}) };
      const r = await cableImportApi.decide(token, b.id, input, fingerprint).catch(async (e: unknown) => {
        // Something changed under the screen: it is read again, and the server's words say why.
        if (e instanceof HttpError && e.status === 409) await load();
        throw e;
      });
      setNotice(decidedSentence(decision, r));
      await load();
    }, 'The decision was not saved.');

  /** The Excel files first (or, for PDFs alone, an import for their cables), then the PDFs one by one, then what is added at once. */
  const send = ({ workbooks, pdfs, addNow, acceptWeightOf }: CableImportFiles) =>
    run(async () => {
      if (!acceptWeightOf) lastFiles.current = { workbooks, pdfs };
      if (!acceptWeightOf) setNotTaken([]);
      const r = workbooks.length
        ? await cableImportApi.uploadFiles(token, await Promise.all(workbooks.map(async (f) => ({ fileName: f.name, contentBase64: await fileToBase64(f) }))), acceptWeightOf)
        : await cableImportApi.openTdsImport(token, pdfs.map((f) => f.name));
      setNotTaken((was) => (acceptWeightOf ? was.filter((n) => !acceptWeightOf.includes(n.materialNumber ?? '')) : r.notTaken ?? []));
      const told = `${r.managersNotified} Technical Office manager${r.managersNotified === 1 ? ' was' : 's were'} told.`;
      const staged = `${stagedSentence(r)}${addNow ? '' : ` ${told}`}${r.readNotes?.length ? ` ${r.readNotes.join(' ')}` : ''}`;
      setNotice(staged);
      const unnamed = new Set(workbooks.length ? [] : (r.notTaken ?? []).map((n) => n.fileName));
      const failed = await uploads.send(r.batchId, pdfs.filter((f) => !unnamed.has(f.name)));
      if (!addNow) {
        await load();
        return;
      }
      if (failed > 0) {
        await load();
        setNotice(`${staged} ${failed} PDF file${failed === 1 ? ' was' : 's were'} not sent, so nothing was added to the master yet. Send them again below, then approve.`);
        return;
      }
      const batch = (await cableImportApi.list(token)).batches.find((b) => b.id === r.batchId);
      const rows = (batch?.rows ?? []).filter(addsWithoutLooking);
      const waiting = (batch?.rows.length ?? 0) - rows.length;
      if (rows.length) {
        const { fingerprint } = await cableImportApi.review(token, r.batchId);
        const done = await cableImportApi.decide(token, r.batchId, { decision: 'APPROVE', rowIds: rows.map((x) => x.id) }, fingerprint);
        setNotice(`${decidedSentence('APPROVE', done)}${waiting ? ` ${waiting} cable${waiting === 1 ? ' waits' : 's wait'} below: look at ${waiting === 1 ? 'it' : 'them'} first.` : ''}`);
      } else setNotice(`${staged} Nothing was added at once: look at the changes below first.`);
      await load();
    }, 'The files were not uploaded.');

  const built = queue?.quotationCables ?? [];
  /** A cable built on a line: decided with what this screen shows of it; read again after a refusal, which usually means it changed. */
  const decideBuilt = (work: () => Promise<unknown>, done: string) =>
    run(async () => {
      try {
        await work();
        setNotice(done);
      } finally {
        await load();
      }
    }, 'The decision was not saved.');
  const seenOf = (c: QuotationCableWaiting) => ({ materialNumber: c.materialNumber, builtAt: c.builtAt, cableUpdatedAt: c.cableUpdatedAt });
  const builtActions: BuiltCableActions = {
    onAdd: (c) => decideBuilt(() => cableLibraryApi.approveNewCable(token, c.inquiryId, c.lineId, seenOf(c)), `Cable ${c.materialNumber} added to the Cable Master.`),
    onReturn: (c, reason) => decideBuilt(() => cableLibraryApi.returnNewCable(token, c.inquiryId, c.lineId, { ...seenOf(c), reason }), `Cable ${c.materialNumber} was returned to its engineer. The quotation goes on.`),
  };

  const imported = queue?.importedCables ?? [];
  const importedActions: ImportedCableActions = {
    readBom: (m) => cableImportApi.importedBom(token, m),
    onDecide: (b, decision, reason, materialNumbers) =>
      run(async () => {
        // Read again whatever the answer: a refusal usually means the list changed.
        try {
          const r = await cableImportApi.decideImported(token, b.batchId, { decision, ...(reason ? { reason } : {}), ...(materialNumbers.length ? { materialNumbers } : {}), fingerprint: b.fingerprint });
          setNotice(`${r.cables.length} imported cable${r.cables.length === 1 ? '' : 's'} ${decision === 'APPROVE' ? 'approved: ready for quotations and pricing' : 'rejected'}.`);
        } finally {
          await load();
        }
      }, 'The decision was not saved.'),
  };

  const acceptWeight = () => {
    const taken = notTaken.filter((n) => n.canAccept);
    const names = new Set(taken.flatMap((n) => n.fileName.split(', ')));
    const numbers = taken.map((n) => n.materialNumber!);
    const { workbooks, pdfs } = lastFiles.current;
    void send({ workbooks: workbooks.filter((f) => names.has(f.name)), pdfs: pdfs.filter((f) => numbers.some((n) => f.name.includes(n))), addNow: false, acceptWeightOf: numbers });
  };

  return (
    <div className="space-y-4" data-testid="cable-import-page">
      <CableImportUpload
        busy={busy || uploads.running}
        canAddToMaster={queue?.canAddToMaster === true}
        error={error}
        notice={notice}
        notTaken={notTaken}
        onAcceptWeight={acceptWeight}
        onTemplate={() => void run(() => cableImportApi.downloadTemplate(token), 'The template could not be downloaded.')}
        onSend={send}
      />

      <div className="space-y-3">
        <div>
          <h3 className="font-bold text-ink">Approval queue</h3>
          {queue && <p className="text-[12px] text-slate-600" data-testid="cable-queue-count">{queueWords(queue.batches, built, imported)}</p>}
        </div>
        {imported.length > 0 && <ImportedCablesWaiting batches={imported} busy={busy || uploads.running} actions={importedActions} />}
        {built.length > 0 && <CablesFromQuotations cables={built} busy={busy || uploads.running} actions={builtActions} />}
        {queue && queue.batches.length === 0 && built.length === 0 && imported.length === 0 && <p className="text-[12px] text-slate-600">No import has been uploaded yet.</p>}
        {queue?.batches.map((b) => <CableImportBatch key={b.id} token={token} b={b} busy={busy || uploads.running} queueLoad={queueLoad} onDecide={decide} tdsActions={tdsActions} uploads={uploads} />)}
      </div>

      {queue && queue.notAppliedChanges.length > 0 && (
        <section className="border border-line bg-white p-3 space-y-2" data-testid="cable-import-not-applied">
          <h3 className="font-bold text-ink">Approved changes still waiting to be applied</h3>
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
