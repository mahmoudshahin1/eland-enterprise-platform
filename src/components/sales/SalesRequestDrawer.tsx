import { offerStatusLabel } from '../../domain/inquiryPortalLifecycle';
import { internalOfferReference, offerFileStem } from '../../domain/quotationDraftNumber';
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import {
  getSalesDetailApi,
  salesQuotationStepApi,
  type SalesDetailDto,
} from '../../services/salesWorkbenchApiService';
import { approveAndIssueQuotation, reviseThenIssueQuotation, fetchV2Quotation, returnV2Quotation, type V2QuotationDto } from '../../services/v2QuotationApiService';
import { reviseQuotationIfOfferExistsApi, reviseQuotationWithReadyCustomCablesApi, transitionCustomCableRequestApi } from '../../services/customCableRequestApiService';
import { useSalesOrderCreate } from '../inquiry-quotation/useCreateSalesOrder';
import { salesOrderPagePath, salesPrimaryStep, type SalesPrimaryStep } from '../../domain/salesPath';
import { TaskSection, TaskWorkspace } from '../ui/TaskWorkspace';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { DrumScheduleButton } from '../inquiry-quotation/DrumScheduleButton';
import type { SalesAction } from '../../domain/salesWorkbench';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { RequestMessageTabs } from '../technical-office/RequestMessageTabs';
import { RequestCommentsPanel } from '../technical-office/RequestCommentsPanel';
import { SalesCancelRequestBanner } from './SalesCancelRequestBanner';
import { CustomerReplyDialog } from '../sales-quotation/CustomerReplyDialog';
import { useCustomerReply } from '../sales-quotation/useCustomerReply';
import { customerReplyLabel } from '../../domain/customerDecisionOnBehalf';
import { SALES_NO_LINES_YET } from '../../domain/salesLineAccess';
import { ReasonStep, ReturnToCustomerStep, SalesMoreActions, reasonAction, type MoreActionItem, type ReasonAction } from './SalesDrawerActions';
import { CostingSection, InquiryFacts, LinesTable, OfferReadiness, RequestFiles, TimelineView, offerReadiness } from './SalesDrawerSections';

interface Props {
  requestId: string;
  token: string | null;
  onClose: () => void;
  /** Runs an action through the workbench (reloads the list); resolves null when it failed. */
  onAct: (id: string, action: SalesAction, body?: { userId?: string; reason?: string }) => Promise<SalesDetailDto | null>;
  onChanged: () => void;
  /** Opens the existing quotation workspace on this inquiry (pricing, margin and offer controls). */
  onOpenQuotation?: (inquiryId: string) => void;
  salesUsers?: Array<{ userId: string; name: string }>;
}

type SalesOrderRef = { id: string; salesOrderNumber: string; status: string; documentApprovedAt: string | null };

async function findSalesOrderForInquiry(token: string, inquiryId: string): Promise<SalesOrderRef | null> {
  const res = await fetch('/api/sales-orders', { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const body = (await res.json()) as { salesOrders?: Array<Record<string, unknown>> };
  const row = (body.salesOrders || []).find((o) => o.inquiryId === inquiryId);
  return row
    ? {
        id: String(row.id),
        salesOrderNumber: String(row.salesOrderNumber),
        status: String(row.status || '').toUpperCase(),
        documentApprovedAt: (row.documentApprovedAt as string | null) ?? null,
      }
    : null;
}

/** Right-hand detail drawer of one Sales request. The request id may be an inquiry id or the id of one of its TCRs. */
export const SalesRequestDrawer: React.FC<Props> = ({ requestId, token, onClose, onAct, onChanged, onOpenQuotation, salesUsers = [] }) => {
  const [quotation, setQuotation] = useState<V2QuotationDto | null>(null);
  const [salesOrder, setSalesOrder] = useState<SalesOrderRef | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [detail, setDetail] = useState<SalesDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<{ action: ReasonAction; text: string } | null>(null);
  const [returnReason, setReturnReason] = useState<string | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const navigate = useNavigate();
  // Item 14: the same "create a sales order from an inquiry" flow as the inquiry page.
  const salesOrderFlow = useSalesOrderCreate({ jwtToken: token, onCreated: () => undefined });

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const next = await getSalesDetailApi(token, requestId);
      setDetail(next);
      const [q, so] = await Promise.all([
        fetchV2Quotation(token, next.inquiry.id).then((r) => r.quotation).catch(() => null),
        findSalesOrderForInquiry(token, next.inquiry.id).catch(() => null),
      ]);
      setQuotation(q);
      setSalesOrder(so);
      setThreadId((current) => (current && next.tcrs.some((t) => t.id === current) ? current : next.tcrs[0]?.id ?? null));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the request.');
    }
  }, [token, requestId]);

  useEffect(() => {
    setDetail(null);
    setReason(null);
    setReturnReason(null);
    void load();
  }, [load]);

  // Escape and Close leave an open reason step first (the window's frame listens for Escape), then the request.
  const close = () => {
    if (reason === null && returnReason === null) return onClose();
    setReason(null);
    setReturnReason(null);
  };

  /** Opens a reason step with no message left over from an earlier action. */
  const askReason = (action: ReasonAction) => {
    setError(null);
    setReason({ action, text: '' });
  };

  const run = async (action: SalesAction, text?: string) => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    const next = await onAct(detail.inquiry.id, action, text ? { reason: text } : {});
    if (next) {
      setReason(null);
      setDetail(next);
    } else {
      await load();
      setError('The action could not be completed. Close this drawer and check the notice on the list.');
    }
    setBusy(false);
  };

  const quotationStep = async (step: 'generate' | 'send') => {
    if (!token || !detail) return;
    setBusy(true);
    setError(null);
    try {
      setDetail(await salesQuotationStepApi(token, detail.inquiry.id, step));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The quotation step failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReturnToCustomer = async (reasonText: string) => {
    if (!token || !detail) return;
    setBusy(true);
    setError(null);
    try {
      await returnV2Quotation(token, detail.inquiry.id, reasonText);
      setReturnReason(null);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Return to customer failed.');
    } finally {
      setBusy(false);
    }
  };

  const a = detail?.actions;
  const working = Boolean(a && (a.canMarkWon || a.canMarkLost));

  const step = async (done: string, work: () => Promise<unknown>) => {
    if (!token || !detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The action failed.');
    } finally {
      setBusy(false);
    }
  };

  const inquiryId = detail?.inquiry.id || '';
  const onPath = Boolean(detail?.onPath);
  const issued = Boolean(quotation?.issuedAt || detail?.inquiry.quotation?.issuedAt);
  const accepted = String(quotation?.status || detail?.inquiry.quotation?.status || '').toUpperCase() === 'ACCEPTED';
  // The customer replaced this version with a new one: the request is closed here and nothing more is done on it.
  const cancelledByCustomer = detail?.state === 'CANCELLED_BY_CUSTOMER';
  const readyTcrs = cancelledByCustomer ? [] : (detail?.tcrs || []).filter((t) => t.state === 'SALES_READY');
  const soConfirmed = salesOrder?.status === 'CONFIRMED';
  // An ordinary customer's offer issued from here (a request on the path is answered on the quotation page; the VIP customer answers on the portal).
  const reply = useCustomerReply({
    token: token ?? '',
    inquiryId,
    enabled: Boolean(detail && !detail.vip && !onPath && issued && !accepted && !cancelledByCustomer),
    onChanged: async () => {
      await load();
      onChanged();
    },
  });
  const confirmOnly = async () => {
    await step('Sales Order confirmed. Approve and send its document when the order details are final.', async () => {
      const created = await salesOrderFlow.createFor(inquiryId);
      setSalesOrder({ id: created.salesOrderId, salesOrderNumber: created.salesOrderNumber, status: 'CONFIRMED', documentApprovedAt: null });
    });
  };
  // Item 14: one primary action that follows the request's state; the rest go to the "More actions" menu.
  const primary: SalesPrimaryStep = salesPrimaryStep({
    canTake: Boolean(a?.canTake),
    working,
    issued,
    accepted,
    readyCustomCables: readyTcrs.length,
    hasQuotation: Boolean(quotation),
    salesOrder: salesOrder ? { id: salesOrder.id, documentApprovedAt: salesOrder.documentApprovedAt } : null,
    onPath,
  });
  // An ordinary customer's request on the Technical Office path is sent on, priced and issued on the quotation page.
  const placed = (id: SalesPrimaryStep) =>
    primary === id ? ({ kind: 'primary' } as const) : ({ kind: 'secondary', inMenu: true } as const);
  const actions: ActionBarAction[] = !detail || !a
    ? []
    : [
        { id: 'take', label: 'Take', ...placed('take'), hidden: !a.canTake, onClick: () => run('take') },
        {
          id: 'assign',
          label: 'Assign',
          hidden: !a.canAssign || salesUsers.length === 0,
          render: (
            <select
              key="assign"
              aria-label="Assign to Sales user"
              className="eq-input"
              value=""
              disabled={busy}
              onChange={(e) => {
                const userId = e.target.value;
                if (userId) void onAct(detail.inquiry.id, 'assign', { userId }).then(() => load());
              }}
            >
              <option value="">Assign to…</option>
              {salesUsers.map((u) => (
                <option key={u.userId} value={u.userId}>
                  {u.name}
                </option>
              ))}
            </select>
          ),
        },
        {
          id: 'approve_issue',
          label: 'Approve Pricing & Issue Offer',
          ...placed('approve_issue'),
          // With costed custom cables on an existing offer, Sales revises first (V2) and "Notify Customer" issues it.
          hidden: onPath || issued || !working || (readyTcrs.length > 0 && Boolean(quotation)),
          onClick: () =>
            step('Offer approved and issued — the customer can open it in the portal now.', () => approveAndIssueQuotation(token!, inquiryId)),
        },
        {
          id: 'revise_v2',
          label: 'Revise Quotation (V2)',
          kind: 'secondary',
          inMenu: true,
          hidden: readyTcrs.length === 0 || !quotation,
          onClick: () =>
            step('Quotation revised with the costed custom cables.', () => reviseQuotationWithReadyCustomCablesApi(token!, inquiryId)),
        },
        {
          id: 'notify_customer',
          label: 'Notify Customer',
          ...placed('notify_customer'),
          hidden: readyTcrs.length === 0,
          onClick: () =>
            step('Revised offer issued and customer notified — the "Offer ready" bar is in their portal.', async () => {
              // Issue the revised version first (price → approve → issue), then hand the custom cables to the customer.
              await reviseThenIssueQuotation(token!, inquiryId, reviseQuotationIfOfferExistsApi);
              for (const t of readyTcrs) await transitionCustomCableRequestApi(token!, t.id, 'notify_customer');
            }),
        },
        {
          id: 'record_customer_reply',
          label: customerReplyLabel(reply.state?.vipCustomer),
          kind: 'secondary',
          hidden: !reply.state?.canRecord,
          onClick: () => {
            reply.clearError();
            setReplyOpen(true);
          },
        },
        {
          // rc8: one click does both ERP steps in order — book the order (confirm SO), then approve its document and
          // send it to the customer. A draft SO prepared at the customer's acceptance is confirmed first.
          id: 'confirm_and_send_so',
          label: soConfirmed ? `Approve & send SO document (${salesOrder!.salesOrderNumber})` : `Create Sales Order & send document${salesOrder ? ` (${salesOrder.salesOrderNumber})` : ''}`,
          ...placed('confirm_and_send_so'),
          hidden: onPath || cancelledByCustomer || !accepted || Boolean(salesOrder?.documentApprovedAt),
          onClick: () =>
            step(
              soConfirmed
                ? 'Sales Order document approved and sent to the customer.'
                : 'Sales Order confirmed and its document sent to the customer. Order release (PO review) starts now.',
              async () => {
                let order = salesOrder;
                if (!order || order.status !== 'CONFIRMED') {
                  const created = await salesOrderFlow.createFor(inquiryId);
                  order = { id: created.salesOrderId, salesOrderNumber: created.salesOrderNumber, status: 'CONFIRMED', documentApprovedAt: null };
                  setSalesOrder(order);
                }
                const res = await fetch(`/api/sales-orders/${encodeURIComponent(order.id)}/approve-document`, {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                });
                if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || 'Approval failed.');
              }
            ),
        },
        {
          // Item 14: after the order exists, follow it on the Sales Orders page.
          id: 'open_sales_order',
          label: salesOrder ? `Open ${salesOrder.salesOrderNumber} on Sales Orders` : 'Open on Sales Orders',
          ...placed('open_sales_order'),
          hidden: !salesOrder,
          onClick: () => navigate(salesOrderPagePath(salesOrder!.id)),
        },
        {
          id: 'open_release',
          label: 'Open Order Release',
          kind: 'secondary',
          inMenu: true,
          hidden: !salesOrder,
          onClick: () => window.location.assign(`/internal/order-release?order=${encodeURIComponent(salesOrder!.id)}`),
        },
        {
          id: 'open_quotation',
          label: onPath ? 'Open the quotation' : 'Open full inquiry (Quotations & Inquiries)',
          ...(onPath ? placed('open_quotation') : ({ kind: 'secondary', inMenu: true } as const)),
          hidden: !onOpenQuotation,
          onClick: () => onOpenQuotation!(inquiryId),
        },
      ];

  const moreActions: MoreActionItem[] = !a
    ? []
    : [
        {
          key: 'generate',
          label: 'Generate draft quotation',
          hint: working ? 'Builds the offer document for review. The customer does not see it until you issue it.' : 'Take the request first.',
          hidden: onPath || Boolean(quotation),
          disabled: busy || !working,
          onClick: () => void quotationStep('generate'),
        },
        {
          key: 'return_to_customer',
          label: 'Return to customer',
          hint: 'Sends the offer back with your message — e.g. to ask for a change of quantity or terms.',
          hidden: onPath || !working,
          disabled: busy,
          onClick: () => {
            setError(null);
            setReturnReason('');
          },
        },
        {
          key: 'confirm_only',
          label: 'Confirm Sales Order only',
          hint: 'Books the order now and sends the order document later (e.g. when the PO details are still open).',
          hidden: onPath || !accepted || soConfirmed,
          disabled: busy,
          onClick: () => void confirmOnly(),
        },
        {
          key: 'mark_won',
          label: 'Mark won',
          hint: 'The customer confirmed outside the portal (PO by e-mail or letter).',
          hidden: !a.canMarkWon,
          disabled: busy,
          onClick: () => void run('mark_won'),
        },
        reasonAction('return_to_costing', () => askReason('return_to_costing'), !a.canReturnToCosting, busy),
        reasonAction('return_to_technical_office', () => askReason('return_to_technical_office'), !a.canReturnToTechnicalOffice, busy),
        reasonAction('mark_lost', () => askReason('mark_lost'), !a.canMarkLost, busy),
      ];

  return (
    <>
      <CustomerReplyDialog open={replyOpen} vipCustomer={reply.state?.vipCustomer} busy={reply.busy} error={reply.error} onClose={() => setReplyOpen(false)} onSubmit={reply.record} />
      <TaskWorkspace
        testId="sales-drawer"
        ariaLabel="Sales request details"
        kicker="Sales task"
        title={detail?.inquiry.inquiryNumber ?? 'Request'}
        subtitle={`${detail?.inquiry.customerName || ''}${quotation ? ` · ${internalOfferReference(quotation)} · ${offerStatusLabel(quotation)}` : ''}`}
        badges={detail ? <ProcessBadge processCode={detail.vip ? 'VIP_FAST_TRACK' : 'STANDARD_WORKFLOW'} /> : null}
        onClose={close}
        actionBar={
          <ActionBar
            title="What to do now · Sales"
            status={detail ? `${detail.state.replace(/_/g, ' ').toLowerCase()}${detail.assigneeName ? ` · ${detail.assigneeName}` : ' · unassigned'}` : null}
            actions={actions}
            busy={busy}
            error={detail ? error : null}
            notice={notice}
            testId="sales-action-bar"
          />
        }
        sections={
          detail
            ? onPath
              ? ['Inquiry', "Customer's files", 'Cable lines', 'End-to-end timeline', 'Messages']
              : ['Offer readiness', 'Inquiry', 'Cable lines', 'Costing', 'End-to-end timeline', 'Messages']
            : undefined
        }
        main={
          <>
            {detail && detail.customerCancel?.request && detail.customerCancel.request.status !== 'CONFIRMED' && (
              <SalesCancelRequestBanner
                detail={detail}
                token={token}
                onDecided={(next) => {
                  setDetail(next);
                  onChanged();
                }}
              />
            )}
            {detail && cancelledByCustomer && (
              <div
                role="status"
                data-testid="sales-request-cancelled-by-customer"
                className="flex items-start gap-3 rounded-panel bg-error-50 px-[18px] py-4 text-[14px] text-ink"
              >
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-error-600" aria-hidden />
                <div className="min-w-0 break-words">
                  <p className="text-[15px] font-bold">Cancelled by the customer</p>
                  <p className="mt-0.5">
                    {detail.customerCancel?.inquiryCancelled
                      ? 'The customer cancelled this inquiry, so this request is closed.'
                      : 'The customer changed this inquiry and made a new version, so this request is closed. You will get the new version when the customer approves and sends it.'}
                  </p>
                  {detail.inquiry.outcomeReason ? (
                    <p className="mt-1">
                      <span className="font-semibold">Customer's reason:</span> {detail.inquiry.outcomeReason}
                    </p>
                  ) : null}
                </div>
              </div>
            )}
            {error && !detail && (
              <p role="alert" className="flex items-start gap-2 rounded-field bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            )}
            {!detail && !error && <p className="text-[14px] text-muted">Loading request details...</p>}
            {detail && (
              <>
                {!onPath && (
                  <TaskSection title="Offer readiness">
                    <OfferReadiness
                      items={offerReadiness(detail, {
                        issued,
                        accepted,
                        soStatus: salesOrder?.status ?? null,
                        soApproved: Boolean(salesOrder?.documentApprovedAt),
                      })}
                    />
                  </TaskSection>
                )}
                <TaskSection title="Inquiry">
                  <InquiryFacts detail={detail} />
                </TaskSection>
                {onPath && (
                  <TaskSection title="Customer's files">
                    <RequestFiles inquiryId={detail.inquiry.id} files={detail.requestFiles ?? []} token={token} />
                  </TaskSection>
                )}
                <TaskSection title="Cable lines">
                  {onPath && detail.lines.length === 0 ? <p className="text-[14px] text-muted">{SALES_NO_LINES_YET}</p> : <LinesTable lines={detail.lines} />}
                </TaskSection>
                {!onPath && (
                  <TaskSection title="Costing">
                    <CostingSection lines={detail.lines} />
                  </TaskSection>
                )}
                {moreActions.some((i) => !i.hidden) && <SalesMoreActions items={moreActions} />}
              </>
            )}
          </>
        }
        side={
          detail ? (
            <>
              {quotation && (
                <div className="eq-panel flex flex-wrap items-center gap-3 px-[18px] py-3 text-[14px]">
                  <span className="font-semibold text-ink">Offer documents</span>
                  <DrumScheduleButton inquiryId={detail.inquiry.id} fileStem={offerFileStem(quotation, detail.inquiry.inquiryNumber)} />
                </div>
              )}
              <TaskSection title="End-to-end timeline">
                <TimelineView detail={detail} />
              </TaskSection>
              <TaskSection title="Messages">
                {threadId ? (
                  <div className="space-y-2">
                    {detail.tcrs.length > 1 && (
                      <label className="eq-label">
                        Custom cable request
                        <select value={threadId} onChange={(e) => setThreadId(e.target.value)} className="eq-input">
                          {detail.tcrs.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.requestNumber}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <RequestMessageTabs requestId={threadId} token={token}>
                      <RequestCommentsPanel requestId={threadId} token={token} />
                    </RequestMessageTabs>
                  </div>
                ) : (
                  <p className="text-[14px] text-muted">Message threads exist for custom cable requests only. This inquiry has none.</p>
                )}
              </TaskSection>
            </>
          ) : undefined
        }
      />
      {reason && (
        <ReasonStep
          action={reason.action}
          text={reason.text}
          onText={(text) => setReason({ ...reason, text })}
          busy={busy}
          error={error}
          onCancel={close}
          onConfirm={() => void run(reason.action, reason.text)}
        />
      )}
      {returnReason !== null && (
        <ReturnToCustomerStep text={returnReason} onText={setReturnReason} busy={busy} error={error} onCancel={close} onConfirm={() => void handleReturnToCustomer(returnReason)} />
      )}
    </>
  );
};
