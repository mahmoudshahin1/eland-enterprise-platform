import React, { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert, Wrench } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getCustomCableDetailApi, transitionCustomCableRequestApi } from '../../services/customCableRequestApiService';
import { chaseRequestApi, escalateRequestApi, resolveEscalationApi } from '../../services/technicalOfficeV3ApiService';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import { UserIdentityText } from '../common/UserIdentityText';
import { RequestCommentsPanel } from './RequestCommentsPanel';
import { isTechnicalOfficeEngineerOnly } from '../../domain/technicalOfficeLanding';
import { useOrgMe } from './useOrgMe';

export const TechnicalOfficeRequestDetailS3: React.FC<{ requestId: string }> = ({ requestId }) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const orgMe = useOrgMe(jwtToken);
  const roleCodes = [...(currentUser?.roles || []), currentUser?.role || ''];
  const engineerOnly = isTechnicalOfficeEngineerOnly(roleCodes, orgMe);

  const [request, setRequest] = useState<any | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken || !requestId) return;
    setLoading(true);
    setError(null);
    try {
      const detailRes = await getCustomCableDetailApi(jwtToken, requestId);
      setRequest(detailRes.request);
      setDetail(detailRes);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request not found or inaccessible.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAction = async (
    action: 'mark_cable_created' | 'approve' | 'return_to_engineer' | 'reject' | 'cancel',
    promptLabel?: string
  ) => {
    let reason: string | undefined;
    if (promptLabel) {
      const entered = window.prompt(promptLabel);
      if (!entered || !entered.trim()) return;
      reason = entered.trim();
    }
    setError(null);
    try {
      await transitionCustomCableRequestApi(jwtToken || '', requestId, action, reason);
      setNotice(`Action ${action} completed.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Action ${action} failed.`);
    }
  };

  const handleEscalate = async () => {
    const reason = window.prompt('Enter escalation reason (English only):');
    if (!reason || !reason.trim()) return;
    setError(null);
    try {
      await escalateRequestApi(jwtToken, requestId, reason.trim());
      setNotice('Escalation opened.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Escalation failed.');
    }
  };

  const handleResolveEscalation = async () => {
    const note = window.prompt('Enter escalation resolution note (English only):');
    if (!note || !note.trim()) return;
    setError(null);
    try {
      await resolveEscalationApi(jwtToken, requestId, 'UNBLOCKED', note.trim());
      setNotice('Escalation resolved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Escalation resolution failed.');
    }
  };

  if (loading && !request) {
    return <div className="eq-card eq-panel-pad text-[14px]">Loading Technical Office Request...</div>;
  }

  if (!request) {
    return (
      <div className="eq-card eq-panel-pad space-y-2">
        <p className="text-red-700 font-semibold">{error || 'Request not found.'}</p>
      </div>
    );
  }

  const isSubmittedForApproval = request.state === 'CABLE_CREATED';

  return (
    <div className="space-y-5">
      {error && <ErrorState title="This request could not be loaded or updated" message={error} next="Reload the page to try again." />}
      {notice && <div className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">{notice}</div>}

      <section className="eq-card eq-panel-pad space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="block text-[12px] tracking-[0.14em] uppercase text-[#3373b5]">
              TECHNICAL OFFICE · REQUEST DETAIL (S3)
            </span>
            <h1 className="eq-h1 mt-1">{request.requestNumber}</h1>
            <p className="text-[14px] text-black mt-1">
              Customer: {safeCustomerDisplayName({ name: request.customerName })} · State: <strong>{request.state}</strong>
            </p>
            <p className="text-[13px] eq-muted mt-1">{request.description}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="eq-btn2" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
            </button>
            {!isSubmittedForApproval && (
              <button
                type="button"
                className="eq-btn2"
                onClick={() => navigate(`/internal/technical-office?tab=design&request=${encodeURIComponent(request.id)}`)}
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden /> Open Design Workbench
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-[#e6eef7] pt-3 text-[13px]">
          <div>
            <span className="block text-[11px] uppercase text-[#3373b5]">Assigned Engineer</span>
            {request.holderName ? (
              <UserIdentityText fullName={request.holderName} role="TECHNICAL_OFFICE_ENGINEER" />
            ) : (
              <span className="eq-muted">Unassigned</span>
            )}
          </div>
          <div>
            <span className="block text-[11px] uppercase text-[#3373b5]">Created Cable Material</span>
            <span className="font-semibold">{request.createdMaterialNumber || 'Not created yet'}</span>
          </div>
          <div>
            <span className="block text-[11px] uppercase text-[#3373b5]">Process</span>
            <span className="font-semibold">{request.processCode || 'STANDARD_WORKFLOW'}</span>
          </div>
        </div>

        {isSubmittedForApproval && (
          <div className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2] flex items-center gap-2">
            <Clock className="h-4 w-4 shrink-0" aria-hidden />
            <span>
              <strong>Submitted — awaiting Tech Lead approval.</strong> Technical content editing is suspended during approval; internal operational comments remain enabled.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-[#e6eef7] pt-3">
          {request.state === 'TO_IN_REVIEW' && (
            <button type="button" className="eq-btn" onClick={() => void handleAction('mark_cable_created')}>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Submit for Tech Lead Approval
            </button>
          )}
          {!engineerOnly && request.state === 'CABLE_CREATED' && (
            <>
              <button type="button" className="eq-btn" onClick={() => void handleAction('approve')}>
                Approve &amp; Send to Costing
              </button>
              <button
                type="button"
                className="eq-btn2"
                onClick={() => void handleAction('return_to_engineer', 'Reason for returning to engineer (English only):')}
              >
                Return to Engineer
              </button>
            </>
          )}
          {!engineerOnly && ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED'].includes(request.state) && (
            <button
              type="button"
              className="eq-btn2 text-red-700 border-red-300"
              onClick={() => void handleAction('reject', 'Rejection reason (English only):')}
            >
              Reject
            </button>
          )}
          {!engineerOnly && ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'].includes(request.state) && (
            <>
              <button type="button" className="eq-btn2" onClick={() => void chaseRequestApi(jwtToken, requestId, 'Manual chase from S3').then(() => setNotice('Chase recorded.')).catch((e) => setError(e.message))}>
                Chase
              </button>
              <button type="button" className="eq-btn2" onClick={() => void handleEscalate()}>
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Escalate
              </button>
              <button type="button" className="eq-btn2" onClick={() => void handleAction('cancel', 'Cancellation reason (English only):')}>
                Cancel Request
              </button>
              <button type="button" className="eq-btn2" onClick={() => void handleResolveEscalation()}>
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Resolve Escalation
              </button>
            </>
          )}
        </div>
      </section>

      {/* Authoritative Run History from persisted TechnicalOfficeRequestEvent */}
      <section className="eq-card eq-panel-pad space-y-3">
        <h2 className="eq-h2">Authoritative Run History</h2>
        <div className="divide-y divide-[#e6eef7] text-[13px]">
          {(detail?.events || []).map((ev: any) => (
            <div key={ev.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-black">
                  {ev.fromDisplayStatus} → {ev.toDisplayStatus}
                </p>
                {ev.notes && <p className="text-[#3373b5] mt-0.5">{ev.notes}</p>}
                {ev.metadata?.executedViaDelegation && (
                  <span className="inline-block mt-1 px-2 py-0.5 text-[11px] bg-[#fff4eb] border border-[#f05335] text-[#f05335]">
                    Executed via delegation ({ev.metadata.delegationId})
                  </span>
                )}
              </div>
              <div className="text-right text-[12px] eq-muted">
                <div>{ev.changedByUserName || 'System'}</div>
                <div>{new Date(ev.createdAt).toLocaleString()}</div>
              </div>
            </div>
          ))}
          {(detail?.events || []).length === 0 && (
            <p className="py-3 eq-muted">No persisted workflow events recorded yet.</p>
          )}
        </div>
      </section>

      <RequestCommentsPanel requestId={request.id} token={jwtToken || ''} />
    </div>
  );
};
