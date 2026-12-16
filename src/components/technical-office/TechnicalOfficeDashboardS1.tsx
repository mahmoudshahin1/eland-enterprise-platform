import React, { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BellRing, CheckCircle2, Clock, RefreshCw, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UserIdentityText } from '../common/UserIdentityText';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import {
  chaseRequestApi,
  escalateRequestApi,
  fetchSectionHeadDashboard,
} from '../../services/technicalOfficeV3ApiService';
import { assignCustomCableRequestApi } from '../../services/customCableRequestApiService';

export const TechnicalOfficeDashboardS1: React.FC = () => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [assigneeByReq, setAssigneeByReq] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSectionHeadDashboard(jwtToken);
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Section Head Dashboard.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAssign = async (reqId: string) => {
    const assigneeUserId = assigneeByReq[reqId];
    if (!assigneeUserId) {
      setError('Select an engineer before assigning.');
      return;
    }
    setError(null);
    try {
      await assignCustomCableRequestApi(jwtToken, reqId, assigneeUserId);
      setNotice('Request assigned successfully.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Assignment failed.');
    }
  };

  const handleChase = async (reqId: string) => {
    setError(null);
    try {
      await chaseRequestApi(jwtToken, reqId, 'Manual leadership chase reminder.');
      setNotice('Chase reminder recorded in request history.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chase failed.');
    }
  };

  const handleEscalate = async (reqId: string) => {
    const reason = window.prompt('Enter escalation reason (English only):');
    if (!reason || !reason.trim()) return;
    setError(null);
    try {
      await escalateRequestApi(jwtToken, reqId, reason.trim());
      setNotice('Escalation opened.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Escalation failed.');
    }
  };

  if (loading && !data) {
    return <div className="eq-card eq-panel-pad text-[14px]">Loading Technical Office Dashboard...</div>;
  }

  return (
    <div className="space-y-5">
      {error && <ErrorState title="The Technical Office dashboard could not be loaded" message={error} next="Reload the page to try again." />}
      {notice && <div className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">{notice}</div>}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <DashboardStatCard icon={Users} label="Active TO Requests" value={data?.kpis?.activeToRequests ?? 0} />
        <DashboardStatCard icon={Clock} label="Unassigned Pool" value={data?.kpis?.unassignedPool ?? 0} />
        <DashboardStatCard icon={CheckCircle2} label="Awaiting Approval" value={data?.kpis?.awaitingApproval ?? 0} />
        <DashboardStatCard icon={AlertTriangle} label="SLA Breached (24h)" value={data?.kpis?.slaBreached ?? 0} />
        <DashboardStatCard icon={BellRing} label="Open Escalations" value={data?.kpis?.openEscalations ?? 0} />
      </div>

      <section className="eq-card p-0">
        <header className="border-b border-[#ccdcec] px-4 py-3 flex items-center justify-between">
          <div>
            <h2 className="eq-h2">Engineer Workload</h2>
            <p className="text-[12px] text-[#3373b5]">Technical Office stage target: 24 hours</p>
          </div>
          <button type="button" className="eq-btn2" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
          </button>
        </header>
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(data?.engineers || []).map((eng: any) => (
            <div key={eng.id} className="border border-[#ccdcec] p-3 flex items-center justify-between gap-2">
              <UserIdentityText fullName={eng.fullName} role={eng.roleCode} jobTitle={eng.jobTitle} />
              <span className="px-2 py-1 text-[12px] font-bold bg-[#f4f8fc] border border-[#ccdcec] text-[#0050a2] tabular-nums">
                {eng.activeLoad} active
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="eq-card p-0 overflow-hidden">
        <header className="border-b border-[#ccdcec] px-4 py-3">
          <h2 className="eq-h2">Active Technical Office Requests</h2>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="bg-[#f4f8fc] border-b border-[#ccdcec]">
              <tr>
                <th className="px-3 py-2">Request</th>
                <th className="px-3 py-2">Customer</th>
                <th className="px-3 py-2">Stage</th>
                <th className="px-3 py-2">SLA (24h)</th>
                <th className="px-3 py-2">Assignee</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e6eef7]">
              {(data?.requests || []).map((r: any) => (
                <tr key={r.id}>
                  <td className="px-3 py-2.5 font-semibold">
                    <button
                      type="button"
                      className="text-[#0050a2] hover:underline"
                      onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(r.id)}`)}
                    >
                      {r.requestNumber}
                    </button>
                  </td>
                  <td className="px-3 py-2.5">{safeCustomerDisplayName({ name: r.customerName })}</td>
                  <td className="px-3 py-2.5">{r.displayStatus}</td>
                  <td className="px-3 py-2.5 tabular-nums">
                    <span className={r.sla?.status === 'BREACHED' ? 'text-red-700 font-bold' : 'text-[#0050a2]'}>
                      {r.sla?.elapsedHours ?? 0}h / 24h ({r.sla?.status})
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {r.assignedToName ? (
                      <UserIdentityText fullName={r.assignedToName} role={r.assignedToRole} jobTitle={r.assignedToJobTitle} />
                    ) : (
                      <span className="eq-muted">Unassigned</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`Assign engineer for ${r.requestNumber}`}
                        className="border border-[#ccdcec] px-2 py-1 text-[12px]"
                        value={assigneeByReq[r.id] || ''}
                        onChange={(e) => setAssigneeByReq((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      >
                        <option value="">Assign to...</option>
                        {(data?.engineers || []).map((eng: any) => (
                          <option key={eng.id} value={eng.id}>{eng.fullName}</option>
                        ))}
                      </select>
                      <button type="button" className="eq-btn2 px-2 py-1 text-[12px]" onClick={() => void handleAssign(r.id)}>
                        Assign
                      </button>
                      <button type="button" className="eq-btn2 px-2 py-1 text-[12px]" onClick={() => void handleChase(r.id)}>
                        Chase
                      </button>
                      <button type="button" className="eq-btn2 px-2 py-1 text-[12px]" onClick={() => void handleEscalate(r.id)}>
                        Escalate
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {(data?.requests || []).length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center eq-muted">
                    No active Technical Office requests.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
