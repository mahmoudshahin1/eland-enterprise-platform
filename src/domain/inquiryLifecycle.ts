/**
 * rc7 "Workflow status & lifecycle" of an inquiry / order (pure). Built from recorded facts only.
 * Phases: Inquiry → Technical Office → Costing → Quotation → Customer decision → Sales order → Order release → Dispatch.
 * A phase that does not apply (e.g. no custom cable → no Technical Office work) is "skipped".
 */

export type LifecyclePhaseState = 'done' | 'current' | 'pending' | 'skipped' | 'blocked';

export interface LifecycleEvent {
  at: string;
  title: string;
  by: string | null;
}

export interface LifecyclePhase {
  key: 'inquiry' | 'technical' | 'costing' | 'quotation' | 'decision' | 'sales_order' | 'release' | 'dispatch';
  title: string;
  state: LifecyclePhaseState;
  summary: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Who holds the phase now (department), for the "now with" line. */
  owner: string;
  events: LifecycleEvent[];
}

export interface InquiryLifecycle {
  inquiryNumber: string;
  customerName: string;
  progressPercent: number;
  currentPhase: LifecyclePhase['key'] | null;
  currentOwner: string | null;
  phases: LifecyclePhase[];
  references: { quotation: string | null; salesOrder: string | null; salesOrderId: string | null; containerStudy: string | null };
}

export interface LifecycleFacts {
  inquiry: {
    inquiryNumber: string;
    customerName: string;
    status: string;
    createdAt: string;
    createdBy: string | null;
    lineCount: number;
    meta: Record<string, unknown>;
  };
  tcrs: Array<{
    requestNumber: string;
    state: string | null;
    createdAt: string;
    updatedAt: string;
    approvedAt: string | null;
    costedAt: string | null;
    assignee: string | null;
    events: Array<{ status: string; label: string; by: string | null; at: string }>;
  }>;
  quotations: Array<{
    number: string;
    versionNo: number;
    status: string;
    createdAt: string;
    approvedAt: string | null;
    approvedBy: string | null;
    issuedAt: string | null;
    issuedBy: string | null;
    decision: string | null;
    decisionAt: string | null;
    decisionBy: string | null;
  }>;
  orders: Array<{
    id: string;
    number: string;
    status: string;
    createdAt: string;
    createdBy: string | null;
    release: {
      stage: string;
      stageStartedAt: string;
      releasedAt: string | null;
      poNumber: string | null;
      events: Array<{ action: string; toStage: string | null; by: string | null; at: string; overridden: boolean }>;
    } | null;
  }>;
  containerStudy: { number: string; status: string; at: string } | null;
}

const TO_STATES = new Set(['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO']);
const COSTING_STATES = new Set(['COSTING_IN_PROGRESS', 'COSTING_APPROVAL']);
const PAST_COSTING = new Set(['SALES_READY', 'CUSTOMER_NOTIFIED', 'CUSTOMER_APPROVED']);

const RELEASE_ACTION_LABEL: Record<string, string> = {
  STARTED: 'Order release started (PO review)',
  SAVE_PO: 'Customer PO recorded',
  VALIDATE_PO: 'PO validated → Finance',
  FINANCE_RELEASE: 'Finance release → Production',
  TECHNICAL_RELEASE: 'Released to production (work orders)',
  RETURN: 'Returned to the previous step',
};

const earliest = (xs: Array<string | null | undefined>) => xs.filter(Boolean).sort()[0] ?? null;
const latest = (xs: Array<string | null | undefined>) => xs.filter(Boolean).sort().slice(-1)[0] ?? null;

export function buildInquiryLifecycle(f: LifecycleFacts, opts: { forCustomer?: boolean } = {}): InquiryLifecycle {
  const who = (name: string | null | undefined, dept: string) => (opts.forCustomer ? dept : name || dept);
  const meta = f.inquiry.meta || {};
  const submittedAt = typeof meta.submittedToSalesAt === 'string' ? meta.submittedToSalesAt : null;
  const status = String(f.inquiry.status || '').toUpperCase();

  // 1. Inquiry
  const inquiryDone = status !== 'DRAFT' || Boolean(submittedAt) || f.quotations.length > 0 || f.tcrs.length > 0;
  const inquiry: LifecyclePhase = {
    key: 'inquiry',
    title: 'Inquiry',
    state: status === 'CANCELLED' ? 'blocked' : inquiryDone ? 'done' : 'current',
    summary: `${f.inquiry.lineCount} cable line${f.inquiry.lineCount === 1 ? '' : 's'}${status === 'CANCELLED' ? ' · cancelled' : ''}`,
    startedAt: f.inquiry.createdAt,
    finishedAt: inquiryDone ? submittedAt || earliest([f.tcrs[0]?.createdAt, f.quotations[0]?.createdAt]) : null,
    owner: 'Customer / Sales',
    events: [
      { at: f.inquiry.createdAt, title: 'Inquiry created', by: who(f.inquiry.createdBy, 'Customer') },
      ...(submittedAt ? [{ at: submittedAt, title: 'Sent to Sales', by: who(null, 'Customer') }] : []),
    ],
  };

  // 2. Technical Office (custom cables)
  const tcrs = f.tcrs;
  const toOpen = tcrs.filter((t) => TO_STATES.has(String(t.state)));
  const technical: LifecyclePhase = {
    key: 'technical',
    title: 'Technical Office',
    state: tcrs.length === 0 ? 'skipped' : toOpen.length > 0 ? 'current' : 'done',
    summary:
      tcrs.length === 0
        ? 'Released catalog cables only — no custom design needed'
        : `${tcrs.length} custom cable${tcrs.length > 1 ? 's' : ''} · ${toOpen.length} with the Technical Office`,
    startedAt: earliest(tcrs.map((t) => t.createdAt)),
    finishedAt: toOpen.length === 0 && tcrs.length ? latest(tcrs.map((t) => t.approvedAt || t.updatedAt)) : null,
    owner: 'Technical Office',
    events: tcrs.flatMap((t) => [
      { at: t.createdAt, title: `${t.requestNumber} submitted`, by: who(null, 'Customer') },
      ...t.events
        .filter((e) => TO_STATES.has(e.status) || e.status === 'COSTING_IN_PROGRESS' || e.status === 'REJECTED')
        .map((e) => ({ at: e.at, title: `${t.requestNumber}: ${e.label}`, by: who(e.by, 'Technical Office') })),
    ]),
  };

  // 3. Costing
  const inCosting = tcrs.filter((t) => COSTING_STATES.has(String(t.state)));
  const costedTcrs = tcrs.filter((t) => PAST_COSTING.has(String(t.state)));
  const calculated = f.quotations.length > 0 || meta.calculatedAt != null;
  const costing: LifecyclePhase = {
    key: 'costing',
    title: 'Costing',
    state: inCosting.length ? 'current' : costedTcrs.length || calculated ? 'done' : tcrs.length && toOpen.length ? 'pending' : f.quotations.length ? 'done' : 'pending',
    summary: tcrs.length
      ? `${costedTcrs.length} of ${tcrs.length} custom cables costed${inCosting.length ? ` · ${inCosting.length} in costing` : ''}`
      : calculated
        ? 'Priced from the approved cost sheet'
        : 'Waiting for calculation',
    startedAt: earliest(tcrs.flatMap((t) => t.events.filter((e) => e.status === 'COSTING_IN_PROGRESS').map((e) => e.at))) || (calculated ? f.quotations[0]?.createdAt ?? null : null),
    finishedAt: inCosting.length ? null : latest(costedTcrs.map((t) => t.costedAt || t.updatedAt)) || (calculated ? f.quotations[0]?.createdAt ?? null : null),
    owner: 'Costing',
    events: tcrs.flatMap((t) =>
      t.events
        .filter((e) => COSTING_STATES.has(e.status) || e.status === 'SALES_READY')
        .map((e) => ({ at: e.at, title: `${t.requestNumber}: ${e.label}`, by: who(e.by, 'Costing') }))
    ),
  };

  // 4. Quotation
  const current = f.quotations[f.quotations.length - 1] || null;
  const quotation: LifecyclePhase = {
    key: 'quotation',
    title: 'Quotation',
    state: !current ? 'pending' : current.issuedAt ? 'done' : 'current',
    summary: !current
      ? 'No quotation yet'
      : `${current.number} V${current.versionNo} · ${current.issuedAt ? 'issued to the customer' : current.approvedAt ? 'approved, not issued' : 'draft'}`,
    startedAt: f.quotations[0]?.createdAt ?? null,
    finishedAt: current?.issuedAt ?? null,
    owner: 'Sales',
    events: f.quotations.flatMap((q) => [
      { at: q.createdAt, title: `${q.number} V${q.versionNo} created`, by: who(null, 'Sales') },
      ...(q.approvedAt ? [{ at: q.approvedAt, title: `V${q.versionNo} approved`, by: who(q.approvedBy, 'Sales') }] : []),
      ...(q.issuedAt ? [{ at: q.issuedAt, title: `V${q.versionNo} issued to the customer`, by: who(q.issuedBy, 'Sales') }] : []),
    ]),
  };

  // 5. Customer decision
  const decided = f.quotations.filter((q) => q.decision);
  const lastDecision = decided[decided.length - 1] || null;
  const accepted = lastDecision && /ACCEPT/i.test(String(lastDecision.decision));
  const decision: LifecyclePhase = {
    key: 'decision',
    title: 'Customer decision',
    state: accepted || f.orders.length ? 'done' : lastDecision ? 'blocked' : current?.issuedAt ? 'current' : 'pending',
    summary: lastDecision
      ? `${String(lastDecision.decision).toLowerCase()} on V${lastDecision.versionNo}`
      : f.orders.length
        ? 'Order placed'
        : current?.issuedAt
          ? 'Offer with the customer'
          : 'After the offer is issued',
    startedAt: current?.issuedAt ?? null,
    finishedAt: lastDecision?.decisionAt ?? (f.orders[0]?.createdAt || null),
    owner: 'Customer',
    events: decided.map((q) => ({ at: q.decisionAt || q.createdAt, title: `Customer ${String(q.decision).toLowerCase()} V${q.versionNo}`, by: who(q.decisionBy, 'Customer') })),
  };

  // 6. Sales order
  const order = f.orders[f.orders.length - 1] || null;
  const orderStatus = String(order?.status || '').toUpperCase();
  const salesOrder: LifecyclePhase = {
    key: 'sales_order',
    title: 'Sales order',
    state: !order ? 'pending' : orderStatus === 'CONFIRMED' ? 'done' : orderStatus === 'CANCELLED' ? 'blocked' : 'current',
    summary: order ? `${order.number} · ${orderStatus.toLowerCase()}` : 'Created when the customer accepts',
    startedAt: order?.createdAt ?? null,
    finishedAt: orderStatus === 'CONFIRMED' ? order?.createdAt ?? null : null,
    owner: 'Sales',
    events: f.orders.map((o) => ({ at: o.createdAt, title: `${o.number} created (${String(o.status).toLowerCase()})`, by: who(o.createdBy, 'Sales') })),
  };

  // 7. Order release
  const rel = order?.release || null;
  const release: LifecyclePhase = {
    key: 'release',
    title: 'Order release',
    state: !rel ? (orderStatus === 'CONFIRMED' ? 'current' : 'pending') : rel.stage === 'RELEASED' ? 'done' : 'current',
    summary: !rel
      ? orderStatus === 'CONFIRMED'
        ? 'PO review not started'
        : 'After the order is confirmed'
      : rel.stage === 'RELEASED'
        ? 'Released to production'
        : rel.stage === 'PO_VALIDATION'
          ? `PO review${rel.poNumber ? ` · PO ${rel.poNumber}` : ''}`
          : rel.stage === 'FINANCIAL_RELEASE'
            ? 'Finance release'
            : 'Production release',
    startedAt: rel?.events[0]?.at ?? null,
    finishedAt: rel?.releasedAt ?? null,
    owner: !rel ? 'Sales' : rel.stage === 'FINANCIAL_RELEASE' ? 'Finance' : rel.stage === 'TECHNICAL_RELEASE' ? 'Production planning' : 'Sales',
    events: (rel?.events || []).map((e) => ({
      at: e.at,
      title: `${RELEASE_ACTION_LABEL[e.action] || e.action}${e.overridden ? ' (override)' : ''}`,
      by: who(e.by, e.action === 'FINANCE_RELEASE' ? 'Finance' : e.action === 'TECHNICAL_RELEASE' ? 'Production planning' : 'Sales'),
    })),
  };

  // 8. Dispatch
  const dispatch: LifecyclePhase = {
    key: 'dispatch',
    title: 'Dispatch',
    state: rel?.stage === 'RELEASED' ? 'current' : 'pending',
    summary: f.containerStudy ? `Loading plan ${f.containerStudy.number}` : 'Loading plan from the container study',
    startedAt: rel?.releasedAt ?? null,
    finishedAt: null,
    owner: 'Logistics',
    events: f.containerStudy ? [{ at: f.containerStudy.at, title: `Container study ${f.containerStudy.number} (${f.containerStudy.status.toLowerCase()})`, by: who(null, 'Logistics') }] : [],
  };

  const phases = [inquiry, technical, costing, quotation, decision, salesOrder, release, dispatch];
  const counted = phases.filter((p) => p.state !== 'skipped');
  const done = counted.filter((p) => p.state === 'done').length;
  const currentPhase = phases.find((p) => p.state === 'current' || p.state === 'blocked') || null;
  return {
    inquiryNumber: f.inquiry.inquiryNumber,
    customerName: f.inquiry.customerName,
    progressPercent: counted.length ? Math.round((done / counted.length) * 100) : 0,
    currentPhase: currentPhase?.key ?? null,
    currentOwner: currentPhase?.owner ?? null,
    phases,
    references: {
      quotation: current ? `${current.number} V${current.versionNo}` : null,
      salesOrder: order?.number ?? null,
      salesOrderId: order?.id ?? null,
      containerStudy: f.containerStudy?.number ?? null,
    },
  };
}
