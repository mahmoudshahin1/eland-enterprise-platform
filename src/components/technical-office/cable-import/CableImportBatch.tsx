/** One uploaded file in the approval queue: its rows, what each would do, and (for who may) Approve and Reject. R13-9, R13-14.1. */
import { CableImportBomEdit, draftOf, type BomDraft } from './CableImportBomEdit';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cableImportApi, type CableBomEdit, type CableImportBatchView, type ImportCableDrumReview, type ImportDrumReview, type ImportRowReview } from '../../../services/cableImportApiService';
import { flowErrorMessage, quotationFlowLinks } from '../../../services/quotationFlowApiService';
import { cairoDateTime } from '../../../domain/cairoDateTime';
import { CableImportApproveTds } from './CableImportApproveTds';
import { CableImportChangeList } from './CableImportChangeList';
import { CableImportDecide, type ImportAmount } from './CableImportDecide';
import { CableImportDrums } from './CableImportDrums';
import { CableImportBatchTds } from './CableImportBatchTds';
import { CableImportRowTds, type TdsActions } from './CableImportRowTds';
import { CableImportRowReview } from './CableImportRowReview';
import { STATUS_LABEL, importCounts } from './cableImportLabels';
import type { TdsUploads } from './useTdsUploads';

/** A batch to decide with this many waiting rows or fewer opens with every waiting row's fields and BOM visible. */
const OPEN_ALL_UP_TO = 5;
const ROWS_PER_PAGE = 50;

interface Props {
  token: string;
  b: CableImportBatchView;
  busy: boolean;
  /** Counts the loads of the queue: the review is read again with each. */
  queueLoad: number;
  tdsActions: TdsActions;
  uploads: TdsUploads;
  onDecide: (b: CableImportBatchView, decision: 'APPROVE' | 'REJECT', reason: string, rowIds: string[], fingerprint?: string, edits?: CableBomEdit[]) => Promise<boolean>;
}

export const CableImportBatch: React.FC<Props> = ({ token, b, busy, queueLoad, tdsActions, uploads, onDecide }) => {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pendingRows = b.rows.filter((r) => r.status === 'PENDING_APPROVAL');
  const drums = b.drums ?? [];
  const lists = b.cableDrums ?? [];
  const pendingDrums = drums.filter((d) => d.status === 'PENDING_APPROVAL');
  const pendingLists = lists.filter((c) => c.status === 'PENDING_APPROVAL');
  // Everything that waits: cable rows, drum rows and cable drum lists, each picked by its own id.
  const pendingItems = [...pendingRows, ...pendingDrums, ...pendingLists];
  const amountOf = (keep: (id: string) => boolean): ImportAmount => ({
    cables: pendingRows.filter((r) => keep(r.id)).length, drums: pendingDrums.filter((d) => keep(d.id)).length, lists: pendingLists.filter((c) => keep(c.id)).length,
  });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Picks are kept across reloads; a picked row that somebody else decided meanwhile is left out.
  const stillWaiting = pendingItems.filter((r) => picked.has(r.id)).map((r) => r.id);
  const rowIds = stillWaiting.length ? stillWaiting : [...picked];
  // A small batch the viewer decides opens with its waiting rows visible; a larger one (or a batch only being read) opens row by row.
  const startOpen = () => new Set(b.canDecide && pendingItems.length <= OPEN_ALL_UP_TO ? pendingItems.map((r) => r.id) : []);
  const [open, setOpen] = useState<Set<string>>(startOpen);
  const [seen, setSeen] = useState<Set<string>>(startOpen);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(b.rows.length / ROWS_PER_PAGE));
  const pageNo = Math.min(page, pages - 1);
  const pageRows = b.rows.slice(pageNo * ROWS_PER_PAGE, (pageNo + 1) * ROWS_PER_PAGE);
  const allPageOpen = pageRows.every((r) => open.has(r.id));
  const [review, setReview] = useState<{ rows: Map<string, ImportRowReview>; drums: Map<string, ImportDrumReview>; lists: Map<string, ImportCableDrumReview>; fingerprint: string } | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  // Who may decide gets the review at once, whatever the size: Approve waits for it.
  const [reviewAsked, setReviewAsked] = useState(b.canDecide);
  const asked = useRef(0);
  const loadReview = useCallback(async () => {
    const mine = (asked.current += 1);
    setReview(null);
    setReviewError(null);
    try {
      const r = await cableImportApi.review(token, b.id);
      // Only the newest answer counts.
      if (mine === asked.current) {
        setReview({
          rows: new Map(r.rows.map((row) => [row.rowId, row])),
          drums: new Map((r.drums ?? []).map((d) => [d.rowId, d])),
          lists: new Map((r.cableDrums ?? []).map((c) => [c.id, c])),
          fingerprint: r.fingerprint,
        });
      }
    } catch (e) {
      if (mine === asked.current) setReviewError(flowErrorMessage(e, 'The fields and the BOM could not be loaded.'));
    }
  }, [token, b.id]);
  // Read again with every load of the queue: the cables or another batch may have changed them.
  useEffect(() => {
    if (reviewAsked) void loadReview();
  }, [reviewAsked, loadReview, queueLoad]);
  const show = (ids: Set<string>) => {
    setOpen(ids);
    setSeen((s) => new Set([...s, ...ids]));
    if (ids.size) setReviewAsked(true);
  };
  const toggleOpen = (id: string) => show(new Set(open.has(id) ? [...open].filter((x) => x !== id) : [...open, id]));
  const togglePage = () => {
    const onPage = new Set(pageRows.map((r) => r.id));
    show(new Set(allPageOpen ? [...open].filter((id) => !onPage.has(id)) : [...open, ...onPage]));
  };
  const showDrums = (opened: string[], closed: string[]) => show(new Set([...[...open].filter((x) => !closed.includes(x)), ...opened]));
  const hasDrums = drums.length > 0 || lists.length > 0;
  /** The BOMs being corrected, by row. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, BomDraft>>>({});
  const setDraft = (id: string, draft: BomDraft | null) => setDrafts((was) => { const { [id]: _gone, ...rest } = was; return draft ? { ...rest, [id]: draft } : rest; });
  const decide = (decision: 'APPROVE' | 'REJECT', reason: string) => {
    if (decision === 'REJECT') return onDecide(b, decision, reason, rowIds);
    const taken = pendingRows.filter((r) => drafts[r.id] && (!rowIds.length || rowIds.includes(r.id)));
    return onDecide(b, decision, reason, rowIds, review?.fingerprint, taken.map((r) => ({ rowId: r.id, weightKgKm: drafts[r.id].weight.trim(), lines: drafts[r.id].lines })));
  };
  const columns = b.canDecide ? 7 : 6;
  // A waiting row shows the files read with the review (what Approve takes), not those of the older queue list.
  const tdsOf = (r: CableImportBatchView['rows'][number]) => {
    const read = r.status === 'PENDING_APPROVAL' ? review?.rows.get(r.id) : undefined;
    const files = read ? (read.tds ?? []).map((t) => ({ id: t.id, fileName: t.fileName, status: 'PENDING_APPROVAL', uploadedByName: null })) : r.tds ?? [];
    return { files, unchecked: b.canDecide && r.status === 'PENDING_APPROVAL' && !read };
  };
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
      {b.quotation && (
        <p className="text-[12px] text-slate-600" data-testid="cable-import-quotation">
          Uploaded on quotation <a className="font-semibold text-[#0050a2] underline" href={quotationFlowLinks.technicalOffice(b.quotation.inquiryId)}>{b.quotation.inquiryNumber}</a> of {b.quotation.customerName}. The quotation goes on meanwhile.
        </p>
      )}
      {hasDrums && <p className="text-[12px] text-slate-600" data-testid="cable-import-counts">In this file: {importCounts(b.rows.length, drums.length, lists.length)}</p>}
      {b.decidedAt && (
        <p className="text-[12px] text-slate-600">
          {b.status === 'REJECTED' ? 'Rejected' : 'Decided'} by {b.decidedByName} · {cairoDateTime(b.decidedAt)}
          {b.decisionReason ? ` · Reason: ${b.decisionReason}` : ''}
        </p>
      )}
      {b.readNotes?.length ? (
        <ul className="m-0 list-disc pl-5 text-[12px] font-semibold text-[#003d7c]" data-testid="cable-import-read-notes">
          {b.readNotes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {b.rows.length > 0 && (
          <button type="button" className="text-[12px] text-[#0050a2] hover:underline" data-testid="cable-import-show-all" onClick={togglePage}>
            {allPageOpen ? 'Hide all' : 'Show all'}
          </button>
        )}
        {pages > 1 && (
          <span className="flex items-center gap-2 text-[12px]" data-testid="cable-import-pages">
            <button type="button" className="eq-btn3" data-testid="cable-import-previous" disabled={pageNo === 0} onClick={() => setPage(pageNo - 1)}>Previous</button>
            Rows {pageNo * ROWS_PER_PAGE + 1}-{pageNo * ROWS_PER_PAGE + pageRows.length} of {b.rows.length}
            <button type="button" className="eq-btn3" data-testid="cable-import-next" disabled={pageNo >= pages - 1} onClick={() => setPage(pageNo + 1)}>Next</button>
          </span>
        )}
        {reviewAsked && !review && !reviewError && <span className="text-[12px] text-slate-600">Loading the fields and the BOM…</span>}
        {reviewError && (
          <span className="flex items-center gap-2 text-[12px] text-red-700" role="alert" data-testid="cable-import-review-error">
            {reviewError}
            <button type="button" className="eq-btn3" data-testid="cable-import-review-retry" onClick={() => void loadReview()}>Retry</button>
          </span>
        )}
      </div>
      <CableImportBatchTds b={b} busy={busy} actions={tdsActions} uploads={uploads} />
      {b.rows.length > 0 && <div className="overflow-x-auto">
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
            {pageRows.map((r) => (
              <React.Fragment key={r.id}>
              <tr className="border-t border-[#ccdcec] align-top" data-testid="cable-import-row" data-material={r.materialNumber}>
                {b.canDecide && (
                  <td className="p-2">
                    {r.status === 'PENDING_APPROVAL' && <input type="checkbox" aria-label={`Pick ${r.materialNumber}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />}
                  </td>
                )}
                <td className="p-2">{r.sheetRow}</td>
                <td className="p-2 font-semibold">{r.materialNumber}{r.c2No ? <div className="font-normal text-slate-500">C2 {r.c2No}</div> : null}</td>
                <td className="p-2">
                  {r.designation}
                  {r.bomLines ? <div className="text-slate-500">{r.bomLines} BOM line{r.bomLines === 1 ? '' : 's'}</div> : null}
                  <CableImportRowTds batchId={b.id} {...tdsOf(r)} otherCables={b.canChangeTds ? pendingRows.filter((x) => x.id !== r.id) : []} canChange={Boolean(b.canChangeTds)} busy={busy} actions={tdsActions} />
                  <button type="button" className="mt-1 block text-[#0050a2] hover:underline" data-testid="cable-import-show" aria-expanded={open.has(r.id)} onClick={() => toggleOpen(r.id)}>
                    {open.has(r.id) ? 'Hide fields and BOM' : 'Show all fields and BOM'}
                  </button>
                </td>
                <td className="p-2">{r.existingMaterial ? 'Already a cable' : 'New cable'}</td>
                <td className="p-2"><CableImportChangeList row={r} /></td>
                <td className="p-2">{r.cannotApprove?.length ? <div className="font-semibold text-red-700" data-testid="cable-import-row-blocked">Cannot be approved (open the row to see why)</div> : null}{STATUS_LABEL[r.status] ?? r.status}{r.decisionReason && r.status === 'REJECTED' ? <div className="text-slate-500">{r.decisionReason}</div> : null}</td>
              </tr>
              {open.has(r.id) && review?.rows.get(r.id) && (
                <tr>
                  <td className="p-2" colSpan={columns}>
                    <CableImportRowReview review={review.rows.get(r.id)!} material={r.materialNumber} existing={r.existingMaterial} />
                    {b.canDecide && r.status === 'PENDING_APPROVAL' && review.rows.get(r.id)!.bom.length > 0 && (
                      drafts[r.id] ? (
                        <div className="mt-2"><CableImportBomEdit material={r.materialNumber} draft={drafts[r.id]} disabled={busy} onChange={(d) => setDraft(r.id, d)} onCancel={() => setDraft(r.id, null)} /></div>
                      ) : (
                        <button type="button" className="eq-btn2 mt-2" disabled={busy} data-testid={`bom-edit-open-${r.materialNumber}`} onClick={() => setDraft(r.id, draftOf(review.rows.get(r.id)!))}>Correct the BOM</button>
                      )
                    )}
                  </td>
                </tr>
              )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>}
      <CableImportDrums b={b} picked={picked} onPick={toggle} open={open} onShow={showDrums} drumReviews={review?.drums ?? null} listReviews={review?.lists ?? null} />
      {b.canDecide ? (
        <CableImportDecide
          busy={busy}
          reviewed={Boolean(review)}
          reviewFailed={Boolean(reviewError)}
          waiting={amountOf(() => true)}
          picked={amountOf((id) => rowIds.includes(id))}
          anyPicked={rowIds.length > 0}
          opened={pendingItems.filter((r) => seen.has(r.id)).length}
          openAllUpTo={OPEN_ALL_UP_TO}
          paged={pages > 1 || drums.length > ROWS_PER_PAGE || lists.length > ROWS_PER_PAGE}
          hasDrums={hasDrums}
          ofQuotation={Boolean(b.quotation)}
          onApprove={() => void decide('APPROVE', '').then((done) => { if (done) { setPicked(new Set()); setDrafts({}); } })}
          onReject={(reason) => decide('REJECT', reason).then(() => setPicked(new Set()))}
        >
          {review && <CableImportApproveTds rows={rowIds.length ? pendingRows.filter((r) => rowIds.includes(r.id)) : pendingRows} review={review.rows} />}
        </CableImportDecide>
      ) : (
        pendingItems.length > 0 && (
          <p className="text-[12px] text-slate-600" data-testid="cable-import-cannot-decide">
            {b.cannotDecide ?? 'Waiting for a Technical Office manager or Section Head.'}
          </p>
        )
      )}
    </section>
  );
};
