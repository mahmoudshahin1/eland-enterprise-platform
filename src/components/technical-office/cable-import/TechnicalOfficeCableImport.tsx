import React, { useCallback, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { fileToBase64 } from '../../../services/rfqIntakeApiService';
import { cableImportApi, type CableImportBatchView, type CableImportRowView } from '../../../services/cableImportApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import { cairoDateTime } from '../../../domain/cairoDateTime';

const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  APPROVED_APPLIED: 'Approved: applied (new cable or new cable version)',
  APPROVED_NOT_APPLIED: 'Approved: waiting to be applied as a new cable version',
};

const fieldNames: Record<string, string> = { description: 'Designation', family: 'Family', voltage: 'Voltage', conductor: 'Conductor', conductorSize: 'Size', cores: 'Cores', insulation: 'Insulation', screen: 'Screen', armour: 'Armour', sheath: 'Sheath', standard: 'Standard', diameter: 'Outer diameter', weight: 'Weight' };

const ChangeList: React.FC<{ row: CableImportRowView }> = ({ row }) =>
  row.proposedChange && Object.keys(row.proposedChange).length > 0 ? (
    <ul className="m-0 list-disc pl-4">
      {Object.entries(row.proposedChange).map(([field, c]) => (
        <li key={field}>
          {fieldNames[field] ?? field}: {c.from || '—'} → {c.to}
        </li>
      ))}
    </ul>
  ) : (
    <span className="text-slate-500">{row.existingMaterial ? 'The file changes nothing on it.' : '—'}</span>
  );

const Batch: React.FC<{ b: CableImportBatchView; busy: boolean; onDecide: (b: CableImportBatchView, decision: 'APPROVE' | 'REJECT', reason: string, rowIds: string[]) => Promise<void> }> = ({ b, busy, onDecide }) => {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const pendingRows = b.rows.filter((r) => r.status === 'PENDING_APPROVAL');
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const rowIds = picked.size ? [...picked] : [];
  return (
    <section className="border border-[#ccdcec] bg-white p-3 space-y-2" data-testid="cable-import-batch" data-batch={b.id} data-status={b.status}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-semibold">{b.fileName}</span>
          <span className="ml-2 text-[12px] text-slate-600">
            uploaded by {b.uploadedByYou ? 'you' : b.uploadedByName ?? 'a Technical Office user'} · {cairoDateTime(b.createdAt)}
          </span>
        </div>
        <span className="border border-[#ccdcec] px-2 py-0.5 text-[12px] font-semibold" data-testid="cable-import-status">{STATUS_LABEL[b.status] ?? b.status}</span>
      </div>
      {b.decidedAt && (
        <p className="text-[12px] text-slate-600">
          {b.status === 'REJECTED' ? 'Rejected' : 'Decided'} by {b.decidedByName} · {cairoDateTime(b.decidedAt)}
          {b.decisionReason ? ` · Reason: ${b.decisionReason}` : ''}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="bg-[#eef4fa] text-left uppercase tracking-wide text-[#003d7c]">
              {b.canDecide && <th className="p-2">Pick</th>}
              <th className="p-2">Row</th>
              <th className="p-2">Material no.</th>
              <th className="p-2">Designation</th>
              <th className="p-2">Is it new?</th>
              <th className="p-2">What changes</th>
              <th className="p-2">State</th>
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r) => (
              <tr key={r.id} className="border-t border-[#ccdcec] align-top" data-testid="cable-import-row" data-material={r.materialNumber}>
                {b.canDecide && (
                  <td className="p-2">
                    {r.status === 'PENDING_APPROVAL' && <input type="checkbox" aria-label={`Pick ${r.materialNumber}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />}
                  </td>
                )}
                <td className="p-2">{r.sheetRow}</td>
                <td className="p-2 font-semibold">{r.materialNumber}{r.c2No ? <div className="font-normal text-slate-500">C2 {r.c2No}</div> : null}</td>
                <td className="p-2">{r.designation}{r.bomLines ? <div className="text-slate-500">{r.bomLines} BOM line{r.bomLines === 1 ? '' : 's'}</div> : null}</td>
                <td className="p-2">{r.existingMaterial ? 'Already a cable' : 'New cable'}</td>
                <td className="p-2"><ChangeList row={r} /></td>
                <td className="p-2">{STATUS_LABEL[r.status] ?? r.status}{r.decisionReason && r.status === 'REJECTED' ? <div className="text-slate-500">{r.decisionReason}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {b.canDecide ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="eq-btn2" disabled={busy} data-testid="cable-import-approve" onClick={() => void onDecide(b, 'APPROVE', '', rowIds)}>
              {rowIds.length ? `Approve the ${rowIds.length} picked` : `Approve all ${pendingRows.length}`}
            </button>
            {!rejecting && (
              <button type="button" className="eq-btn3" disabled={busy} data-testid="cable-import-reject" onClick={() => setRejecting(true)}>
                {rowIds.length ? `Reject the ${rowIds.length} picked` : `Reject all ${pendingRows.length}`}
              </button>
            )}
          </div>
          {rejecting && (
            <div className="space-y-1" data-testid="cable-import-reject-form">
              <label className="block text-[12px] font-semibold">
                Why do you reject it? (needed, in English)
                <textarea className="eq-input mt-1" rows={2} aria-label="Reason for rejecting" value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <div className="flex gap-2">
                <button type="button" className="eq-btn2" disabled={busy || !reason.trim()} data-testid="cable-import-reject-confirm" onClick={() => void onDecide(b, 'REJECT', reason.trim(), rowIds).then(() => { setRejecting(false); setReason(''); setPicked(new Set()); })}>
                  Reject
                </button>
                <button type="button" className="eq-btn3" onClick={() => { setRejecting(false); setReason(''); }}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        pendingRows.length > 0 && (
          <p className="text-[12px] text-slate-600" data-testid="cable-import-cannot-decide">
            {b.uploadedByYou ? 'You uploaded this file, so another Technical Office manager approves or rejects it.' : b.cannotDecideBecause ?? 'Waiting for a Technical Office manager.'}
          </p>
        )
      )}
    </section>
  );
};

/**
 * R13-9 (D6): the cable import. Download the Excel template, upload it filled in (the cables are STAGED, usable nowhere), and the queue where a
 * Technical Office manager approves or rejects them. The Approve and Reject buttons are shown only where the server says the viewer may decide:
 * not on their own upload, and not to anyone without the manager role. The server checks the same rules again.
 */
export const TechnicalOfficeCableImport: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const [queue, setQueue] = useState<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[] } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setQueue(await cableImportApi.list(token));
    } catch (e) {
      setError(flowErrorMessage(e, 'The import queue could not be loaded.'));
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  const decide = (b: CableImportBatchView, decision: 'APPROVE' | 'REJECT', reason: string, rowIds: string[]) =>
    run(async () => {
      const r = await cableImportApi.decide(token, b.id, { decision, ...(reason ? { reason } : {}), ...(rowIds.length ? { rowIds } : {}) });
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
                setNotice(`${r.fileName}: ${r.rows} cable${r.rows === 1 ? '' : 's'} staged${r.existingMaterials ? ` (${r.existingMaterials} already in the Cable Master)` : ''}. ${r.managersNotified} Technical Office manager${r.managersNotified === 1 ? ' was' : 's were'} told.`);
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
        {queue?.batches.map((b) => <Batch key={b.id} b={b} busy={busy} onDecide={decide} />)}
      </div>

      {queue && queue.notAppliedChanges.length > 0 && (
        <section className="border border-[#ccdcec] bg-white p-3 space-y-2" data-testid="cable-import-not-applied">
          <h3 className="font-bold text-[#002f60]">Approved changes still waiting to be applied</h3>
          <p className="text-[12px] text-slate-600">An existing cable is never overwritten: an approved change becomes a new version of the cable. These were approved before versions existed and are applied by the cable versions script.</p>
          <ul className="m-0 list-disc pl-5 text-[12px]">
            {queue.notAppliedChanges.map((r) => (
              <li key={r.id}>
                <span className="font-semibold">{r.materialNumber}</span>
                <ChangeList row={r} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
