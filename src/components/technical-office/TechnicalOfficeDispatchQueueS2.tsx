import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, Search, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import {
  assignCustomCableRequestApi,
  listCustomCableWorkbench,
} from '../../services/customCableRequestApiService';
import { createDelegationApi, fetchSectionHeadDashboard } from '../../services/technicalOfficeV3ApiService';
import { UserIdentityText } from '../common/UserIdentityText';
import { ErrorState } from '../ui/ErrorState';
import { StatusBadge } from '../ui/Badge';

export const TechnicalOfficeDispatchQueueS2: React.FC = () => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [requests, setRequests] = useState<any[]>([]);
  const [engineers, setEngineers] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [assigneeByReq, setAssigneeByReq] = useState<Record<string, string>>({});
  const [delegateTarget, setDelegateTarget] = useState<{ reqId: string; ownerId: string } | null>(null);
  const [delegateUserId, setDelegateUserId] = useState('');
  const [delegateReason, setDelegateReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const [queueRes, dashRes] = await Promise.all([
        listCustomCableWorkbench(jwtToken, 'technical_office'),
        fetchSectionHeadDashboard(jwtToken).catch(() => ({ engineers: [] })),
      ]);
      setRequests(queueRes.requests || []);
      setEngineers(dashRes.engineers || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Dispatch Queue.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return requests.filter((r) => {
      if (stateFilter !== 'ALL' && r.state !== stateFilter) return false;
      if (!q) return true;
      return (
        String(r.requestNumber || '').toLowerCase().includes(q) ||
        String(r.customerName || '').toLowerCase().includes(q) ||
        String(r.description || '').toLowerCase().includes(q) ||
        String(r.holderName || '').toLowerCase().includes(q)
      );
    });
  }, [requests, query, stateFilter]);

  const handleAssign = async (reqId: string) => {
    const assigneeUserId = assigneeByReq[reqId];
    if (!assigneeUserId) {
      setError('Select an engineer to assign.');
      return;
    }
    setError(null);
    try {
      await assignCustomCableRequestApi(jwtToken, reqId, assigneeUserId);
      setNotice('Request assigned.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Assignment failed.');
    }
  };

  const handleCreateSingleDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegateTarget || !delegateUserId || !delegateReason.trim()) return;
    setError(null);
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    try {
      await createDelegationApi(jwtToken, {
        workOwnerUserId: delegateTarget.ownerId,
        delegateUserId,
        scopeType: 'SINGLE_REQUEST',
        scopedRequestId: delegateTarget.reqId,
        startsAt: now.toISOString(),
        endsAt: nextWeek.toISOString(),
        reason: delegateReason.trim(),
      });
      setDelegateTarget(null);
      setDelegateUserId('');
      setDelegateReason('');
      setNotice('Single-request delegation created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create delegation.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Item 10.5: errors use the shared ErrorState and say what to do next. */}
      {error && (
        <ErrorState title="The dispatch queue could not be loaded or updated" message={error} next="Press Refresh to try again." />
      )}
      {notice && <div className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">{notice}</div>}

      <div className="eq-card eq-panel-pad flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-[#3373b5]" aria-hidden />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search request, customer, assignee..."
              className="border border-[#ccdcec] pl-8 pr-3 py-1.5 text-[13px] w-64"
            />
          </div>
          <select
            aria-label="Filter by state"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="border border-[#ccdcec] px-2.5 py-1.5 text-[13px]"
          >
            <option value="ALL">All States ({requests.length})</option>
            <option value="SUBMITTED_TO_TO">Submitted</option>
            <option value="TO_IN_REVIEW">In review</option>
            <option value="CABLE_CREATED">Awaiting Tech Lead approval</option>
            <option value="RETURNED_TO_TO">Returned from Costing</option>
          </select>
        </div>
        <button type="button" className="eq-btn2" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
        </button>
      </div>

      {delegateTarget && (
        <form onSubmit={handleCreateSingleDelegation} className="eq-card eq-panel-pad space-y-3 border-2 border-[#0050a2]">
          <h3 className="eq-h2">Create Single-Request Delegation</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select
              required
              value={delegateUserId}
              onChange={(e) => setDelegateUserId(e.target.value)}
              className="border border-[#ccdcec] px-3 py-1.5 text-[13px]"
            >
              <option value="">Select delegate engineer...</option>
              {engineers
                .filter((eng) => eng.id !== delegateTarget.ownerId)
                .map((eng) => (
                  <option key={eng.id} value={eng.id}>{eng.fullName}</option>
                ))}
            </select>
            <input
              type="text"
              required
              value={delegateReason}
              onChange={(e) => setDelegateReason(e.target.value)}
              placeholder="Reason for delegation (English only)"
              className="border border-[#ccdcec] px-3 py-1.5 text-[13px]"
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className="eq-btn">Confirm Delegation</button>
            <button type="button" className="eq-btn2" onClick={() => setDelegateTarget(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="eq-card p-0 overflow-hidden">
        <div className="overflow-x-auto">
          {/* Item 9.5: the shared calm table. */}
          <table className="eq-table">
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col">Customer</th>
                <th scope="col">Description</th>
                <th scope="col">State</th>
                <th scope="col">Assigned Engineer</th>
                <th scope="col">Dispatch Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && requests.length === 0 ? (
                <tr><td colSpan={6} className="text-center">Loading queue...</td></tr>
              ) : filtered.map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold">
                    <button
                      type="button"
                      className="text-[#0050a2] hover:underline"
                      onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(r.id)}`)}
                    >
                      {r.requestNumber}
                    </button>
                  </td>
                  <td>{safeCustomerDisplayName({ name: r.customerName })}</td>
                  <td className="max-w-xs truncate">{r.description}</td>
                  <td>
                    <StatusBadge status={r.state} label={r.state} dot />
                  </td>
                  <td>
                    {r.holderName ? (
                      <UserIdentityText fullName={r.holderName} role="TECHNICAL_OFFICE_ENGINEER" />
                    ) : (
                      <span className="eq-muted">Unassigned</span>
                    )}
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'RETURNED_TO_TO'].includes(r.state) && (
                        <>
                          <select
                            aria-label={`Assignee for ${r.requestNumber}`}
                            className="border border-[#ccdcec] px-2 py-1 text-[12px]"
                            value={assigneeByReq[r.id] || ''}
                            onChange={(e) => setAssigneeByReq((prev) => ({ ...prev, [r.id]: e.target.value }))}
                          >
                            <option value="">Select engineer...</option>
                            {engineers.map((eng) => (
                              <option key={eng.id} value={eng.id}>{eng.fullName}</option>
                            ))}
                          </select>
                          <button type="button" className="eq-btn2 px-2 py-1 text-[12px]" onClick={() => void handleAssign(r.id)}>
                            Assign
                          </button>
                        </>
                      )}
                      {r.holderUserId && r.state === 'TO_IN_REVIEW' && (
                        <button
                          type="button"
                          className="eq-btn2 px-2 py-1 text-[12px]"
                          onClick={() => setDelegateTarget({ reqId: r.id, ownerId: r.holderUserId })}
                        >
                          <UserPlus className="h-3 w-3 inline mr-1" aria-hidden /> Delegate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={6} className="text-center eq-muted">
                  {requests.length === 0
                    ? 'No requests are waiting for dispatch.'
                    : 'No requests match. Clear the search or choose All States.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
