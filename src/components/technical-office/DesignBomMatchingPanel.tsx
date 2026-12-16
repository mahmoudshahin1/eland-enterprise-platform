import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchRequestCableMatchesApi,
  fetchUploadedDesignBomsApi,
  linkRequestCableMatchApi,
  rejectRequestCableMatchApi,
  suggestRequestCableMatchesApi,
  uploadSingleTicketWorkbookApi,
  type RequestCableMatchDto,
  type UploadedCableRowDto,
} from '../../services/customCableRequestApiService';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';

const CHIP_STYLE: Record<UploadedCableRowDto['statusChip'], string> = {
  approved: 'bg-[#dcfce7] text-[#14532d]',
  matched: 'bg-[#dbeafe] text-[#1e3a8a]',
  pending: 'bg-[#fef3c7] text-[#78350f]',
  rejected: 'bg-[#fee2e2] text-[#7f1d1d]',
  unresolved: 'bg-[#f1f5f9] text-[#334155]',
};

/** Renders the per-ticket Option 1 Suggest/Link panel, Option 3 single-ticket upload, and Option 2 Start-from-match button. */
export function TicketMatchingPanel({
  token,
  requestId,
  canEdit,
  busy: parentBusy,
  matches: controlledMatches,
  onStartFromMatch,
  onNotice,
  onError,
  onUploaded,
}: {
  token: string;
  requestId: string;
  canEdit: boolean;
  busy?: boolean;
  /** Optional controlled matches list (used in component tests without live API). */
  matches?: RequestCableMatchDto[];
  onStartFromMatch: (prefill: CustomCableMatchPrefill) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onUploaded?: () => Promise<void> | void;
}) {
  const [matches, setMatches] = useState<RequestCableMatchDto[]>(controlledMatches ?? []);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    if (controlledMatches !== undefined) {
      setMatches(controlledMatches);
      return;
    }
    if (!token || !requestId) return setMatches([]);
    setLoading(true);
    try {
      setMatches(await fetchRequestCableMatchesApi(token, requestId));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load candidate matches.');
    } finally {
      setLoading(false);
    }
  }, [controlledMatches, onError, requestId, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const busy = Boolean(parentBusy || loading);

  const handleSuggest = async () => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const res = await suggestRequestCableMatchesApi(token, requestId, 10);
      setMatches(res.matches);
      onNotice(
        res.matches.length
          ? `Found ${res.matches.length} candidate cable match(es) scored against uploaded DesignBOMs.`
          : 'No matching uploaded DesignBOM candidates found yet.'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not score DesignBOM matches.');
    } finally {
      setLoading(false);
    }
  };

  const handleLink = async (matchId: string) => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const linked = await linkRequestCableMatchApi(token, requestId, matchId);
      setMatches((prev) =>
        prev.map((m) =>
          m.id === linked.id
            ? linked
            : m.status === 'LINKED'
              ? { ...m, status: 'SUGGESTED', linkedByUserId: null, linkedAt: null }
              : m
        )
      );
      onNotice(`Linked match ${linked.materialNumber || linked.id} to this inquiry line.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not link match.');
    } finally {
      setLoading(false);
    }
  };

  const handleReject = async (matchId: string) => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const rejected = await rejectRequestCableMatchApi(token, requestId, matchId);
      setMatches((prev) => prev.map((m) => (m.id === rejected.id ? rejected : m)));
      onNotice(`Dismissed candidate ${rejected.materialNumber || rejected.id}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not dismiss candidate.');
    } finally {
      setLoading(false);
    }
  };

  const handleSingleUpload = async (file: File) => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const res = await uploadSingleTicketWorkbookApi(token, requestId, file);
      const createdCount = res.promotedDesignBoms.length;
      if (res.linkedMatch) {
        setMatches((prev) => [res.linkedMatch!, ...prev.filter((m) => m.id !== res.linkedMatch!.id)]);
      } else {
        await refresh();
      }
      onNotice(
        `Uploaded ${file.name} (${res.detectedTypes.join(', ')}): promoted ${createdCount} DesignBOM candidate(s) into batch ${res.batch.batchNumber}. Review and send for TO Manager approval.`
      );
      await onUploaded?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Single-ticket upload failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="eq-card eq-panel-pad flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="eq-h2">Uploaded cable matches &amp; single-ticket import</h3>
          <p className="eq-muted text-[13px]">
            Match against promoted C2 DesignBOM uploads (Option 1), start a manual build from a match (Option 2), or upload a single-ticket workbook (Option 3).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={uploadRef}
            type="file"
            accept=".xlsx,.csv"
            aria-label="Single-ticket cable upload file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleSingleUpload(file);
            }}
          />
          {canEdit ? (
            <>
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => void handleSuggest()}>
                Suggest matches
              </button>
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => uploadRef.current?.click()}>
                Upload cable file (single ticket)
              </button>
            </>
          ) : null}
        </div>
      </div>

      {matches.length === 0 ? (
        <p className="eq-muted">No suggested or linked matches yet. Click &ldquo;Suggest matches&rdquo; to score uploaded cables or upload a single-ticket file.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {matches.map((m) => {
            const expanded = expandedId === m.id || m.status === 'LINKED';
            const mf = m.matchedFields;
            return (
              <div key={m.id} className="border border-[#ccdcec] p-3 flex flex-col gap-2 bg-[#fafcff]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold tabular-nums">{m.materialNumber || m.cableMasterMaterialNumber || '—'}</span>
                    <span className="text-[13px] text-slate-700">{m.designation || 'No designation'}</span>
                    <span className="eq-chip bg-[#eef4fa] text-[#002f60]">{m.status}</span>
                    {m.designBomStatus ? <span className="eq-chip bg-[#f1f5f9] text-[#334155]">DBOM: {m.designBomStatus}</span> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {m.matchPercent != null && mf ? (
                      <span className="eq-chip bg-[#dcfce7] text-[#14532d] tabular-nums">
                        {m.matchPercent}% match ({mf.agreedCount} agreed · {mf.differedCount} differed)
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="eq-btn3 text-[12px]"
                      onClick={() => setExpandedId((cur) => (cur === m.id ? null : m.id))}
                    >
                      {expanded ? 'Hide differences' : 'Explain differences'}
                    </button>
                  </div>
                </div>

                {expanded && mf && mf.rows.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="eq-table min-w-[520px]">
                      <thead>
                        <tr>
                          <th>Attribute</th>
                          <th>Requested</th>
                          <th>Candidate</th>
                          <th>Comparison</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mf.rows.map((row) => (
                          <tr key={row.label}>
                            <td>{row.label}</td>
                            <td>{row.design}</td>
                            <td>{row.nearest}</td>
                            <td>
                              <span className={`eq-chip ${row.same ? 'bg-[#dcfce7] text-[#14532d]' : 'bg-[#fef3c7] text-[#78350f]'}`}>
                                {row.same ? 'Match' : 'Differs'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {canEdit && m.status !== 'REJECTED' ? (
                  <div className="flex flex-wrap gap-2">
                    {m.status !== 'LINKED' ? (
                      <button type="button" className="eq-btn" disabled={busy} onClick={() => void handleLink(m.id)}>
                        Link match
                      </button>
                    ) : null}
                    {m.prefill ? (
                      <button type="button" className="eq-btn2" disabled={busy} onClick={() => onStartFromMatch(m.prefill!)}>
                        Start from this match
                      </button>
                    ) : null}
                    {m.status !== 'LINKED' ? (
                      <button type="button" className="eq-btn3" disabled={busy} onClick={() => void handleReject(m.id)}>
                        Dismiss
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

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
