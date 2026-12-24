import React, { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BellRing, CheckCircle2, Clock, RefreshCw, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { internalPathForTab } from '../../app/shellRoutes';
import { UserIdentityText } from '../common/UserIdentityText';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { chaseRequestApi, escalateRequestApi, fetchSectionHeadDashboard } from '../../services/technicalOfficeV3ApiService';
import { TechnicalOfficeWorkTable } from './TechnicalOfficeWorkTable';
import { TechnicalOfficeAssignControl, useAssignRequest } from './TechnicalOfficeAssignControl';
import { TechnicalOfficeSection } from './TechnicalOfficeSection';
import { TechnicalOfficeLoading } from './TechnicalOfficeLoading';
import { TechnicalOfficeRowMenu } from './TechnicalOfficeRowMenu';
import { SECTION_HEAD_ALL_SCOPE_LIMIT, canAssignFromRow, isWithTechnicalOffice, type TechnicalOfficeWorkItem } from './technicalOfficeWorkPresentation';

type Scope = 'all' | 'open';

/**
 * Item 12: the Technical Office manager's dashboard. Every inquiry sent to the office, newest first,
 * one row per inquiry with its requests nested under it; sender, sent time, status, SLA and assignee on
 * the row; Assign, Escalate and Chase on the row itself; a click on a row opens its details (S3).
 */
export const TechnicalOfficeDashboardS1: React.FC = () => {
  const { jwtToken, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<any | null>(null);
  const [scope, setScope] = useState<Scope>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      setData(await fetchSectionHeadDashboard(jwtToken, { scope }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Section Head Dashboard.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const assignment = useAssignRequest(jwtToken, load);

  // The banner always shows the outcome of the last action: every action clears both message channels.
  const clearMessages = () => {
    setError(null);
    setNotice(null);
    assignment.setError(null);
    assignment.setNotice(null);
  };

  const run = async (action: () => Promise<unknown>, done: string, failed: string) => {
    clearMessages();
    try {
      await action();
      setNotice(done);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : failed);
    }
  };

  const openRequest = (item: TechnicalOfficeWorkItem) => navigate(`/internal/technical-office/requests/${encodeURIComponent(item.id)}`);
  // The inquiry number opens the inquiry's own screen, for a user who may open inquiries.
  const openInquiry = hasPermission('salesQuotations')
    ? (inquiryId: string) => navigate(internalPathForTab('sales_quotations'), { state: { inquiryId } })
    : undefined;

  const renderActions = (item: TechnicalOfficeWorkItem) => (
    <div className="flex flex-wrap items-center gap-1.5" data-row-click="ignore">
      {canAssignFromRow(item.state) && (
        <TechnicalOfficeAssignControl
          requestId={item.id}
          requestLabel={item.requestNumber}
          engineers={data?.engineers || []}
          currentAssigneeId={item.assignedToUserId}
          busy={assignment.busyId === item.id}
          onAssign={(engineerId) => {
            clearMessages();
            return assignment.assign(item.id, engineerId, item.requestNumber);
          }}
        />
      )}
      <TechnicalOfficeRowMenu
        label={`More actions for ${item.requestNumber}`}
        items={[
          { id: 'open', label: 'Open details', onSelect: () => openRequest(item) },
          {
            id: 'chase',
            label: 'Chase',
            hidden: !isWithTechnicalOffice(item.state),
            onSelect: () => run(() => chaseRequestApi(jwtToken, item.id, 'Manual leadership chase reminder.'), 'Chase reminder recorded in request history.', 'Chase failed.'),
          },
          {
            id: 'escalate',
            label: 'Escalate',
            hidden: !isWithTechnicalOffice(item.state) || Boolean(item.escalatedAt && !item.escalationResolvedAt),
            reason: {
              label: 'Escalation reason (English only)',
              confirmLabel: 'Escalate',
              onConfirm: (reason) => run(() => escalateRequestApi(jwtToken, item.id, reason), 'Escalation opened.', 'Escalation failed.'),
            },
          },
        ]}
      />
    </div>
  );

  if (loading && !data) return <TechnicalOfficeLoading text="Loading the Technical Office dashboard…" />;

  const feedbackError = error || assignment.error;
  const feedbackNotice = notice || assignment.notice;

  return (
    <div className="space-y-5">
      {feedbackError && <ErrorState title="The Technical Office dashboard could not be loaded or updated" message={feedbackError} next="Press Refresh to try again." />}
      {feedbackNotice && !feedbackError && (
        <div role="status" className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">
          {feedbackNotice}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <DashboardStatCard icon={Users} label="Active TO Requests" value={data?.kpis?.activeToRequests ?? 0} />
        <DashboardStatCard icon={Clock} label="Unassigned Pool" value={data?.kpis?.unassignedPool ?? 0} />
        <DashboardStatCard icon={CheckCircle2} label="Awaiting Approval" value={data?.kpis?.awaitingApproval ?? 0} />
        <DashboardStatCard icon={AlertTriangle} label="SLA Breached (24h)" value={data?.kpis?.slaBreached ?? 0} />
        <DashboardStatCard icon={BellRing} label="Open Escalations" value={data?.kpis?.openEscalations ?? 0} />
      </div>

      <section className="eq-panel p-0 overflow-visible" aria-labelledby="to-inquiries-title">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ccdcec] px-4 py-3">
          <div>
            <h2 id="to-inquiries-title" className="eq-h2">
              Inquiries sent to the Technical Office
            </h2>
            <p className="text-[12px] text-[#3373b5]">Newest first. Click a row to open it; assign from the row.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Which inquiries" className="inline-flex border border-[#ccdcec]">
              {(['all', 'open'] as Scope[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={scope === s}
                  onClick={() => setScope(s)}
                  className={`px-3 py-1.5 text-[12px] font-semibold ${scope === s ? 'bg-[#0050a2] text-white' : 'bg-white text-[#0050a2]'}`}
                >
                  {s === 'all' ? 'All sent to the office' : 'With the office now'}
                </button>
              ))}
            </div>
            <button type="button" className="eq-btn2" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
            </button>
          </div>
        </header>
        <TechnicalOfficeWorkTable
          items={data?.requests || []}
          onOpenRequest={openRequest}
          onOpenInquiry={openInquiry}
          renderActions={renderActions}
          order="newest"
          caption="Inquiries sent to the Technical Office"
          emptyText={scope === 'all' ? 'No inquiry has been sent to the Technical Office yet.' : 'No requests are with the Technical Office now.'}
        />
        {scope === 'all' && (data?.requests?.length ?? 0) >= SECTION_HEAD_ALL_SCOPE_LIMIT && (
          <p role="note" data-testid="to-list-limit-note" className="border-t border-[#ccdcec] px-4 py-2 text-[12px] text-[#3373b5]">
            Showing the newest {SECTION_HEAD_ALL_SCOPE_LIMIT} requests. Older ones are not listed here; “With the office now” shows what is still open.
          </p>
        )}
      </section>

      <TechnicalOfficeSection title="Engineer workload" subtitle="Open requests per engineer · Technical Office stage target: 24 hours" defaultOpen={false}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(data?.engineers || []).map((eng: any) => (
            <div key={eng.id} className="border border-[#ccdcec] p-3 flex items-center justify-between gap-2">
              <UserIdentityText fullName={eng.fullName} role={eng.roleCode} jobTitle={eng.jobTitle} />
              <span className="px-2 py-1 text-[12px] font-bold bg-[#f4f8fc] border border-[#ccdcec] text-[#0050a2] tabular-nums">
                {eng.activeLoad} active
              </span>
            </div>
          ))}
        </div>
      </TechnicalOfficeSection>
    </div>
  );
};
