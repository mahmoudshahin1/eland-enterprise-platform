import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, RefreshCw, Search } from 'lucide-react';
import { NavIcon } from '../layout/navIcons';
import { CableFace } from '../ui/art3d/CableFace';
import { useAuth } from '../../context/AuthContext';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import { listCustomCableWorkbench } from '../../services/customCableRequestApiService';
import { createDelegationApi, fetchSectionHeadDashboard } from '../../services/technicalOfficeV3ApiService';
import { UserIdentityText } from '../common/UserIdentityText';
import { ErrorState } from '../ui/ErrorState';
import { LoadingState } from '../ui/LoadingState';
import { TechnicalOfficeAssignControl, useAssignRequest } from './TechnicalOfficeAssignControl';
import { WorkStatusDot } from './TechnicalOfficeWorkTable';
import { canAssignFromRow, technicalOfficeStateLabel } from './technicalOfficeWorkPresentation';
import { groupVipRequests } from '../../domain/cableLibrary/vipCableGroups';
import { VipCableBuildPage } from './vip-cables/VipCableBuildPage';

/**
 * Technical Office · VIP Custom Cables (item 20, formerly the Dispatch Queue): the office's Eland custom cable
 * requests grouped by inquiry. A group opens one build page for the inquiry's cables; Assign and Delegate stay
 * on each request row.
 */
export const TechnicalOfficeDispatchQueueS2: React.FC = () => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [requests, setRequests] = useState<any[]>([]);
  const [engineers, setEngineers] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [delegateTarget, setDelegateTarget] = useState<{ reqId: string; ownerId: string } | null>(null);
  const [delegateUserId, setDelegateUserId] = useState('');
  const [delegateReason, setDelegateReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [buildGroup, setBuildGroup] = useState<string | null>(null);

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
      setError(e instanceof Error ? e.message : 'VIP custom cables could not be loaded.');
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
        String(r.holderName || '').toLowerCase().includes(q) ||
        String(r.inquiryNumber || '').toLowerCase().includes(q)
      );
    });
  }, [requests, query, stateFilter]);
  const groups = useMemo(() => groupVipRequests(filtered), [filtered]);

  // Item 12: the same Assign logic as the dashboard (S1) and the request page (S3).
  const assignment = useAssignRequest(jwtToken, load);

  // The banner always shows the outcome of the last action: every action clears both message channels.
  const clearMessages = () => {
    setError(null);
    setNotice(null);
    assignment.setError(null);
    assignment.setNotice(null);
  };

  const handleCreateSingleDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegateTarget || !delegateUserId || !delegateReason.trim()) return;
    clearMessages();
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

  if (buildGroup && jwtToken) {
    return (
      <VipCableBuildPage
        token={jwtToken}
        groupKey={buildGroup}
        onBack={() => {
          setBuildGroup(null);
          void load();
        }}
        onOpenRelease={(id) => navigate(`/internal/technical-office/requests/${encodeURIComponent(id)}`)}
      />
    );
  }

  return (
    <div className="space-y-4" data-testid="vip-custom-cables-queue">
      {/* Item 10.5: errors use the shared ErrorState and say what to do next. */}
      {(error || assignment.error) && (
        <ErrorState title="VIP assign could not be loaded or updated" message={error || assignment.error || ''} next="Press Refresh to try again." />
      )}
      {(notice || assignment.notice) && <div className="border border-line bg-brand-surface px-4 py-2.5 text-[13px] text-brand-500">{notice || assignment.notice}</div>}

      <div className="eq-card eq-panel-pad flex flex-wrap items-center justify-between gap-3">
        <h2 className="eq-h2 w-full">VIP assign</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted" aria-hidden />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search inquiry, request, customer, engineer..."
              aria-label="Search VIP custom cables"
              className="border border-line pl-8 pr-3 py-1.5 text-[13px] w-64"
            />
          </div>
          <select
            aria-label="Filter by state"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="rounded-btn border border-line-strong bg-white px-3.5 py-2 text-[14px] font-semibold"
          >
            <option value="ALL">All States ({requests.length})</option>
            {['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'].map((state) => (
              <option key={state} value={state}>
                {technicalOfficeStateLabel(state).label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="eq-btn2" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
        </button>
      </div>

      {delegateTarget && (
        <form onSubmit={handleCreateSingleDelegation} className="eq-card eq-panel-pad space-y-3 border-2 border-brand-500">
          <h3 className="eq-h2">Create Single-Request Delegation</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select
              required
              value={delegateUserId}
              onChange={(e) => setDelegateUserId(e.target.value)}
              className="border border-line px-3 py-1.5 text-[13px]"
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
              className="border border-line px-3 py-1.5 text-[13px]"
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
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && requests.length === 0 ? (
                <tr><td colSpan={6}><LoadingState inline text="Loading queue..." className="justify-center" /></td></tr>
              ) : groups.map((g) => (
                <React.Fragment key={g.key}>
                <tr className="bg-brand-surface" data-testid="vip-queue-group">
                  <td colSpan={5} className="font-semibold text-ink">
                    {g.inquiryNumber || 'No inquiry'} · {safeCustomerDisplayName({ name: g.customerName })}
                    <span className="eq-muted ml-2 font-normal">
                      {g.requests.length} cable{g.requests.length === 1 ? '' : 's'} · {g.openCount} to build · {g.waitingCount} waiting for approval
                    </span>
                  </td>
                  <td>
                    <button type="button" className="eq-btn2" onClick={() => setBuildGroup(g.key)} data-testid="vip-queue-open-build">
                      <NavIcon name="edit" className="h-[18px] w-[18px]" /> Open build page
                    </button>
                  </td>
                </tr>
                {g.requests.map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold">
                    <span className="flex items-center gap-3">
                    <CableFace description={r.description} />
                    <button
                      type="button"
                      className="text-brand-500 hover:underline"
                      onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(r.id)}`)}
                    >
                      {r.requestNumber}
                    </button>
                    </span>
                  </td>
                  <td>{safeCustomerDisplayName({ name: r.customerName })}</td>
                  <td className="max-w-xs truncate">{r.description}</td>
                  <td>
                    <WorkStatusDot tone={technicalOfficeStateLabel(r.state).tone} label={technicalOfficeStateLabel(r.state).label} />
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
                      {canAssignFromRow(r.state) && (
                        <TechnicalOfficeAssignControl
                          requestId={r.id}
                          requestLabel={r.requestNumber}
                          engineers={engineers}
                          currentAssigneeId={r.holderUserId}
                          busy={assignment.busyId === r.id}
                          onAssign={(engineerId) => { clearMessages(); return assignment.assign(r.id, engineerId, r.requestNumber); }}
                        />
                      )}
                      {r.holderUserId && r.state === 'TO_IN_REVIEW' && (
                        <button
                          type="button"
                          className="eq-btn2"
                          onClick={() => setDelegateTarget({ reqId: r.id, ownerId: r.holderUserId })}
                        >
                          <ChevronRight className="h-[18px] w-[18px] inline mr-1" aria-hidden /> Delegate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                ))}
                </React.Fragment>
              ))}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={6} className="text-center eq-muted">
                  {requests.length === 0
                    ? 'No VIP custom cables are waiting.'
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
