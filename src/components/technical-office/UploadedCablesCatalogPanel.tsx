import React, { useCallback, useEffect, useState } from 'react';
import { fetchUploadedDesignBomsApi, type UploadedCableRowDto } from '../../services/customCableRequestApiService';

const CHIP_STYLE: Record<UploadedCableRowDto['statusChip'], string> = {
  approved: 'bg-[#dcfce7] text-[#14532d]',
  matched: 'bg-[#dbeafe] text-[#1e3a8a]',
  pending: 'bg-[#fef3c7] text-[#78350f]',
  rejected: 'bg-[#fee2e2] text-[#7f1d1d]',
  unresolved: 'bg-[#f1f5f9] text-[#334155]',
};

/**
 * Uploaded Cables / Matching screen (T16 Requirement H) reachable from TeDesignWorkbench.
 * Backed by BOM:VIEW endpoint GET /api/custom-cable-requests/design-boms (never requires masterData).
 */
export function UploadedCablesCatalogPanel({
  token,
  initialRows,
  onOpenTicket,
  onError,
}: {
  token: string;
  /** Optional injected rows for unit/component tests. */
  initialRows?: UploadedCableRowDto[];
  onOpenTicket: (requestId: string) => void;
  onError: (msg: string) => void;
}) {
  const [rows, setRows] = useState<UploadedCableRowDto[]>(initialRows ?? []);
  const [total, setTotal] = useState(initialRows?.length ?? 0);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (initialRows !== undefined) {
      const needle = q.trim().toLowerCase();
      const filtered = initialRows.filter((r) => {
        if (status !== 'all') {
          if (status === 'unlinked' && (r.statusChip === 'matched' || r.statusChip === 'rejected')) return false;
          else if (status !== 'unlinked' && r.statusChip !== status) return false;
        }
        if (needle && !r.materialNumber.toLowerCase().includes(needle) && !(r.designation || '').toLowerCase().includes(needle)) {
          return false;
        }
        return true;
      });
      setRows(filtered);
      setTotal(filtered.length);
      return;
    }
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetchUploadedDesignBomsApi(token, { q, status, from, to, page, pageSize: 25 });
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load uploaded cables.');
    } finally {
      setLoading(false);
    }
  }, [from, initialRows, onError, page, q, status, to, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="eq-card eq-panel-pad flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="eq-h2">Uploaded Cables / DesignBOM Pool ({total})</h3>
          <p className="eq-muted text-[13px]">Browse C2 promoted candidate cables, check their approval/matching status, and jump to linked tickets.</p>
        </div>
        <div className="flex flex-wrap gap-2 items-end">
          <label className="eq-label">
            Search
            <input className="eq-input" placeholder="Material No. or designation…" value={q} onChange={(e) => { setPage(1); setQ(e.target.value); }} />
          </label>
          <label className="eq-label">
            Status
            <select className="eq-input" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
              <option value="all">All</option>
              <option value="unlinked">Unlinked candidates</option>
              <option value="pending">Pending suggestions</option>
              <option value="matched">Matched / Linked</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
          <label className="eq-label">
            From
            <input type="date" className="eq-input" value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} />
          </label>
          <label className="eq-label">
            To
            <input type="date" className="eq-input" value={to} onChange={(e) => { setPage(1); setTo(e.target.value); }} />
          </label>
        </div>
      </div>

      {loading ? (
        <p className="eq-muted">Loading uploaded cables…</p>
      ) : rows.length === 0 ? (
        <p className="eq-muted">No uploaded cables match the current filter.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="eq-table min-w-[760px]">
            <thead>
              <tr>
                <th>Material No.</th>
                <th>Designation</th>
                <th>Variant</th>
                <th>BOM items</th>
                <th>Status</th>
                <th>Used in inquiry / ticket</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="font-semibold tabular-nums">{row.materialNumber}</td>
                  <td>{row.designation || '—'}</td>
                  <td className="tabular-nums">{row.variant}</td>
                  <td className="tabular-nums">{row.itemCount}</td>
                  <td>
                    <span className={`eq-chip ${CHIP_STYLE[row.statusChip]}`}>{row.statusChip}</span>
                  </td>
                  <td>
                    {row.linkedInquiries.length === 0 ? (
                      <span className="eq-muted">Unlinked</span>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {row.linkedInquiries.map((inq) => (
                          <div key={inq.matchId} className="flex flex-wrap items-center gap-1.5 text-[12px]">
                            <span>{inq.inquiryNumber || inq.inquiryLineId}{inq.lineNumber != null ? ` L${inq.lineNumber}` : ''}</span>
                            {inq.customerName ? <span className="eq-muted">({inq.customerName})</span> : null}
                            <span className="eq-chip bg-[#eef4fa] text-[#002f60]">{inq.matchStatus}</span>
                            {inq.requestId ? (
                              <button type="button" className="eq-btn3 text-[12px]" onClick={() => onOpenTicket(inq.requestId!)}>
                                {inq.requestNumber || 'Open ticket'}
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
