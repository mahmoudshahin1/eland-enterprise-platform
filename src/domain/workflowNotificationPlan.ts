/**
 * Cross-role handoff notifications (pure planning).
 *
 * Every handoff between Customer, Technical Office, Costing and Sales produces BOTH an in-app
 * notification and an email for the receiving audience. This module decides who is notified and
 * what they read; the server executor (workflowNotificationService) does the delivery and never
 * lets a delivery failure roll back the business transition.
 *
 * Customer-facing text never names costs, BOM components, prices or internal departments' notes.
 */

import type { CustomCableNotificationEvent } from './customCableWorkflow';
import { notificationPaths } from './notificationTargets';

export type WorkflowNotificationEvent =
  | 'CUSTOMER_TO_SALES'
  | 'CUSTOMER_ACCEPTED_TO_SALES'
  | 'SALES_ORDER_CREATED'
  /** R13-3: Planning (view-only) is told when a Sales Order is created, with the order number and quotation version. */
  | 'SALES_ORDER_CREATED_TO_PLANNING'
  /** Owner decision, 24 Dec: the Technical Office is told too when a quotation it worked on becomes a Sales Order (never a VIP inquiry). */
  | 'SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE'
  /** R13-10B: the owning Sales Rep approved a Sales Order Amendment: Planning (view-only) is told the order is now at its next revision. */
  | 'SALES_ORDER_AMENDED_TO_PLANNING'
  /** Sales approved the printed Sales Order; the customer gets the PDF by e-mail and a portal notice. */
  | 'SALES_ORDER_DOCUMENT_APPROVED'
  | 'CUSTOMER_TO_TO_SALES_OWNER'
  /** VIP request costed automatically after Tech Lead approval and handed to Sales. */
  | 'VIP_AUTO_COSTED_TO_SALES'
  /** VIP auto-costing was blocked: the request stays in the Costing queue for a manual run. */
  | 'VIP_AUTO_COST_FALLBACK'
  /** The customer wrote on a custom cable request: addressed to the leader of the holding department. */
  | 'CUSTOMER_TCR_MESSAGE'
  /** A department leader replied to the customer on a custom cable request. */
  | 'STAFF_TCR_REPLY'
  /** Sales workbench (inquiry-level; deep link /internal/quotations?inquiry=<inquiryId>, the quotation itself). */
  | 'SALES_ASSIGNED'
  | 'SALES_RELEASED'
  | 'SALES_RETURNED_TO_COSTING'
  | 'SALES_RETURNED_TO_TO'
  | 'SALES_WON'
  | 'SALES_LOST'
  /** The customer cancelled an inquiry that had reached Sales (no sales order yet): the request closes. */
  | 'CUSTOMER_CANCELLED_INQUIRY'
  /** The customer asked to cancel after the sales order was created: Sales confirms or declines. */
  | 'CUSTOMER_CANCEL_REQUESTED'
  /** Sales confirmed the customer's cancel request (inquiry and sales order cancelled). */
  | 'SALES_CANCEL_REQUEST_CONFIRMED'
  /** Sales declined the customer's cancel request, with a reply. */
  | 'SALES_CANCEL_REQUEST_DECLINED'
  | 'TO_REASSIGNED_FROM_ENGINEER'
  | 'C2_BATCH_PROMOTED'
  | 'WORKFLOW_EMERGENCY_PUBLICATION'
  | CustomCableNotificationEvent;

export const SALES_ROLE_CODES = ['SALES_REPRESENTATIVE', 'SALES_MANAGER'] as const;
export const TECHNICAL_OFFICE_ROLE_CODES = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER'] as const;
export const COSTING_ROLE_CODES = ['COSTING_USER', 'COSTING_MANAGER'] as const;
export const PLANNING_ROLE_CODES = ['PLANNING_USER'] as const;
export interface WorkflowNotificationContext {
  inquiryId?: string | null;
  inquiryNumber?: string | null;
  customerName?: string | null;
  customerMasterId?: string | null;
  /** Cable material number, when one exists yet. */
  materialNumber?: string | null;
  /** Inquiry line number the handoff is about. */
  lineNumber?: number | null;
  /** Quotation the customer accepted, e.g. QUO26-00004 with its version. */
  quotationNumber?: string | null;
  quotationVersion?: number | null;
  inquiryVersion?: number | null;
  /** Fulfillment path label, e.g. Direct Sales Order or Sales Agreement. */
  fulfillmentLabel?: string | null;
  /** Commercial total of the accepted quotation, already formatted with its currency. */
  grandTotalLabel?: string | null;
  salesOrderNumber?: string | null;
  /** R13-10B: the revision number a Sales Order was amended to (Rev.1 = 1). */
  salesOrderRevisionNo?: number | null;
  /** The sales order the notice is about (its page opens that order). */
  salesOrderId?: string | null;
  /** Technical Office request reference, e.g. TCR-2026-000001. */
  requestNumber?: string | null;
  /** Technical Office request id (the deep-link target of internal notifications). */
  requestId?: string | null;
  /** Construction line of the requested cable, e.g. "Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2". */
  constructionDescription?: string | null;
  /** Who asked for the cable, e.g. "Jane Doe <jane@client.com>". */
  requesterLabel?: string | null;
  /** The full requested specification, one "label: value" per line. */
  specificationLines?: readonly string[] | null;
  /** Free-text reason (rejection / return). Never used for customer-visible cost detail. */
  reason?: string | null;
  /** Active users of the Sales teams linked to the customer (they get an information copy from the first step). */
  salesOwnerUserIds?: readonly string[] | null;
  /** The Technical Office engineer the request is assigned or returned to. */
  engineerUserId?: string | null;
  /** The Technical Office engineer displaced when a request is reassigned to someone else. */
  previousEngineerUserId?: string | null;
  /** VIP_AUTO_COST_FALLBACK only: 'tech_lead' addresses the Tech Lead copy; default is the Costing team. */
  recipientGroup?: 'costing' | 'tech_lead' | null;
  /** CUSTOMER_TCR_MESSAGE: the department that currently holds the request (selects the deep link). */
  holderDepartment?: 'TECHNICAL_OFFICE' | 'COSTING' | 'SALES' | null;
  /** CUSTOMER_TCR_MESSAGE: resolved leaders of that department; falls back to `leaderRoleCodes` when empty. */
  leaderUserIds?: readonly string[] | null;
  leaderRoleCodes?: readonly string[] | null;
  /** Short single-line preview of the customer message / staff reply (never the full text). */
  messagePreview?: string | null;
  /** SALES_ASSIGNED: the Sales user the request was assigned to. */
  recipientUserIds?: readonly string[] | null;
  /** Files attached to every e-mail of this notification (e.g. the approved Sales Order PDF). */
  emailAttachments?: ReadonlyArray<{ filename: string; contentType: string; contentBase64: string }> | null;
  /** e.g. APP_BASE_URL; when absent the email links are site-relative. */
  baseUrl?: string | null;
  workflowTemplateCode?: string | null;
  workflowTemplateVersion?: number | null;
  /**
   * SALES_WON / SALES_LOST: the department copy this plan is for. Each department gets its own notice with its own
   * page (the Sales quotation page is not in the Technical Office's or Costing's menu). Default: the Sales managers.
   */
  outcomeDepartment?: 'sales' | 'technical_office' | 'costing' | null;
  /** SALES_WON / SALES_LOST of a Sales quotation on the Technical Office path: each department opens its own page of the quotation. */
  ordinaryQuotation?: boolean;
  /** C2_BATCH_PROMOTED: Import Center batch number and promoted row count. */
  batchNumber?: string | null;
  promotedRowCount?: number | null;
}

export type NotificationAudience =
  | { kind: 'roles'; roleCodes: readonly string[] }
  | { kind: 'customer'; customerMasterId: string | null }
  | { kind: 'users'; userIds: readonly string[] };

/** A second, customer-worded notice sent with an internal handoff (bell + e-mail to the customer's own users). */
export interface CustomerNotice {
  customerMasterId: string | null;
  title: string;
  message: string;
  emailSubject: string;
  emailBody: string;
  link: string;
}

/** What the stored in-app notification points at (the click handler navigates by `link`, then by this entity). */
export type NotificationEntityType = 'CommercialInquiry' | 'TechnicalOfficeRequest' | 'EpcSalesOrder';

interface PlanTarget {
  path: string;
  entityType: NotificationEntityType;
  entityId: string | null;
}

export interface WorkflowNotificationPlan {
  eventCode: WorkflowNotificationEvent;
  audience: NotificationAudience;
  title: string;
  /** In-app message. */
  message: string;
  emailSubject: string;
  emailBody: string;
  /** In-app path the recipient lands on, e.g. /internal/technical-office?tab=custom_cables&request=<id>. */
  link: string;
  /** Entity stored on the in-app notification. Customer rows keep the inquiry; Technical Office / Costing rows point at the request. */
  entityType: NotificationEntityType;
  entityId: string | null;
  /** Present when the customer is told in its own words as well (Event 2: cable created). */
  customerNotice?: CustomerNotice;
}

function ref(ctx: WorkflowNotificationContext): string {
  return ctx.inquiryNumber || ctx.inquiryId || 'the inquiry';
}

function cableRef(ctx: WorkflowNotificationContext): string {
  const parts: string[] = [];
  if (ctx.lineNumber) parts.push(`line ${ctx.lineNumber}`);
  if (ctx.materialNumber) parts.push(`cable ${ctx.materialNumber}`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

/**
 * Owner decision (18 Dec): the customer is never told when an engineer is assigned or reassigned (they follow the
 * request's stage in the app instead). A configured notification rule cannot address the customer for these.
 */
export const ENGINEER_ASSIGNMENT_EVENTS: ReadonlySet<WorkflowNotificationEvent> = new Set<WorkflowNotificationEvent>([
  'TO_ASSIGNED_TO_ENGINEER',
  'TO_REASSIGNED_FROM_ENGINEER',
]);

export function customerNeverNotifiedOf(event: WorkflowNotificationEvent): boolean {
  return ENGINEER_ASSIGNMENT_EVENTS.has(event);
}

/** A link that works from an email: the app's base URL in front of a path inside the app. */
export function absolute(path: string, baseUrl?: string | null): string {
  const base = (baseUrl || '').replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

export function planWorkflowNotification(
  event: WorkflowNotificationEvent,
  ctx: WorkflowNotificationContext
): WorkflowNotificationPlan {
  const customer = ctx.customerName || 'A customer';
  const reason = (ctx.reason || '').trim();
  const inquiryPath = ctx.inquiryId ? notificationPaths.customerInquiry(ctx.inquiryId) : '/customer/inquiries';

  const inquiryTarget = (path: string): PlanTarget => ({ path, entityType: 'CommercialInquiry', entityId: ctx.inquiryId ?? null });
  const requestId = (ctx.requestId || '').trim();
  const inquiryId = (ctx.inquiryId || '').trim();
  // Every link opens the record itself (feedback item 5): the request page when there is a request,
  // otherwise the inquiry's own page in that department; the department landing page only when neither is known.
  const technicalOfficeTarget = (opts: { engineerBuild?: boolean } = {}): PlanTarget =>
    requestId
      ? {
          path: opts.engineerBuild ? notificationPaths.vipBuildForRequest(requestId) : notificationPaths.toRequest(requestId),
          entityType: 'TechnicalOfficeRequest',
          entityId: requestId,
        }
      : inquiryTarget(inquiryId ? notificationPaths.vipBuildForInquiry(inquiryId) : '/internal/technical-office');
  const costingTarget = (): PlanTarget =>
    requestId
      ? { path: notificationPaths.costingRequest(requestId), entityType: 'TechnicalOfficeRequest', entityId: requestId }
      : inquiryTarget(inquiryId ? notificationPaths.costingInquiry(inquiryId) : '/internal/costing');
  // Sales opens the quotation itself (that version); a request without an inquiry is focused in the Sales workbench.
  const salesTarget = (): PlanTarget =>
    inquiryTarget(
      inquiryId ? notificationPaths.salesQuotation(inquiryId) : requestId ? notificationPaths.salesRequest(requestId) : '/internal/quotations'
    );

  const build = (
    audience: NotificationAudience,
    title: string,
    message: string,
    target: string | PlanTarget,
    extraBody = ''
  ): WorkflowNotificationPlan => {
    const resolved = typeof target === 'string' ? inquiryTarget(target) : target;
    return {
      eventCode: event,
      audience,
      title,
      message,
      emailSubject: title,
      emailBody: [message, extraBody, `Open: ${absolute(resolved.path, ctx.baseUrl)}`, '— Energya Connect (automatic message)']
        .filter(Boolean)
        .join('\n\n'),
      link: resolved.path,
      entityType: resolved.entityType,
      entityId: resolved.entityId,
    };
  };

  switch (event) {
    case 'CUSTOMER_TO_SALES':
      return build(
        { kind: 'roles', roleCodes: SALES_ROLE_CODES },
        `Inquiry sent to Sales: ${ref(ctx)}`,
        `${customer} sent inquiry ${ref(ctx)} to Sales for review and offer.`,
        salesTarget()
      );
    case 'CUSTOMER_ACCEPTED_TO_SALES': {
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ''}` : 'the quotation';
      return build(
        { kind: 'roles', roleCodes: SALES_ROLE_CODES },
        `Quotation ${quotation} accepted by ${customer} — ready for Sales Order`,
        `${customer} accepted ${quotation} on inquiry ${ref(ctx)} and chose ${ctx.fulfillmentLabel || 'Direct Sales Order'}. It is ready for Sales review and Sales Order creation.`,
        salesTarget(),
        [
          `Customer: ${customer}`,
          `Inquiry No.: ${ref(ctx)}${ctx.inquiryVersion ? ` (V${ctx.inquiryVersion})` : ''}`,
          `Quotation: ${quotation}`,
          `Fulfillment path: ${ctx.fulfillmentLabel || 'Direct Sales Order'}`,
          ctx.grandTotalLabel ? `Grand total: ${ctx.grandTotalLabel}` : '',
          'Next step: review and create the Sales Order.',
        ].filter(Boolean).join('\n')
      );
    }
    case 'SALES_ORDER_CREATED': {
      const so = ctx.salesOrderNumber || 'the Sales Order';
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ''}` : '';
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `Sales Order ${so} confirmed — ${ref(ctx)}`,
        `Sales confirmed Sales Order ${so} for your inquiry ${ref(ctx)}. Your order is now released for production planning.`,
        inquiryPath,
        [
          `Sales Order No.: ${so}`,
          quotation ? `Quotation: ${quotation}` : '',
          `Inquiry No.: ${ref(ctx)}`,
          `Customer: ${customer}`,
          ctx.grandTotalLabel ? `Grand total: ${ctx.grandTotalLabel}` : '',
          'Status: Confirmed',
          'Next step: production planning. You can follow the order in the portal.',
        ].filter(Boolean).join('\n')
      );
    }
    case 'SALES_ORDER_CREATED_TO_PLANNING': {
      const so = ctx.salesOrderNumber || 'a Sales Order';
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ''}` : '';
      return build(
        { kind: 'roles', roleCodes: PLANNING_ROLE_CODES },
        `Sales Order ${so} created${quotation ? ` — ${quotation}` : ''}`,
        `Sales created Sales Order ${so}${quotation ? ` from quotation ${quotation}` : ''} for ${customer}.`,
        ctx.salesOrderId
          ? { path: notificationPaths.orderRelease(ctx.salesOrderId), entityType: 'EpcSalesOrder', entityId: ctx.salesOrderId }
          : inquiryTarget(inquiryId ? `/internal/order-release?inquiry=${encodeURIComponent(inquiryId)}` : '/internal/order-release'),
        [`Sales Order No.: ${so}`, quotation ? `Quotation: ${quotation}` : '', `Customer: ${customer}`].filter(Boolean).join('\n')
      );
    }
    case 'SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE': {
      const so = ctx.salesOrderNumber || 'a Sales Order';
      return build(
        { kind: 'roles', roleCodes: TECHNICAL_OFFICE_ROLE_CODES },
        `Sales Order ${so} created from ${ref(ctx)}`,
        `The customer ordered ${ref(ctx)}: Sales created Sales Order ${so} for ${customer}.`,
        { path: inquiryId ? notificationPaths.toQuotation(inquiryId) : '/internal/technical-office', entityType: 'CommercialInquiry', entityId: inquiryId ?? null },
        [`Sales Order No.: ${so}`, `Quotation: ${ref(ctx)}`, `Customer: ${customer}`].join('\n')
      );
    }
    case 'SALES_ORDER_AMENDED_TO_PLANNING': {
      const so = ctx.salesOrderNumber || 'a Sales Order';
      const rev = ctx.salesOrderRevisionNo != null ? ` Rev.${ctx.salesOrderRevisionNo}` : '';
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ''}` : '';
      return build(
        { kind: 'roles', roleCodes: PLANNING_ROLE_CODES },
        `Sales Order ${so} amended to${rev || ' a new revision'}`,
        `Sales Order ${so} was amended to${rev || ' a new revision'}${quotation ? ` from quotation ${quotation}` : ''} for ${customer}. The earlier revisions are kept.`,
        ctx.salesOrderId
          ? { path: notificationPaths.orderRelease(ctx.salesOrderId), entityType: 'EpcSalesOrder', entityId: ctx.salesOrderId }
          : inquiryTarget(inquiryId ? `/internal/order-release?inquiry=${encodeURIComponent(inquiryId)}` : '/internal/order-release'),
        [`Sales Order No.: ${so}${rev}`, quotation ? `Quotation: ${quotation}` : '', `Customer: ${customer}`].filter(Boolean).join('\n')
      );
    }
    case 'SALES_ORDER_DOCUMENT_APPROVED': {
      const so = ctx.salesOrderNumber || 'your Sales Order';
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `Sales Order ${so} approved — ${ref(ctx)}`,
        `Sales approved Sales Order ${so} for your inquiry ${ref(ctx)}. The approved Sales Order is attached and available in the portal.`,
        ctx.salesOrderId ? { path: notificationPaths.customerOrder(ctx.salesOrderId), entityType: 'EpcSalesOrder', entityId: ctx.salesOrderId } : ctx.inquiryId ? inquiryPath : '/customer/sales-orders',
        [
          `Sales Order No.: ${so}`,
          `Inquiry No.: ${ref(ctx)}`,
          `Customer: ${customer}`,
          ctx.grandTotalLabel ? `Grand total: ${ctx.grandTotalLabel}` : '',
          'Status: Approved',
          'The Sales Order PDF is attached to this e-mail.',
        ].filter(Boolean).join('\n')
      );
    }
    case 'CUSTOMER_TO_TO': {
      const roles = { kind: 'roles', roleCodes: TECHNICAL_OFFICE_ROLE_CODES } as const;
      if (!ctx.requestNumber) {
        return build(
          roles,
          `New custom cable request: ${ref(ctx)}`,
          `${customer} requested a custom cable on inquiry ${ref(ctx)}${cableRef(ctx)}. Technical Office review is required.`,
          technicalOfficeTarget()
        );
      }
      // OneFlow wording (cablereq.js tcr_new): "{TCR}: new cable request from {customer} — {construction}".
      const construction = (ctx.constructionDescription || '').trim();
      const headline = `${ctx.requestNumber}: new cable request from ${customer}${construction ? ` — ${construction}` : ''}`;
      const details = [
        `Request ref: ${ctx.requestNumber}`,
        `Inquiry No.: ${ref(ctx)}${ctx.lineNumber ? ` (line ${ctx.lineNumber})` : ''}`,
        `Customer: ${customer}`,
        ctx.requesterLabel ? `Requester: ${ctx.requesterLabel}` : '',
      ].filter(Boolean).join('\n');
      const specification = ctx.specificationLines?.length ? ['Requested specification:', ...ctx.specificationLines].join('\n') : '';
      return build(
        roles,
        headline,
        headline,
        technicalOfficeTarget(),
        [details, specification, 'Next step: review the design and create the Cable Master.'].filter(Boolean).join('\n\n')
      );
    }
    case 'TO_TO_COSTING': {
      if (!ctx.requestNumber || !ctx.materialNumber) {
        return build(
          { kind: 'roles', roleCodes: COSTING_ROLE_CODES },
          `Custom cable ready for costing: ${ref(ctx)}`,
          `Technical Office approved the custom cable${cableRef(ctx)} for inquiry ${ref(ctx)}. Costing is required.`,
          costingTarget()
        );
      }
      // OneFlow wording (cablereq.js create): staff and the customer each read their own line.
      const construction = (ctx.constructionDescription || '').trim();
      const internal = `${ctx.requestNumber} created as material ${ctx.materialNumber} for ${customer}${construction ? ` — ${construction}` : ''}`;
      const customerLine = `Your cable ${ctx.requestNumber} is created as material ${ctx.materialNumber} — you can calculate it now.`;
      const plan = build(
        { kind: 'roles', roleCodes: COSTING_ROLE_CODES },
        internal,
        internal,
        costingTarget(),
        [`Request ref: ${ctx.requestNumber}`, `Material: ${ctx.materialNumber}`, `Inquiry No.: ${ref(ctx)}`, `Customer: ${customer}`, 'Next step: run the costing and update the offer.'].join('\n')
      );
      const customerBody = [
        customerLine,
        construction ? `Cable: ${construction}` : '',
        `Inquiry No.: ${ref(ctx)}`,
        `Open: ${absolute(inquiryPath, ctx.baseUrl)}`,
        '— Energya Connect (automatic message)',
      ].filter(Boolean).join('\n\n');
      return {
        ...plan,
        customerNotice: {
          customerMasterId: ctx.customerMasterId ?? null,
          title: customerLine,
          message: customerLine,
          emailSubject: customerLine,
          emailBody: customerBody,
          link: inquiryPath,
        },
      };
    }
    case 'CUSTOMER_TO_TO_SALES_OWNER': {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: 'users', userIds: ctx.salesOwnerUserIds ?? [] },
        `${requestRef}: ${customer} sent a custom cable request to Technical Office`,
        `${customer} sent custom cable request ${requestRef} to Technical Office${cableRef(ctx)}. This is for your information; Technical Office owns the next step.`,
        salesTarget()
      );
    }
    case 'COSTING_TO_COSTING_APPROVAL':
      return build(
        { kind: 'roles', roleCodes: ['COSTING_MANAGER'] },
        `Costing approval required: ${ctx.requestNumber || ref(ctx)}`,
        `Costing completed the custom cable${cableRef(ctx)} for ${customer} (${ref(ctx)}). Costing manager approval is required before Sales and the customer are notified.`,
        costingTarget()
      );
    case 'COSTING_APPROVAL_RETURNED':
      return build(
        { kind: 'roles', roleCodes: COSTING_ROLE_CODES },
        `Costing returned by Costing manager: ${ctx.requestNumber || ref(ctx)}`,
        `The Costing manager returned the costing of ${ctx.requestNumber || ref(ctx)}${cableRef(ctx)} for rework.${reason ? ` Reason: ${reason}` : ''}`,
        costingTarget()
      );
    case 'COSTING_TO_SALES':
      return build(
        { kind: 'roles', roleCodes: SALES_ROLE_CODES },
        `Custom cable costed: ${ref(ctx)}`,
        `Costing completed the custom cable${cableRef(ctx)} for inquiry ${ref(ctx)}. Review and update the offer.`,
        salesTarget()
      );
    case 'SALES_TO_CUSTOMER':
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `Your cable and offer are ready: ${ref(ctx)}`,
        `The cable${cableRef(ctx)} on inquiry ${ref(ctx)} is ready and your updated offer is available.`,
        inquiryPath
      );
    case 'TO_REJECTED':
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `Custom cable request could not be accepted: ${ref(ctx)}`,
        `Technical Office could not accept the custom cable${cableRef(ctx)} on inquiry ${ref(ctx)}.${reason ? ` Reason: ${reason}` : ''}`,
        inquiryPath
      );
    case 'TO_ASSIGNED_TO_ENGINEER': {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: 'users', userIds: ctx.engineerUserId ? [ctx.engineerUserId] : [] },
        `${requestRef} assigned to you`,
        `The Tech Lead assigned custom cable request ${requestRef} from ${customer}${cableRef(ctx)} to you.`,
        technicalOfficeTarget({ engineerBuild: true })
      );
    }
    case 'TO_REASSIGNED_FROM_ENGINEER': {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: 'users', userIds: ctx.previousEngineerUserId ? [ctx.previousEngineerUserId] : [] },
        `${requestRef} reassigned to another engineer`,
        `Custom cable request ${requestRef} from ${customer}${cableRef(ctx)} was reassigned from you to another Technical Office engineer.`,
        technicalOfficeTarget()
      );
    }
    case 'TO_SUBMITTED_FOR_APPROVAL': {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: 'roles', roleCodes: ['TECHNICAL_OFFICE_MANAGER'] },
        `Cable awaiting approval: ${requestRef}`,
        `A Technical Engineer submitted the custom cable${cableRef(ctx)} of ${requestRef} for ${customer}. Tech Lead approval is required before Costing.`,
        technicalOfficeTarget()
      );
    }
    case 'TO_RETURNED_TO_ENGINEER': {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: 'users', userIds: ctx.engineerUserId ? [ctx.engineerUserId] : [] },
        `${requestRef} returned to you by the Tech Lead`,
        `The Tech Lead returned the custom cable${cableRef(ctx)} of ${requestRef} for rework.${reason ? ` Reason: ${reason}` : ''}`,
        technicalOfficeTarget({ engineerBuild: true })
      );
    }
    case 'VIP_AUTO_COSTED_TO_SALES': {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: 'roles', roleCodes: ['SALES_MANAGER'] },
        `VIP request costed automatically: ${requestRef}`,
        `The VIP custom cable${cableRef(ctx)} of ${requestRef} for ${customer} (${ref(ctx)}) was costed automatically after Tech Lead approval. Review and update the offer.`,
        salesTarget()
      );
    }
    case 'VIP_AUTO_COST_FALLBACK': {
      const requestRef = ctx.requestNumber || ref(ctx);
      const why = reason ? ` Reason: ${reason}` : '';
      if (ctx.recipientGroup === 'tech_lead') {
        return build(
          { kind: 'roles', roleCodes: ['TECHNICAL_OFFICE_MANAGER'] },
          `VIP auto-costing blocked: ${requestRef}`,
          `Automatic costing of the approved VIP cable${cableRef(ctx)} of ${requestRef} could not complete and it was sent to the Costing queue.${why}`,
          technicalOfficeTarget()
        );
      }
      return build(
        { kind: 'roles', roleCodes: COSTING_ROLE_CODES },
        `VIP auto-costing blocked, manual costing required: ${requestRef}`,
        `Automatic costing of the VIP custom cable${cableRef(ctx)} of ${requestRef} for ${customer} (${ref(ctx)}) could not complete. Run costing manually.${why}`,
        costingTarget()
      );
    }
    case 'COSTING_RETURNED_TO_TO':
      return build(
        { kind: 'roles', roleCodes: TECHNICAL_OFFICE_ROLE_CODES },
        `Custom cable returned from Costing: ${ref(ctx)}`,
        `Costing returned the custom cable${cableRef(ctx)} on inquiry ${ref(ctx)} to Technical Office.${reason ? ` Reason: ${reason}` : ''}`,
        technicalOfficeTarget()
      );
    case 'CUSTOMER_TCR_MESSAGE': {
      const requestRef = ctx.requestNumber || 'a custom cable request';
      const holder = ctx.holderDepartment ?? 'TECHNICAL_OFFICE';
      const target = holder === 'COSTING' ? costingTarget() : holder === 'SALES' ? salesTarget() : technicalOfficeTarget();
      const leaders = [...new Set(ctx.leaderUserIds ?? [])];
      const audience: NotificationAudience =
        leaders.length > 0
          ? { kind: 'users', userIds: leaders }
          : { kind: 'roles', roleCodes: ctx.leaderRoleCodes?.length ? ctx.leaderRoleCodes : TECHNICAL_OFFICE_ROLE_CODES };
      const preview = (ctx.messagePreview || '').trim();
      return build(
        audience,
        `Customer message on ${requestRef}`,
        `${customer} wrote on custom cable request ${requestRef} (inquiry ${ref(ctx)})${preview ? `: "${preview}"` : '.'}`,
        target
      );
    }
    case 'STAFF_TCR_REPLY': {
      const requestRef = ctx.requestNumber || 'your custom cable request';
      const preview = (ctx.messagePreview || '').trim();
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `New reply on ${requestRef}`,
        `Energya replied on ${requestRef} (inquiry ${ref(ctx)})${preview ? `: "${preview}"` : '.'}`,
        {
          path: requestId ? notificationPaths.customerCableRequest(requestId) : '/customer/cable-requests',
          entityType: 'TechnicalOfficeRequest',
          entityId: requestId || null,
        }
      );
    }
    case 'SALES_ASSIGNED':
      return build(
        { kind: 'users', userIds: [...new Set(ctx.recipientUserIds ?? [])] },
        `Sales request assigned to you: ${ref(ctx)}`,
        `Inquiry ${ref(ctx)} for ${customer} was assigned to you in the Sales workbench.`,
        salesTarget()
      );
    case 'SALES_RELEASED':
      return build(
        { kind: 'roles', roleCodes: ['SALES_MANAGER'] },
        `Sales request released: ${ref(ctx)}`,
        `Inquiry ${ref(ctx)} for ${customer} was released back to the Sales pool.`,
        salesTarget()
      );
    case 'SALES_RETURNED_TO_COSTING':
      return build(
        { kind: 'roles', roleCodes: ['COSTING_MANAGER'] },
        `Returned from Sales: ${ref(ctx)}`,
        `Sales returned inquiry ${ref(ctx)} for ${customer} to Costing.${reason ? ` Reason: ${reason}` : ''}`,
        costingTarget()
      );
    case 'SALES_RETURNED_TO_TO':
      return build(
        { kind: 'roles', roleCodes: ['TECHNICAL_OFFICE_MANAGER'] },
        `Returned from Sales: ${ref(ctx)}`,
        `Sales returned the custom cable${cableRef(ctx)} on inquiry ${ref(ctx)} to Technical Office.${reason ? ` Reason: ${reason}` : ''}`,
        technicalOfficeTarget()
      );
    case 'SALES_WON':
    case 'SALES_LOST': {
      const won = event === 'SALES_WON';
      const department = ctx.outcomeDepartment ?? 'sales';
      const audience: Record<typeof department, string> = { sales: 'SALES_MANAGER', technical_office: 'TECHNICAL_OFFICE_MANAGER', costing: 'COSTING_MANAGER' };
      const own = ctx.ordinaryQuotation && inquiryId ? { technical_office: notificationPaths.toQuotation(inquiryId), costing: notificationPaths.costingQuotation(inquiryId), sales: notificationPaths.salesQuotation(inquiryId) }[department] : null;
      const target = own ? inquiryTarget(own) : department === 'technical_office' ? technicalOfficeTarget() : department === 'costing' ? costingTarget() : salesTarget();
      return build(
        { kind: 'roles', roleCodes: [audience[department]] },
        `Inquiry ${won ? 'won' : 'lost'}: ${ref(ctx)}`,
        `Sales marked inquiry ${ref(ctx)} for ${customer} as ${won ? 'won' : 'lost'}.${reason ? ` Reason: ${reason}` : ''}`,
        target
      );
    }
    case 'CUSTOMER_CANCELLED_INQUIRY':
      return build(
        { kind: 'roles', roleCodes: SALES_ROLE_CODES },
        `Inquiry cancelled by the customer: ${ref(ctx)}`,
        `${customer} cancelled inquiry ${ref(ctx)}. The Sales request is closed.${reason ? ` Reason: ${reason}` : ''}`,
        salesTarget()
      );
    case 'CUSTOMER_CANCEL_REQUESTED':
      return build(
        { kind: 'roles', roleCodes: SALES_ROLE_CODES },
        `Cancel request from ${customer}: ${ref(ctx)}`,
        `${customer} asks to cancel inquiry ${ref(ctx)}, which already has a sales order. Confirm or decline the request in the Sales workbench.${reason ? ` Reason: ${reason}` : ''}`,
        salesTarget()
      );
    case 'SALES_CANCEL_REQUEST_CONFIRMED':
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `Cancellation confirmed: ${ref(ctx)}`,
        `Sales confirmed your request to cancel inquiry ${ref(ctx)}. The inquiry and its sales order are cancelled.`,
        inquiryPath
      );
    case 'SALES_CANCEL_REQUEST_DECLINED':
      return build(
        { kind: 'customer', customerMasterId: ctx.customerMasterId ?? null },
        `Cancel request declined: ${ref(ctx)}`,
        `Sales declined your request to cancel inquiry ${ref(ctx)}.${reason ? ` Sales replied: ${reason}` : ''}`,
        inquiryPath
      );
    case 'WORKFLOW_EMERGENCY_PUBLICATION': {
      const version = ctx.workflowTemplateVersion ? ` v${ctx.workflowTemplateVersion}` : '';
      const template = `${ctx.workflowTemplateCode || 'workflow'}${version}`;
      return build(
        { kind: 'roles', roleCodes: ['SYSTEM_ADMINISTRATOR'] },
        `Emergency workflow publication: ${template}`,
        `Workflow template ${template} was published under the emergency path. A second-person retrospective approval is required before normal workflow publication can continue.${reason ? ` Reason: ${reason}` : ''}`,
        '/internal/administration?tab=workflows'
      );
    }
    case 'C2_BATCH_PROMOTED': {
      const batchRef = (ctx.batchNumber || 'Import batch').trim();
      const countNote =
        ctx.promotedRowCount != null && Number.isFinite(ctx.promotedRowCount)
          ? ` (${ctx.promotedRowCount} record${ctx.promotedRowCount === 1 ? '' : 's'} promoted)`
          : '';
      return build(
        { kind: 'roles', roleCodes: TECHNICAL_OFFICE_ROLE_CODES },
        `New candidate cables uploaded (${batchRef})`,
        `Import Center batch ${batchRef} added cables to the cable library${countNote}. Use Rematch on a VIP build page or a Technical Office quotation to match them to open cables.`,
        notificationPaths.vipCables()
      );
    }
    case 'CUSTOMER_APPROVED_TO_SALES':
      throw new Error('CUSTOMER_APPROVED_TO_SALES is sent by the custom cable service, not planned here.');
    default: {
      const never: never = event;
      throw new Error(`Unknown workflow notification event ${String(never)}`);
    }
  }
}

/** Events several departments hear about: one notice per department, each opening that department's own page of the record. */
const OUTCOME_DEPARTMENTS = ['sales', 'technical_office', 'costing'] as const;

/**
 * Every notice of one event (feedback item 5): most events have one audience; Sales won / lost goes to the Sales,
 * Technical Office and Costing managers, each with a link to a page that department can open.
 */
export function planWorkflowNotifications(event: WorkflowNotificationEvent, ctx: WorkflowNotificationContext): WorkflowNotificationPlan[] {
  if (event !== 'SALES_WON' && event !== 'SALES_LOST') return [planWorkflowNotification(event, ctx)];
  return OUTCOME_DEPARTMENTS.map((outcomeDepartment) => planWorkflowNotification(event, { ...ctx, outcomeDepartment }));
}

/** Distinct, trimmed, plausibly valid email addresses (invalid ones are dropped, never thrown on). */
export function distinctEmailAddresses(addresses: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  for (const raw of addresses) {
    const value = (raw || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
    seen.add(value.toLowerCase());
  }
  return [...seen];
}
