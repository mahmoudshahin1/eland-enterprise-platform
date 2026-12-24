import React, { useMemo } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { useNavigate } from 'react-router-dom';
import { Clock, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { UserIdentityText } from '../common/UserIdentityText';
import { computeStageSla } from '../../domain/stageTargets';
import { RequestCommentsPanel } from './RequestCommentsPanel';
import { RequestMessageTabs } from './RequestMessageTabs';
import { isTechnicalOfficeEngineerOnly } from '../../domain/technicalOfficeLanding';
import { useOrgMe } from './useOrgMe';
import { useTechnicalOfficeRequest } from './useTechnicalOfficeRequest';
import { TechnicalOfficeRequestHeader } from './TechnicalOfficeRequestHeader';
import { TechnicalOfficeKeyFacts } from './TechnicalOfficeKeyFacts';
import { TechnicalOfficeSection } from './TechnicalOfficeSection';
import { TechnicalOfficeLoading } from './TechnicalOfficeLoading';
import { TechnicalOfficeAssignControl } from './TechnicalOfficeAssignControl';
import { RequestHistoryList } from './RequestHistoryList';
import { RequestedParametersList } from './RequestedParametersList';
import { requestedParameters } from './designWorkbenchPresentation';
import { vipRequestBuildPath } from '../../domain/technicalOfficeTabs';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { liveTopics } from '../../domain/liveTopics';
import {
  canAnswerCustomerOnRequest,
  canAssignFromRow,
  isWithTechnicalOffice,
  requestPrimaryAction,
  technicalOfficeDeadline,
  technicalOfficeStateLabel,
} from './technicalOfficeWorkPresentation';

const REJECTABLE = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED'];

/**
 * Item 16: the request page the manager opens from the dashboard and the queue (S3). Header, key facts,
 * then Summary, Assignment, Approval and History; one primary action that follows the request's state,
 * and Reject, Chase, Escalate, Cancel and Resolve escalation in the "More actions" menu (with reasons).
 */
export const TechnicalOfficeRequestDetailS3: React.FC<{ requestId: string }> = ({ requestId }) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const orgMe = useOrgMe(jwtToken);
  const roleCodes = [...(currentUser?.roles || []), currentUser?.role || ''];
  const engineerOnly = isTechnicalOfficeEngineerOnly(roleCodes, orgMe);
  const canManage = !engineerOnly;
  const page = useTechnicalOfficeRequest(jwtToken, requestId, canManage);
  const { detail, request } = page;
  const params = useMemo(() => requestedParameters(request?.configuration), [request]);
  // Live refresh (item 8): this request changed (another engineer, the manager, Costing): reload it, not during an action.
  useLiveRefresh([liveTopics.request(requestId)], () => void page.load(), { enabled: Boolean(jwtToken && requestId), paused: page.busy });

  if (page.loading && !request) return <TechnicalOfficeLoading text="Loading the Technical Office request…" />;

  if (!request || !detail) {
    return <ErrorState title="This request could not be opened" message={page.error || 'Request not found.'} next="Go back to the dashboard and open it again." />;
  }

  const state = request.state;
  const open = isWithTechnicalOffice(state);
  const sla = computeStageSla(request.updatedAt, state);
  const primary = requestPrimaryAction({ state, holderUserId: request.holderUserId, canManage });
  // The cable is built on the VIP Custom Cables build page of the request's inquiry (items 20, 33).
  const openDesign = () => navigate(vipRequestBuildPath(request.id));
  const assignControl = (primaryStyle: boolean) => (
    <TechnicalOfficeAssignControl
      requestId={request.id}
      requestLabel={request.requestNumber}
      engineers={page.engineers}
      currentAssigneeId={request.holderUserId}
      busy={page.busy}
      primary={primaryStyle}
      compact={false}
      onAssign={(engineerId) => page.assign(engineerId)}
    />
  );

  const actions: ActionBarAction[] = [
    { id: 'assign', label: 'Assign', kind: 'primary', hidden: primary.kind !== 'assign', render: assignControl(true) },
    { id: 'approve', label: 'Approve & send to costing', kind: 'primary', hidden: primary.kind !== 'approve', onClick: () => page.transition('approve') },
    {
      id: 'submit',
      label: 'Submit for Tech Lead approval',
      kind: 'primary',
      hidden: primary.kind !== 'submit_for_approval',
      onClick: () => page.transition('mark_cable_created'),
    },
    { id: 'design', label: 'Open build page', inMenu: true, hidden: state === 'CABLE_CREATED', onClick: openDesign },
    {
      id: 'return',
      label: 'Return to engineer',
      inMenu: true,
      hidden: !(canManage && state === 'CABLE_CREATED'),
      reason: { label: 'Reason for returning to the engineer (English only)', confirmLabel: 'Return to engineer', onConfirm: (r) => page.transition('return_to_engineer', r) },
    },
    {
      id: 'reject',
      label: 'Reject',
      kind: 'danger',
      inMenu: true,
      hidden: !(canManage && REJECTABLE.includes(String(state))),
      reason: { label: 'Rejection reason (English only)', confirmLabel: 'Reject request', onConfirm: (r) => page.transition('reject', r) },
    },
    { id: 'chase', label: 'Chase', inMenu: true, hidden: !(canManage && open), onClick: () => page.chase() },
    {
      id: 'escalate',
      label: 'Escalate',
      inMenu: true,
      hidden: !(canManage && open),
      reason: { label: 'Escalation reason (English only)', confirmLabel: 'Escalate', onConfirm: (r) => page.escalate(r) },
    },
    {
      id: 'cancel',
      label: 'Cancel request',
      kind: 'danger',
      inMenu: true,
      hidden: !(canManage && open),
      reason: { label: 'Cancellation reason (English only)', confirmLabel: 'Cancel request', onConfirm: (r) => page.transition('cancel', r) },
    },
    {
      id: 'resolve',
      label: 'Resolve escalation',
      inMenu: true,
      hidden: !(canManage && open),
      reason: { label: 'Escalation resolution note (English only)', confirmLabel: 'Resolve escalation', onConfirm: (r) => page.resolveEscalation(r) },
    },
  ];

  return (
    <div className="space-y-4">
      <TechnicalOfficeRequestHeader
        requestNumber={request.requestNumber}
        inquiryNumber={request.inquiryNumber}
        inquiryVersion={request.inquiryVersion}
        customerName={request.customerName}
        state={state}
        sla={sla}
        assigneeName={request.holderName}
        badges={
          <button type="button" className="eq-btn2 px-2 py-1 text-[12px]" onClick={() => void page.load()} aria-label="Refresh this request">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          </button>
        }
      />
      <TechnicalOfficeKeyFacts
        facts={{
          description: request.description,
          lineNumber: request.lineNumber,
          requestedQuantity: request.requestedQuantity,
          requestedLengthMeters: request.requestedLengthMeters,
          sentByName: request.sentByName,
          sentAt: request.createdAt,
          deadline: technicalOfficeDeadline({ state, updatedAt: request.updatedAt, sla }),
        }}
      />
      <div className="eq-panel overflow-visible p-0">
        <ActionBar
          title={canManage ? 'Technical Office · next step' : 'Your next step'}
          status={technicalOfficeStateLabel(state).label}
          actions={actions}
          busy={page.busy}
          error={page.error}
          notice={page.notice}
          sticky={false}
          emptyText="Nothing is waiting for you on this request."
          testId="to-request-actions"
        />
      </div>

      <TechnicalOfficeSection title="Summary" testId="to-section-summary">
        <dl className="grid grid-cols-1 gap-3 text-[13px] md:grid-cols-3">
          <div>
            <dt className="text-[11px] uppercase text-[#3373b5]">Created cable material</dt>
            <dd className="font-semibold">{request.createdMaterialNumber || 'Not created yet'}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase text-[#3373b5]">Process</dt>
            <dd className="font-semibold">{request.processCode || 'STANDARD_WORKFLOW'}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase text-[#3373b5]">Last change</dt>
            <dd className="font-semibold">{request.lastReason || '—'}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <h3 className="eq-h2 mb-2">Requested parameters</h3>
          <RequestedParametersList params={params} description={request.description} />
        </div>
      </TechnicalOfficeSection>

      <TechnicalOfficeSection title="Assignment" testId="to-section-assignment">
        <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
          <div>
            <span className="block text-[11px] uppercase text-[#3373b5]">Assigned engineer</span>
            {request.holderName ? (
              <UserIdentityText fullName={request.holderName} role="TECHNICAL_OFFICE_ENGINEER" />
            ) : (
              <span className="eq-muted">Unassigned</span>
            )}
          </div>
          {canManage && canAssignFromRow(state) && primary.kind !== 'assign' && assignControl(false)}
        </div>
      </TechnicalOfficeSection>

      <TechnicalOfficeSection title="Approval" testId="to-section-approval">
        {state === 'CABLE_CREATED' ? (
          <p className="flex items-center gap-2 text-[13px] text-[#0050a2]">
            <Clock className="h-4 w-4 shrink-0" aria-hidden />
            <span>
              <strong>Submitted, waiting for Tech Lead approval.</strong> Technical content editing is suspended during approval; internal
              comments stay open.
            </span>
          </p>
        ) : (
          <p className="text-[13px] text-slate-600">
            {detail.timestamps.approvedAt
              ? `Approved on ${new Date(detail.timestamps.approvedAt).toLocaleString()}.`
              : 'Not submitted for approval yet. The engineer submits the design for Tech Lead approval when it is ready.'}
          </p>
        )}
      </TechnicalOfficeSection>

      <TechnicalOfficeSection title="History and messages" subtitle="Run history, internal comments and customer messages" defaultOpen={false} testId="to-section-history">
        <RequestHistoryList detail={detail} />
        <div className="mt-4">
          {canAnswerCustomerOnRequest(roleCodes) ? (
            <RequestMessageTabs requestId={request.id} token={jwtToken}>
              <RequestCommentsPanel requestId={request.id} token={jwtToken || ''} />
            </RequestMessageTabs>
          ) : (
            <RequestCommentsPanel requestId={request.id} token={jwtToken || ''} />
          )}
        </div>
      </TechnicalOfficeSection>
    </div>
  );
};
