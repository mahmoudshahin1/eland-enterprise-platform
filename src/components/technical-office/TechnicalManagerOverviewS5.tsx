import React, { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { TechnicalOfficeLoading } from './TechnicalOfficeLoading';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, RefreshCw, ShieldAlert, Check, Plus, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import {
  createDelegationApi,
  fetchDelegationsApi,
  fetchManagerOverviewDashboard,
  fetchSectionHeadDashboard,
  resolveEscalationApi,
  revokeDelegationApi,
} from '../../services/technicalOfficeV3ApiService';

export const TechnicalManagerOverviewS5: React.FC = () => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<any | null>(null);
  const [delegations, setDelegations] = useState<any[]>([]);
  const [engineers, setEngineers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [workOwnerUserId, setWorkOwnerUserId] = useState('');
  const [delegateUserId, setDelegateUserId] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const [mgrRes, delRes, s1Res] = await Promise.all([
        fetchManagerOverviewDashboard(jwtToken),
        fetchDelegationsApi(jwtToken, false),
        fetchSectionHeadDashboard(jwtToken).catch(() => ({ engineers: [] })),
      ]);
      setData(mgrRes);
      setDelegations(delRes.delegations || []);
      setEngineers(s1Res.engineers || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Technical Manager View.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResolveEscalation = async (reqId: string) => {
    const note = window.prompt('Enter escalation resolution note (English only):');
    if (!note || !note.trim()) return;
    setError(null);
    try {
      await resolveEscalationApi(jwtToken, reqId, 'UNBLOCKED', note.trim());
      setNotice('Escalation resolved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to resolve escalation.');
    }
  };

  const handleCreateAllOwnerDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workOwnerUserId || !delegateUserId || !reason.trim()) return;
    setError(null);
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    try {
      await createDelegationApi(jwtToken, {
        workOwnerUserId,
        delegateUserId,
        scopeType: 'ALL_OWNER_REQUESTS',
        startsAt: now.toISOString(),
        endsAt: nextWeek.toISOString(),
        reason: reason.trim(),
      });
      setWorkOwnerUserId('');
      setDelegateUserId('');
      setReason('');
      setNotice('Department-level all-owner delegation created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create delegation.');
    }
  };

  const handleRevoke = async (delId: string) => {
    const revokeReason = window.prompt('Reason for revoking delegation (English only):');
    if (!revokeReason || !revokeReason.trim()) return;
    setError(null);
    try {
      await revokeDelegationApi(jwtToken, delId, revokeReason.trim());
      setNotice('Delegation revoked.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke delegation.');
    }
  };

  if (loading && !data) {
    return <TechnicalOfficeLoading text="Loading Technical Manager View..." />;
  }

  return (
    <div className="space-y-5">
      {error && <ErrorState title="The manager view could not be loaded or updated" message={error} next="Reload the page to try again." />}
      {notice && <div className="border border-line bg-brand-surface px-4 py-2.5 text-[13px] text-brand-500">{notice}</div>}

      {/* Aggregate-only cross-department KPIs (zero Costing prices/margins, zero Assign controls) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <DashboardStatCard
          picture="team"
          subtitle="requests"
          label={`Technical Office (24h target) · Avg ${data?.departmentSummary?.technicalOffice?.avgAgeHours ?? 0}h`}
          value={data?.departmentSummary?.technicalOffice?.count ?? 0}
        />
        <DashboardStatCard
          picture="chart"
          subtitle="requests"
          label={`Costing Aggregate (48h target) · Avg ${data?.departmentSummary?.costing?.avgAgeHours ?? 0}h`}
          value={data?.departmentSummary?.costing?.count ?? 0}
        />
        <DashboardStatCard
          picture="folder"
          subtitle="requests"
          label={`Sales Stage Aggregate · Avg ${data?.departmentSummary?.sales?.avgAgeHours ?? 0}h`}
          value={data?.departmentSummary?.sales?.count ?? 0}
        />
      </div>

      <section className="eq-card p-0 overflow-hidden">
        <header className="border-b border-line px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-accent-700" aria-hidden />
            <h2 className="eq-h2">Open Escalations</h2>
          </div>
          <button type="button" className="eq-btn2" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
          </button>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="bg-brand-surface border-b border-line">
              <tr>
                <th className="px-3 py-2">Request</th>
                <th className="px-3 py-2">Customer</th>
                <th className="px-3 py-2">Cycle</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2">Escalated By</th>
                <th className="px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(data?.openEscalations || []).map((esc: any) => (
                <tr key={esc.id}>
                  <td className="px-3 py-2.5 font-semibold">
                    <button
                      type="button"
                      className="text-brand-500 hover:underline"
                      onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(esc.id)}`)}
                    >
                      {esc.requestNumber}
                    </button>
                  </td>
                  <td className="px-3 py-2.5">{safeCustomerDisplayName({ name: esc.customerName })}</td>
                  <td className="px-3 py-2.5 tabular-nums">#{esc.cycleNumber}</td>
                  <td className="px-3 py-2.5">{esc.escalationReason}</td>
                  <td className="px-3 py-2.5">{esc.escalatedBy?.fullName || 'Unknown'}</td>
                  <td className="px-3 py-2.5">
                    {esc.canResolveByCurrentActor ? (
                      <button type="button" className="eq-btn2 !border-transparent !bg-tint" onClick={() => void handleResolveEscalation(esc.id)}>
                        <Check className="h-4 w-4" aria-hidden /> Resolve
                      </button>
                    ) : (
                      <span className="text-[12px] eq-muted">Self-resolution blocked</span>
                    )}
                  </td>
                </tr>
              ))}
              {(data?.openEscalations || []).length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center eq-muted">No open escalations.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="eq-card eq-panel-pad space-y-4">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-brand-500" aria-hidden />
          <h2 className="eq-h2">All-Owner Delegations (B1 Policy)</h2>
        </div>
        <form onSubmit={handleCreateAllOwnerDelegation} className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            required
            value={workOwnerUserId}
            onChange={(e) => setWorkOwnerUserId(e.target.value)}
            className="border border-line px-3 py-1.5 text-[13px]"
          >
            <option value="">Work owner...</option>
            {engineers.map((eng) => <option key={eng.id} value={eng.id}>{eng.fullName}</option>)}
          </select>
          <select
            required
            value={delegateUserId}
            onChange={(e) => setDelegateUserId(e.target.value)}
            className="border border-line px-3 py-1.5 text-[13px]"
          >
            <option value="">Delegate to...</option>
            {engineers.filter((eng) => eng.id !== workOwnerUserId).map((eng) => <option key={eng.id} value={eng.id}>{eng.fullName}</option>)}
          </select>
          <input
            type="text"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Delegation reason (English)"
            className="border border-line px-3 py-1.5 text-[13px]"
          />
          <button type="submit" className="eq-btn"><Plus className="h-4 w-4" aria-hidden /> Create All-Owner Delegation</button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="bg-brand-surface border-b border-line">
              <tr>
                <th className="px-3 py-2">Work Owner</th>
                <th className="px-3 py-2">Delegate</th>
                <th className="px-3 py-2">Scope</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {delegations.map((d) => (
                <tr key={d.id}>
                  <td className="px-3 py-2">{d.workOwnerNameSnapshot}</td>
                  <td className="px-3 py-2">{d.delegateNameSnapshot}</td>
                  <td className="px-3 py-2">{d.scopeType}</td>
                  <td className="px-3 py-2">{d.isActive ? 'Active' : 'Inactive / Revoked'}</td>
                  <td className="px-3 py-2">{d.reason}</td>
                  <td className="px-3 py-2">
                    {d.isActive && (
                      <button type="button" className="eq-btn2" onClick={() => void handleRevoke(d.id)}>
                        <X className="h-4 w-4" aria-hidden /> Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {delegations.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-4 text-center eq-muted">No delegations recorded.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
