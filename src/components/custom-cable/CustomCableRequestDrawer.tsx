import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import * as XLSX from 'xlsx';
import { buildCableWorkbook, CABLE_ATTRIBUTE_KEYS, CABLE_WORKBOOK_BOM_SHEET } from '../../domain/cableWorkbook';
import { getCustomCableDetailApi, type CustomCableDetailDto } from '../../services/customCableRequestApiService';
import type { CustomCableAction } from '../../domain/customCableWorkflow';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { RequestMessageTabs } from '../technical-office/RequestMessageTabs';
import { BomTable, CableSpecs, CommentsList, CustomerCableConfig, EngineerAndTimeline, RequestFacts } from './CustomCableDrawerSections';
import { BTN_SECONDARY } from './customCableButtonStyles';
import { TaskSection, TaskWorkspace } from '../ui/TaskWorkspace';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { canOfferTakeOrAssign, canOfferTake } from '../../domain/customCableQueueRules';
import { approveAndIssueQuotation, reviseThenIssueQuotation } from '../../services/v2QuotationApiService';
import { reviseQuotationIfOfferExistsApi } from '../../services/customCableRequestApiService';

interface Props {
  requestId: string;
  token: string | null;
  statusLabel: (state: string) => string;
  /** Tech Lead / administrator: shows Approve, Return and Reject. */
  canApprove: boolean;
  /** Runs the transition through the queue's handler (reloads the list); rejects with the API error. */
  onTransition: (action: CustomCableAction, reason?: string, assigneeUserId?: string) => Promise<void>;
  onClose: () => void;
  /** Which workbench opened the drawer: Technical Office (default) or Sales (custom cables ready for Sales). */
  stage?: 'technical_office' | 'sales';
  /** Tech Lead / supervisor: may take and assign unheld requests. */
  canDistribute?: boolean;
  engineers?: Array<{ userId: string; name: string }>;
  /** Opens the Design workbench on this request. */
  onOpenDesign?: (requestId: string) => void;
  /** Revises the customer's quotation with the costed custom cables (V1 → V2). */
  onReviseQuotation?: (inquiryId: string) => Promise<void>;
  /** Opens the inquiry's quotation workspace. */
  onOpenQuotation?: (inquiryId: string) => void;
}

/** Downloads the stored cable in the same workbook layout the importer reads. */
function exportCable(detail: CustomCableDetailDto) {
  const cable = detail.cable;
  if (!cable) return;
  const sheets = buildCableWorkbook({
    materialNumber: cable.materialNumber,
    description: cable.description,
    itemCode: cable.itemCode,
    specificationCode: cable.specificationCode,
    outerDiameterMm: cable.outerDiameterMm,
    weightKgKm: cable.weightKgKm,
    attributes: Object.fromEntries(CABLE_ATTRIBUTE_KEYS.map((k) => [k, cable.attributes[k] ?? ''])),
    parameters: cable.parameters,
    bomLines: detail.bom.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: l.quantity, uom: l.unit, stage: l.processStage || 'OTHER', bomVersion: l.bomVersion })),
  });
  const book = XLSX.utils.book_new();
  // A reader without the BOM gets the cable's own sheets, not an empty BOM sheet that would read as "this cable has no materials".
  for (const sheet of detail.bomHidden ? sheets.filter((x) => x.name !== CABLE_WORKBOOK_BOM_SHEET) : sheets) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  XLSX.writeFile(book, `cable-${cable.materialNumber}.xlsx`);
}

/** Right-hand detail drawer of one custom cable request: facts, cable, BOM, comments, timeline and approver actions. */
export const CustomCableRequestDrawer: React.FC<Props> = ({
  requestId,
  token,
  statusLabel,
  canApprove,
  onTransition,
  onClose,
  stage = 'technical_office',
  canDistribute = false,
  engineers = [],
  onOpenDesign,
  onReviseQuotation,
  onOpenQuotation,
}) => {
  const [detail, setDetail] = useState<CustomCableDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setDetail(await getCustomCableDetailApi(token, requestId));
      setError(null);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setError(
        status === 404 || status === 403
          ? 'This request is no longer in your queue (it moved to the next stage or is outside your scope).'
          : err instanceof Error
            ? err.message
            : 'Could not load the request.'
      );
    }
  }, [token, requestId]);

  useEffect(() => {
    setDetail(null);
    setNotice(null);
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const step = async (done: string, work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The action failed.');
    } finally {
      setBusy(false);
    }
  };
  const run = (action: CustomCableAction, done: string, text?: string, assignee?: string) =>
    step(done, () => onTransition(action, text, assignee));

  const request = detail?.request;
  const state = request?.state;
  const canReject = state === 'SUBMITTED_TO_TO' || state === 'TO_IN_REVIEW' || state === 'CABLE_CREATED';
  const awaiting = state === 'CABLE_CREATED';
  // rc7: managers assign or work directly (never Take); engineers Take from the pool.
  const assignable = Boolean(request && canOfferTakeOrAssign(request.state, request.holderUserId, { canDistribute }));
  const designable = state === 'TO_IN_REVIEW' || state === 'CABLE_CREATED' || state === 'SUBMITTED_TO_TO' || state === 'RETURNED_TO_TO';
  const salesReady = state === 'SALES_READY';
  const inquiryId = request?.inquiryId || null;

  const actions: ActionBarAction[] = !request
    ? []
    : stage === 'sales'
      ? [
          {
            id: 'revise_v2',
            label: 'Revise Quotation (V2)',
            kind: 'primary',
            hidden: !salesReady || !inquiryId || !onReviseQuotation,
            onClick: () => step('Quotation revised with the costed custom cable.', () => onReviseQuotation!(inquiryId!)),
          },
          {
            id: 'notify_customer',
            label: 'Notify Customer',
            kind: 'accent',
            hidden: !salesReady,
            onClick: () =>
              step('Revised offer issued and customer notified — the "Offer ready" bar is in their portal.', async () => {
                if (inquiryId) await reviseThenIssueQuotation(token!, inquiryId, reviseQuotationIfOfferExistsApi);
                await onTransition('notify_customer');
              }),
          },
          {
            id: 'open_quotation',
            label: 'Open quotation',
            kind: 'secondary',
            hidden: !inquiryId || !onOpenQuotation,
            onClick: () => onOpenQuotation!(inquiryId!),
          },
          {
            id: 'sales_return_to_costing',
            label: 'Return to Costing',
            kind: 'danger',
            hidden: !(salesReady || state === 'CUSTOMER_NOTIFIED'),
            reason: { confirmLabel: 'Confirm return to Costing', onConfirm: (r) => run('sales_return_to_costing', 'Returned to Costing.', r) },
          },
          {
            id: 'sales_return_to_to',
            label: 'Return to Technical Office',
            kind: 'danger',
            hidden: !(salesReady || state === 'CUSTOMER_NOTIFIED'),
            reason: { confirmLabel: 'Confirm return to Technical Office', onConfirm: (r) => run('sales_return_to_to', 'Returned to the Technical Office.', r) },
          },
        ]
      : [
          {
            id: 'assign',
            label: 'Assign',
            hidden: !assignable || engineers.length === 0,
            render: (
              <select
                key="assign"
                aria-label="Assign to engineer"
                className="min-h-[36px] border border-[#0050a2] bg-white px-2 text-[13px] font-semibold text-[#0050a2]"
                value=""
                disabled={busy}
                onChange={(e) => {
                  const assignee = e.target.value;
                  if (assignee) void run('assign', 'Request assigned to the engineer.', undefined, assignee);
                }}
              >
                <option value="">Assign to…</option>
                {engineers.map((eng) => (
                  <option key={eng.userId} value={eng.userId}>
                    {eng.name}
                  </option>
                ))}
              </select>
            ),
          },
          {
            id: 'open_design',
            label: 'Open build page',
            kind: 'secondary',
            hidden: !designable || !onOpenDesign,
            onClick: () => onOpenDesign!(requestId),
          },
          { id: 'approve', label: 'Approve cable', kind: 'primary', hidden: !(canApprove && awaiting), onClick: () => run('approve', 'Cable approved and sent to Costing.') },
          {
            id: 'return_to_engineer',
            label: 'Return to engineer',
            kind: 'secondary',
            hidden: !(canApprove && awaiting),
            disabled: !request.holderUserId,
            hint: 'No engineer holds this request',
            reason: { confirmLabel: 'Confirm return', onConfirm: (r) => run('return_to_engineer', 'Returned to the engineer.', r) },
          },
          {
            id: 'reject',
            label: 'Reject',
            kind: 'danger',
            hidden: !(canApprove && canReject),
            reason: { confirmLabel: 'Confirm rejection', onConfirm: (r) => run('reject', 'Request rejected.', r) },
          },
          {
            id: 'release_to_customer',
            label: 'Revise Quotation (V2) & Notify Customer',
            kind: 'accent',
            hidden: !(canApprove && salesReady && inquiryId && onReviseQuotation),
            onClick: () =>
              step('Quotation revised, issued and the customer notified.', async () => {
                await onReviseQuotation!(inquiryId!);
                await approveAndIssueQuotation(token!, inquiryId!);
                await onTransition('notify_customer');
              }),
          },
        ];

  const exportButton = detail?.cable ? (
    <button type="button" className={BTN_SECONDARY} onClick={() => exportCable(detail)}>
      Export cable to Excel
    </button>
  ) : null;

  const loadingOrError = (
    <>
      {error && !detail && (
        <p role="alert" className="flex items-start gap-1.5 border border-[#f05335] bg-[#fef1ee] px-3 py-2 text-xs text-[#9e2e19]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}
      {!detail && !error && <p className="text-xs text-[#3373b5]">Loading request details...</p>}
    </>
  );

  return (
    <TaskWorkspace
      testId="custom-cable-drawer"
      ariaLabel="Custom cable request details"
      kicker={stage === 'sales' ? 'Sales · custom cable' : 'Technical Office task'}
      title={detail?.request.requestNumber ?? 'Request'}
      subtitle={`${detail?.request.customerName || ''}${detail?.request.inquiryNumber ? ` · ${detail.request.inquiryNumber}` : ''}${detail ? ` · ${statusLabel(detail.request.state)}` : ''}`}
      badges={detail ? <ProcessBadge processCode={detail.request.processCode} /> : null}
      onClose={onClose}
      actionBar={
        <ActionBar
          title={stage === 'sales' ? 'What to do now · Sales' : 'What to do now · Technical Office'}
          status={detail ? statusLabel(detail.request.state) : null}
          actions={actions}
          busy={busy}
          error={detail ? error : null}
          notice={notice}
          testId="custom-cable-action-bar"
        />
      }
      sections={detail ? ['Request', 'Customer cable configuration', 'Cable specifications', ...(detail.bomHidden ? [] : ['Bill of materials']), 'Engineer and timeline', 'Comments'] : undefined}
      main={
        <>
          {loadingOrError}
          {detail && (
            <>
              <TaskSection title="Request">
                <RequestFacts detail={detail} statusLabel={statusLabel(detail.request.state)} />
                {detail.request.lastReason && <p className="text-[12px] text-[#b93a22]">Note: {detail.request.lastReason}</p>}
              </TaskSection>
              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
                <TaskSection title="Customer cable configuration">
                  <CustomerCableConfig configuration={detail.request.configuration} />
                </TaskSection>
                <TaskSection title="Cable specifications" aside={detail.bomHidden ? exportButton : null}>
                  <CableSpecs cable={detail.cable} />
                </TaskSection>
              </div>
              {!detail.bomHidden && (
                <TaskSection title="Bill of materials" aside={exportButton}>
                  <BomTable bom={detail.bom} version={detail.bomVersion} />
                </TaskSection>
              )}
            </>
          )}
        </>
      }
      side={
        detail ? (
          <>
            <TaskSection title="Engineer and timeline">
              <EngineerAndTimeline detail={detail} />
            </TaskSection>
            <TaskSection title="Comments">
              {canApprove ? (
                <RequestMessageTabs requestId={requestId} token={token}>
                  <CommentsList comments={detail.comments} />
                </RequestMessageTabs>
              ) : (
                <CommentsList comments={detail.comments} />
              )}
            </TaskSection>
          </>
        ) : undefined
      }
    />
  );
};
