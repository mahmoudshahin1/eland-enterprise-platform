import React, { useCallback, useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type AdminRejectReason } from '../../services/quotationFlowApiService';

/**
 * Administration > Workflows: the controlled list of reasons a Technical Office manager picks when rejecting a
 * quotation. Add, rename, change the order, switch "needs a comment", deactivate or reactivate. Never delete: a
 * rejected quotation keeps the reason it was rejected with.
 */
export const WorkflowRejectReasonsAdmin: React.FC<{ token: string | null }> = ({ token }) => {
  const [reasons, setReasons] = useState<AdminRejectReason[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newNeedsComment, setNewNeedsComment] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      setReasons(await quotationFlowApi.allRejectReasons(token));
    } catch (err) {
      setError(flowErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (input: { code: string; label: string; requiresComment?: boolean; sortOrder?: number; isActive?: boolean }, done: string) => {
    if (!token) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await quotationFlowApi.saveRejectReason(token, input);
      setNotice(done);
      await load();
    } catch (err) {
      setError(flowErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const nextOrder = reasons.reduce((max, r) => Math.max(max, r.sortOrder), 0) + 10;

  return (
    <section className="bg-white border border-slate-200 p-4 space-y-3" data-testid="reject-reasons-admin">
      <div>
        <h2 className="font-extrabold text-sm">Reject reasons</h2>
        <p className="text-[11px] text-slate-500">The Technical Office manager picks one of these when rejecting a quotation. Reasons are never deleted: switch one off to stop offering it.</p>
      </div>
      {error && <div role="alert" className="border border-red-200 bg-red-50 text-red-800 px-3 py-2 text-xs font-semibold">{error}</div>}
      {notice && <div role="status" className="border border-green-200 bg-green-50 text-green-800 px-3 py-2 text-xs font-semibold">{notice}</div>}
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="text-[11px] uppercase text-slate-500">
            <th className="py-1">Reason</th>
            <th>Needs a comment</th>
            <th>Offered</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {reasons.map((r) => (
            <tr key={r.code} className="border-t border-slate-100" data-testid={`reject-reason-${r.code}`}>
              <td className="py-1.5">
                {editing === r.code ? (
                  <input className="eq-input w-full" aria-label={`New name for ${r.label}`} value={editLabel} onChange={(e) => setEditLabel(e.target.value)} />
                ) : (
                  <span className={r.isActive ? '' : 'text-slate-400 line-through'}>{r.label}</span>
                )}
                <span className="ml-2 text-[10px] text-slate-400">{r.code}</span>
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${r.label} needs a comment`}
                  checked={r.requiresComment}
                  disabled={busy}
                  onChange={(e) => void save({ code: r.code, label: r.label, requiresComment: e.target.checked }, `${r.label}: saved.`)}
                />
              </td>
              <td>{r.isActive ? 'Yes' : 'No'}</td>
              <td className="space-x-2 text-right">
                {editing === r.code ? (
                  <>
                    <button type="button" className="eq-btn" disabled={busy || !editLabel.trim()} onClick={() => void save({ code: r.code, label: editLabel.trim() }, 'Renamed.').then(() => setEditing(null))}>
                      Save name
                    </button>
                    <button type="button" className="eq-btn2" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="eq-btn2" disabled={busy} onClick={() => { setEditing(r.code); setEditLabel(r.label); }}>
                      Rename
                    </button>
                    <button type="button" className="eq-btn2" disabled={busy} onClick={() => void save({ code: r.code, label: r.label, isActive: !r.isActive }, r.isActive ? `${r.label} is switched off.` : `${r.label} is offered again.`)}>
                      {r.isActive ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
          {reasons.length === 0 && (
            <tr>
              <td colSpan={4} className="py-2 text-slate-500">{busy ? 'Loading…' : 'No reasons yet.'}</td>
            </tr>
          )}
        </tbody>
      </table>
      <form
        className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newCode.trim() || !newLabel.trim()) return;
          void save({ code: newCode, label: newLabel.trim(), requiresComment: newNeedsComment, sortOrder: nextOrder }, `${newLabel.trim()} added.`).then(() => {
            setNewCode('');
            setNewLabel('');
            setNewNeedsComment(false);
          });
        }}
      >
        <label className="text-[12px]">
          Code
          <input className="eq-input block" value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="CUSTOMER_WITHDREW" data-testid="reject-reason-new-code" />
        </label>
        <label className="text-[12px]">
          Reason
          <input className="eq-input block" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Customer withdrew" data-testid="reject-reason-new-label" />
        </label>
        <label className="flex items-center gap-1 text-[12px]">
          <input type="checkbox" checked={newNeedsComment} onChange={(e) => setNewNeedsComment(e.target.checked)} /> Needs a comment
        </label>
        <button type="submit" className="eq-btn" disabled={busy || !newCode.trim() || !newLabel.trim()} data-testid="reject-reason-add">
          Add reason
        </button>
      </form>
    </section>
  );
};
