import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  fetchNearestCableApi,
  getCustomCableDetailApi,
  listCustomCableWorkbench,
  transitionCustomCableRequestApi,
  type CustomCableDetailDto,
  type CustomCableRequestDto,
  type NearestCableDto,
} from '../../services/customCableRequestApiService';

/** Technical Office · Approval & release: designs waiting for the manager, compared with the nearest released cable. */
export function TeApprovalRelease({ requestId, onPick, onOpenDesign }: { requestId: string | null; onPick: (id: string) => void; onOpenDesign: (id: string) => void }) {
  const { jwtToken } = useAuth();
  const token = jwtToken || '';
  const [waiting, setWaiting] = useState<CustomCableRequestDto[] | null>(null);
  const [detail, setDetail] = useState<CustomCableDetailDto | null>(null);
  const [nearest, setNearest] = useState<NearestCableDto | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!token) return;
    try {
      const res = await listCustomCableWorkbench(token, 'technical_office');
      setWaiting(res.requests.filter((r) => r.state === 'CABLE_CREATED').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)));
    } catch (e) {
      setError((e as Error).message);
      setWaiting([]);
    }
  }, [token]);
  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setDetail(null);
    setNearest(null);
    setComment('');
    if (!token || !requestId) return;
    getCustomCableDetailApi(token, requestId).then(setDetail, (e) => setError((e as Error).message));
    fetchNearestCableApi(token, requestId).then(setNearest, () => setNearest(null));
  }, [token, requestId]);

  const act = async (action: 'approve' | 'return_to_engineer' | 'reject', label: string) => {
    if (!requestId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await transitionCustomCableRequestApi(token, requestId, action, comment.trim() || undefined);
      setNotice(label);
      setDetail(await getCustomCableDetailApi(token, requestId));
      await loadList();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const r = detail?.request;
  const differ = nearest?.rows.filter((x) => !x.same).length ?? 0;
  const pending = r?.state === 'CABLE_CREATED';

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-white border border-[#ccdcec] px-[22px] py-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="eq-h1">Approval &amp; release</h2>
          <p className="text-[14px]">Approve a new design to release it to the Cable Master and on to Costing.</p>
        </div>
        {r ? (
          <p className="text-[14px]">
            Designed by {detail?.engineer.name || 'engineer'} · {r.requestNumber}{' '}
            <span className={`eq-chip ${pending ? 'bg-[#fcddd7] text-black' : 'bg-[#eef4fa] text-[#002f60]'}`}>{pending ? 'Pending approval' : r.state.replace(/_/g, ' ').toLowerCase()}</span>
          </p>
        ) : null}
      </section>
      {error ? <div role="alert" className="border border-[#f05335] bg-[#fdeeea] px-3 py-2 text-[14px]">{error}</div> : null}
      {notice ? <div role="status" className="border border-[#99b9da] bg-[#eef4fa] px-3 py-2 text-[14px]">{notice}</div> : null}

      <section className="eq-card p-0 overflow-x-auto">
        <h3 className="eq-h2 px-4 pt-3">Waiting for approval</h3>
        <table className="eq-table min-w-[720px]">
          <thead><tr><th>Ticket</th><th>Cable</th><th>Engineer</th><th>Sent</th><th>Requester</th></tr></thead>
          <tbody>
            {!waiting ? (
              <tr><td colSpan={5} className="eq-muted">Loading…</td></tr>
            ) : waiting.length === 0 ? (
              <tr><td colSpan={5} className="eq-muted">No designs are waiting for approval.</td></tr>
            ) : (
              waiting.map((w) => (
                <tr key={w.id} className={`cursor-pointer ${w.id === requestId ? 'bg-[#eef4fa]' : ''}`} onClick={() => onPick(w.id)}>
                  <td className="font-semibold">{w.requestNumber}</td>
                  <td>{w.description}</td>
                  <td>{w.holderName || '—'}</td>
                  <td className="tabular-nums">{new Date(w.updatedAt).toLocaleString()}</td>
                  <td>{w.customerName || '—'}{w.inquiryNumber ? ` (${w.inquiryNumber})` : ''}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {r ? (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
          <section className="eq-card p-4 flex flex-col gap-2">
            <div className="flex flex-wrap justify-between gap-2">
              <h3 className="eq-h2">Compare with nearest cable in master</h3>
              <button type="button" className="eq-btn3" onClick={() => onOpenDesign(r.id)}>Open design</button>
            </div>
            {!nearest ? (
              <p className="eq-muted">Looking for the nearest released cable…</p>
            ) : !nearest.nearest ? (
              <p className="eq-muted">No released cable with the same voltage and conductor; this is a new construction.</p>
            ) : (
              <>
                <table className="eq-table">
                  <thead>
                    <tr><th>Item</th><th>New design ({nearest.design?.materialNumber})</th><th>{nearest.nearest.materialNumber} (released)</th><th /></tr>
                  </thead>
                  <tbody>
                    {nearest.rows.map((row) => (
                      <tr key={row.label} className={row.same ? '' : 'bg-[#fdeeea]'}>
                        <td>{row.label}</td>
                        <td className="font-semibold">{row.design}</td>
                        <td>{row.nearest}</td>
                        <td><span className={`eq-chip ${row.same ? 'bg-[#eef4fa] text-[#002f60]' : 'bg-[#f05335] text-black'}`}>{row.same ? 'Same' : 'Differs'}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[13px] text-[#3373b5]">
                  {differ === 0 ? 'No difference found: check whether the existing cable can be used instead.' : `${differ} item(s) differ from ${nearest.nearest.materialNumber}.`} Similarity {Math.round(nearest.nearest.score * 100)} %.
                </p>
              </>
            )}
          </section>
          <section className="eq-card p-4 flex flex-col gap-2.5" style={{ borderTop: '3px solid #f05335' }}>
            <h3 className="eq-h2">Approve &amp; release to Cable Master</h3>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[14px]">
              <dt>Material number</dt><dd className="m-0 font-semibold tabular-nums">{detail?.cable?.materialNumber || r.createdMaterialNumber || '—'}</dd>
              <dt>Item code</dt><dd className="m-0 tabular-nums">{detail?.cable?.itemCode || '—'}</dd>
              <dt>BOM lines</dt><dd className="m-0 tabular-nums">{detail?.bom.length ?? 0}</dd>
            </dl>
            <label className="eq-label">
              Comment (required to return or reject)
              <textarea className="eq-input min-h-[72px]" value={comment} onChange={(e) => setComment(e.target.value)} disabled={!pending} />
            </label>
            <button type="button" className="eq-btn" disabled={!pending || busy} onClick={() => void act('approve', 'Approved and released; Costing has it now.')}>Approve &amp; release</button>
            <button type="button" className="eq-btn2" disabled={!pending || busy || !comment.trim()} onClick={() => void act('return_to_engineer', 'Returned to the engineer with your comment.')}>Back to engineer with comments</button>
            <button type="button" className="eq-btn2 text-[#c62828] border-[#c62828]" disabled={!pending || busy || !comment.trim()} onClick={() => void act('reject', 'Ticket rejected; the requester is notified.')}>Reject ticket</button>
            <p className="eq-muted">Only the Technical Office manager or an administrator can approve, return or reject.</p>
          </section>
        </div>
      ) : null}
    </div>
  );
}
