/**
 * Sales order release service: PO review -> finance release -> production release -> released.
 * Rules and checks live in domain/salesOrderRelease; this file reads the data, stores decisions and audits them.
 */
import { salesOrderTotals } from './commercialCommitmentRepository';
import { soLineLengthKm, type SoLineLengthInput } from '../domain/salesOrderLineLength';
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import { seesQuantitiesOnly } from '../domain/planningView';
import { hasPermission } from '../domain/rbacEngine';
import { assertCanOpenAuditTrail, canWriteCommercialRecords } from './rbac';
import type { RequestActor } from './auth';
import { appendServerAuditTx } from './serverAudit';
import { notifyOrderReleaseHandoff } from './orderReleaseNotifications';
import { rowsInSalesScope } from './salesRecordScope';
import { revisionMarksOfOrders } from './salesOrderRevisions/salesOrderRevisionMarks';
import {
  RELEASE_STAGE_LABEL,
  RELEASE_STAGE_OWNER,
  assertCanAdvance,
  assertStage,
  evaluateFinanceChecks,
  evaluatePoChecks,
  evaluateTechnicalChecks,
  nextStage,
  previousStage,
  resolveInitialPoPrefill,
  stageAge,
  type FinanceFigures,
  type InquiryPoSource,
  type OrderFigures,
  type ReleaseCheck,
  type ReleaseStage,
} from '../domain/salesOrderRelease';

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('CONFIGURATION_REQUIRED', 'Database is not configured.');
  return prisma;
}

function actorName(actor: RequestActor) {
  return actor.name || actor.email || actor.id || 'user';
}

export function releaseCapabilities(actor: RequestActor) {
  const internal = actor.userType !== 'customer';
  return {
    view:
      internal &&
      (hasPermission(actor, 'COMMERCIAL', 'INQUIRY', 'VIEW') ||
        hasPermission(actor, 'FINANCE', 'COLLECTION', 'VIEW') ||
        hasPermission(actor, 'PRODUCTION', 'ORDER', 'VIEW')),
    // The PO release is Sales work: a role that only views quotations (Finance) does not release it.
    po: internal && hasPermission(actor, 'COMMERCIAL', 'INQUIRY', 'UPDATE') && canWriteCommercialRecords(actor),
    finance: internal && hasPermission(actor, 'FINANCE', 'COLLECTION', 'VIEW'),
    technical: internal && hasPermission(actor, 'PRODUCTION', 'ORDER', 'VIEW'),
    // False for Planning: the answers carry no price or value, and the screen leaves their places out.
    money: !seesQuantitiesOnly([...(actor.roles || []), actor.role || '']),
  };
}

function assertCap(actor: RequestActor, cap: keyof ReturnType<typeof releaseCapabilities>, what: string) {
  if (!releaseCapabilities(actor)[cap]) throw issue('UNAUTHORIZED', `Your role cannot ${what}.`);
}

const orderInclude = { lines: { orderBy: { lineNumber: 'asc' } }, release: { include: { events: { orderBy: { createdAt: 'asc' } } } } } as const;
type OrderWithRelease = Prisma.EpcSalesOrderGetPayload<{ include: typeof orderInclude }>;

/**
 * A line's km. An agreement release states the released part as its quantity (older ones keep the whole line's metres);
 * any other order reads the line's metres first (an older one states its drum count as the quantity).
 */
export function orderLineKm(order: { agreementReleaseId?: string | null }, line: SoLineLengthInput): number | null {
  const q = Number(line.quantity);
  if (order.agreementReleaseId && q > 0) return String(line.quantityUom || 'KM').toUpperCase() === 'M' ? q / 1000 : q;
  return soLineLengthKm(line);
}

/** Order total and quantity in km, from the order lines. */
export function orderFigures(
  order: Pick<OrderWithRelease, 'currency' | 'paymentTerms' | 'createdAt' | 'lines' | 'agreementReleaseId'>,
  /** The order's total with its transport and VAT (salesOrderTotals); the lines alone only when it has none. */
  total: number | null = null
): OrderFigures {
  let value = 0;
  let valueKnown = false;
  let km = 0;
  let kmKnown = false;
  for (const l of order.lines) {
    const amount = num(l.lineAmount) ?? (num(l.netPrice) != null && num(l.quantity) != null ? num(l.netPrice)! * num(l.quantity)! : null);
    if (amount != null) {
      value += amount;
      valueKnown = true;
    }
    const lineKm = orderLineKm(order, l);
    if (lineKm != null) {
      km += lineKm;
      kmKnown = true;
    }
  }
  return {
    currency: order.currency || 'USD',
    totalValue: total ?? (valueKnown ? Math.round(value * 100) / 100 : null),
    totalQuantityKm: kmKnown ? Math.round(km * 1000) / 1000 : null,
    paymentTerms: order.paymentTerms,
    orderDate: order.createdAt,
  };
}

async function figuresOf(order: OrderWithRelease): Promise<OrderFigures> {
  return orderFigures(order, (await salesOrderTotals([order])).get(order.id) ?? null);
}

async function latestFinance(customerMasterId: string | null): Promise<FinanceFigures | null> {
  if (!customerMasterId) return null;
  const snap = await db().customerFinanceSnapshot.findFirst({
    where: { customerId: customerMasterId },
    orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }],
  });
  if (!snap) return null;
  return {
    asOfDate: snap.asOfDate,
    currency: snap.currency,
    creditLimit: num(snap.creditLimit),
    creditUsed: num(snap.creditUsed),
    overdueAmount: num(snap.overdueAmount),
    paymentTerms: snap.paymentTerms,
    source: snap.source,
  };
}

async function technicalChecksFor(order: OrderWithRelease): Promise<ReleaseCheck[]> {
  const materials = [...new Set(order.lines.map((l) => (l.materialNumber || '').trim()).filter(Boolean))];
  const cables = materials.length
    ? await db().cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true } })
    : [];
  const known = new Set(cables.map((c) => c.materialNumber));
  const bomCounts = new Map<string, number>();
  if (known.size) {
    const grouped = await db().cableBomLine.groupBy({
      by: ['cableMaterialNumber'],
      where: { cableMaterialNumber: { in: [...known] } },
      _count: { _all: true },
    });
    for (const g of grouped) bomCounts.set(g.cableMaterialNumber, g._count._all);
  }
  return evaluateTechnicalChecks(
    order.lines.map((l) => {
      const mat = (l.materialNumber || '').trim();
      return {
        lineNumber: l.lineNumber,
        description: l.itemDescription,
        materialNumber: mat || null,
        quantityKm: orderLineKm(order, l),
        inCableMaster: known.has(mat),
        bomLineCount: bomCounts.get(mat) ?? 0,
      };
    })
  );
}

function presentRelease(order: OrderWithRelease, extra: { poChecks: ReleaseCheck[]; financeChecks: ReleaseCheck[]; technicalChecks: ReleaseCheck[]; finance: FinanceFigures | null; figures: OrderFigures }) {
  const r = order.release!;
  const stage = r.stage as ReleaseStage;
  const age = stageAge(stage, r.stageStartedAt);
  return {
    salesOrder: {
      id: order.id,
      salesOrderNumber: order.salesOrderNumber,
      customerName: order.customerName,
      customerReference: order.customerReference,
      status: order.status,
      currency: order.currency,
      paymentTerms: order.paymentTerms,
      incoterms: order.incoterms,
      inquiryId: order.inquiryId,
      quotationId: order.quotationId,
      createdAt: order.createdAt,
      lines: order.lines.map((l) => ({
        lineNumber: l.lineNumber,
        materialNumber: l.materialNumber,
        description: l.itemDescription,
        quantity: orderLineKm(order, l),
        quantityUom: 'KM',
        lineAmount: num(l.lineAmount),
        drumType: l.drumType,
        drumQuantity: num(l.drumQuantity),
        cuttingLengthMeters: num(l.cuttingLengthMeters),
      })),
      figures: extra.figures,
    },
    release: {
      id: r.id,
      stage,
      stageLabel: RELEASE_STAGE_LABEL[stage],
      owner: RELEASE_STAGE_OWNER[stage],
      stageStartedAt: r.stageStartedAt,
      hoursInStage: Math.round(age.hours * 10) / 10,
      targetHours: age.targetHours,
      late: age.late,
      po: {
        poNumber: r.poNumber,
        poDate: r.poDate,
        poValue: num(r.poValue),
        poCurrency: r.poCurrency,
        poQuantityKm: num(r.poQuantityKm),
        poNote: r.poNote,
      },
      workOrders: (r.workOrdersJson as unknown[]) || [],
      returnedReason: r.returnedReason,
      releasedAt: r.releasedAt,
      events: r.events.map((e) => ({
        id: e.id,
        action: e.action,
        fromStage: e.fromStage,
        toStage: e.toStage,
        overridden: e.overridden,
        note: e.note,
        actorName: e.actorName,
        createdAt: e.createdAt,
      })),
    },
    checks: { po: extra.poChecks, finance: extra.financeChecks, technical: extra.technicalChecks },
    finance: extra.finance,
  };
}

async function loadOrder(salesOrderId: string): Promise<OrderWithRelease> {
  const order = await db().epcSalesOrder.findUnique({ where: { id: salesOrderId }, include: orderInclude });
  if (!order) throw issue('NOT_FOUND', 'Sales order not found.');
  return order;
}

async function loadInquiryPoSource(order: Pick<OrderWithRelease, 'inquiryId' | 'quotationId'>): Promise<InquiryPoSource | null> {
  let inquiryId = order.inquiryId;
  if (!inquiryId && order.quotationId) {
    const quotation = await db().commercialQuotation.findUnique({
      where: { id: order.quotationId },
      select: { inquiryId: true },
    });
    inquiryId = quotation?.inquiryId ?? null;
  }
  if (!inquiryId) return null;
  const inquiry = await db().commercialInquiry.findUnique({
    where: { id: inquiryId },
    select: { id: true, inquiryNumber: true, commercialMetadata: true },
  });
  if (!inquiry) return null;
  return {
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    commercialMetadata: inquiry.commercialMetadata,
  };
}

/** Creates the release record the first time a confirmed order is opened, pre-filling PO once if present on the inquiry. */
async function ensureRelease(order: OrderWithRelease, actor: RequestActor): Promise<OrderWithRelease> {
  if (!order.release) {
    if (order.status !== 'CONFIRMED') {
      throw issue('CONFLICT', `Only confirmed sales orders enter release; ${order.salesOrderNumber} is ${order.status}.`);
    }
    const inquiry = await loadInquiryPoSource(order);
    const prefill = resolveInitialPoPrefill(null, [], inquiry);
    await db().$transaction(async (tx) => {
      const created = await tx.salesOrderRelease.create({
        data: {
          salesOrderId: order.id,
          stage: 'PO_VALIDATION',
          createdBy: actorName(actor),
          ...(prefill ? { poNumber: prefill.poNumber } : {}),
        },
      });
      await tx.salesOrderReleaseEvent.create({
        data: { releaseId: created.id, action: 'STARTED', toStage: 'PO_VALIDATION', actorId: actor.id, actorName: actorName(actor) },
      });
      if (prefill) {
        await tx.salesOrderReleaseEvent.create({
          data: {
            releaseId: created.id,
            action: 'PREFILL_PO',
            toStage: 'PO_VALIDATION',
            note: prefill.note,
            payloadJson: prefill.payload as Prisma.InputJsonValue,
            actorId: actor.id,
            actorName: actorName(actor),
          },
        });
      }
    });
    return loadOrder(order.id);
  }

  // One-way first-open pre-fill fallback if a release record already existed with no PO yet and no prior PO action.
  if (!order.release.poNumber) {
    const inquiry = await loadInquiryPoSource(order);
    const prefill = resolveInitialPoPrefill(order.release.poNumber, order.release.events, inquiry);
    if (prefill) {
      await db().$transaction(async (tx) => {
        await tx.salesOrderRelease.update({
          where: { id: order.release!.id },
          data: { poNumber: prefill.poNumber },
        });
        await tx.salesOrderReleaseEvent.create({
          data: {
            releaseId: order.release!.id,
            action: 'PREFILL_PO',
            fromStage: order.release!.stage,
            toStage: order.release!.stage,
            note: prefill.note,
            payloadJson: prefill.payload as Prisma.InputJsonValue,
            actorId: actor.id,
            actorName: actorName(actor),
          },
        });
      });
      return loadOrder(order.id);
    }
  }

  return order;
}

export async function getRelease(actor: RequestActor, salesOrderId: string) {
  assertCap(actor, 'view', 'view order release');
  const order = await ensureRelease(await loadOrder(salesOrderId), actor);
  return present(actor, order);
}

async function present(actor: RequestActor, order: OrderWithRelease) {
  const r = order.release!;
  const figures = await figuresOf(order);
  const finance = await latestFinance(order.customerMasterId);
  const poChecks = evaluatePoChecks(
    { poNumber: r.poNumber, poDate: r.poDate, poValue: num(r.poValue), poCurrency: r.poCurrency, poQuantityKm: num(r.poQuantityKm) },
    figures
  );
  const financeChecks = evaluateFinanceChecks(figures, finance);
  const technicalChecks = await technicalChecksFor(order);
  const out = presentRelease(order, { poChecks, financeChecks, technicalChecks, finance, figures });
  // A customer's credit figures are for Sales and Finance; Planning reads the order without them.
  const caps = releaseCapabilities(actor);
  if (caps.po || caps.finance) return out;
  return { ...out, checks: { ...out.checks, finance: [] }, finance: undefined };
}

/** Queue of confirmed orders with their release stage (orders never opened show as PO review). */
export async function listReleaseQueue(actor: RequestActor, stage?: string) {
  assertCap(actor, 'view', 'view order release');
  const confirmed = await db().epcSalesOrder.findMany({
    where: { status: 'CONFIRMED' },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, release: true },
    orderBy: { createdAt: 'desc' },
    take: 300,
  });
  // Sales follows the orders of its own quotations; Finance and Planning release every order.
  const orders = await rowsInSalesScope(actor, confirmed, (o) => o.inquiryId, (o) => o.createdBy);
  // R13-10B: each order shows its revision (Rev.0, Rev.1, ...) and whether an amendment waits for the owner's approval.
  const marks = await revisionMarksOfOrders(db(), orders.map((o) => o.id));
  const totals = await salesOrderTotals(orders);
  const rows = orders.map((o) => {
    const st = (o.release?.stage as ReleaseStage) || 'PO_VALIDATION';
    const started = o.release?.stageStartedAt || o.createdAt;
    const age = stageAge(st, started);
    const f = orderFigures(o, totals.get(o.id) ?? null);
    return {
      salesOrderId: o.id,
      salesOrderNumber: o.salesOrderNumber,
      customerName: o.customerName,
      currency: f.currency,
      totalValue: f.totalValue,
      totalQuantityKm: f.totalQuantityKm,
      lineCount: o.lines.length,
      stage: st,
      stageLabel: RELEASE_STAGE_LABEL[st],
      owner: RELEASE_STAGE_OWNER[st],
      stageStartedAt: started,
      hoursInStage: Math.round(age.hours * 10) / 10,
      late: age.late,
      returnedReason: o.release?.returnedReason || null,
      started: Boolean(o.release),
      ...marks.get(o.id)!,
    };
  });
  const counts = { PO_VALIDATION: 0, FINANCIAL_RELEASE: 0, TECHNICAL_RELEASE: 0, RELEASED: 0 } as Record<ReleaseStage, number>;
  for (const r of rows) counts[r.stage] += 1;
  return {
    rows: stage ? rows.filter((r) => r.stage === stage) : rows,
    counts,
    capabilities: releaseCapabilities(actor),
  };
}

type TxClient = Prisma.TransactionClient;

async function record(
  tx: TxClient,
  actor: RequestActor,
  order: OrderWithRelease,
  input: { action: string; fromStage?: string | null; toStage?: string | null; overridden?: boolean; note?: string | null; payload?: unknown }
) {
  await tx.salesOrderReleaseEvent.create({
    data: {
      releaseId: order.release!.id,
      action: input.action,
      fromStage: input.fromStage ?? null,
      toStage: input.toStage ?? null,
      overridden: input.overridden ?? false,
      note: input.note ?? null,
      payloadJson: input.payload === undefined ? undefined : (input.payload as Prisma.InputJsonValue),
      actorId: actor.id,
      actorName: actorName(actor),
    },
  });
  await appendServerAuditTx(tx as never, {
    actorId: actor.id,
    actorName: actorName(actor),
    entity: 'EpcSalesOrder',
    entityId: order.id,
    action: `ORDER_RELEASE_${input.action}`,
    oldValue: input.fromStage ? { stage: input.fromStage } : undefined,
    newValue: input.toStage ? { stage: input.toStage } : undefined,
    message: `${order.salesOrderNumber}: ${input.action.replace(/_/g, ' ').toLowerCase()}${input.overridden ? ' (override)' : ''}${input.note ? ` — ${input.note}` : ''}`,
  });
}

export interface PoInput {
  poNumber?: string | null;
  poDate?: string | null;
  poValue?: number | string | null;
  poCurrency?: string | null;
  poQuantityKm?: number | string | null;
  poNote?: string | null;
}

function poData(input: PoInput) {
  const d = input.poDate ? new Date(input.poDate) : null;
  return {
    poNumber: input.poNumber?.toString().trim() || null,
    poDate: d && !Number.isNaN(d.getTime()) ? d : null,
    poValue: num(input.poValue),
    poCurrency: input.poCurrency?.toString().trim().toUpperCase() || null,
    poQuantityKm: num(input.poQuantityKm),
    poNote: input.poNote?.toString().trim() || null,
  };
}

export async function savePurchaseOrder(actor: RequestActor, salesOrderId: string, input: PoInput) {
  assertCap(actor, 'po', 'record purchase orders');
  const order = await ensureRelease(await loadOrder(salesOrderId), actor);
  assertStage(order.release!.stage as ReleaseStage, 'PO_VALIDATION');
  await db().$transaction(async (tx) => {
    await tx.salesOrderRelease.update({ where: { id: order.release!.id }, data: poData(input) });
    await record(tx, actor, order, { action: 'SAVE_PO', note: input.poNumber ? `PO ${input.poNumber}` : null });
  });
  return present(actor, await loadOrder(salesOrderId));
}

async function advance(
  actor: RequestActor,
  salesOrderId: string,
  expected: ReleaseStage,
  action: string,
  checksFor: (o: OrderWithRelease) => Promise<ReleaseCheck[]>,
  overrideReason?: string | null,
  extraData?: (o: OrderWithRelease) => Prisma.SalesOrderReleaseUpdateInput
) {
  const order = await ensureRelease(await loadOrder(salesOrderId), actor);
  // A release already opened does not move on once its order is no longer confirmed.
  if (order.status !== 'CONFIRMED') throw issue('CONFLICT', `Only confirmed sales orders enter release; ${order.salesOrderNumber} is ${order.status}.`);
  assertStage(order.release!.stage as ReleaseStage, expected);
  const checks = await checksFor(order);
  const { overridden } = assertCanAdvance(checks, overrideReason);
  const to = nextStage(expected)!;
  const checkField = expected === 'PO_VALIDATION' ? 'poCheckJson' : expected === 'FINANCIAL_RELEASE' ? 'financeCheckJson' : 'technicalCheckJson';
  await db().$transaction(async (tx) => {
    await tx.salesOrderRelease.update({
      where: { id: order.release!.id },
      data: {
        stage: to,
        stageStartedAt: new Date(),
        returnedReason: null,
        [checkField]: checks as unknown as Prisma.InputJsonValue,
        ...(to === 'RELEASED' ? { releasedAt: new Date() } : {}),
        ...(extraData ? extraData(order) : {}),
      },
    });
    await record(tx, actor, order, { action, fromStage: expected, toStage: to, overridden, note: overrideReason?.trim() || null, payload: { checks } });
  });
  // rc7: hand-off to the next owner (bell + e-mail to that owner only).
  await notifyOrderReleaseHandoff({
    handoff: to === 'FINANCIAL_RELEASE' ? 'PO_VALIDATED' : to === 'TECHNICAL_RELEASE' ? 'FINANCE_RELEASED' : 'RELEASED_TO_PRODUCTION',
    salesOrderId: order.id,
    salesOrderNumber: order.salesOrderNumber,
    customerName: order.customerName,
    customerMasterId: (order as { customerMasterId?: string | null }).customerMasterId ?? null,
    createdBy: (order as { createdBy?: string | null }).createdBy ?? null,
    toStage: to,
  });
  return present(actor, await loadOrder(salesOrderId));
}

export async function validatePurchaseOrder(actor: RequestActor, salesOrderId: string, input: PoInput & { overrideReason?: string | null }) {
  assertCap(actor, 'po', 'validate purchase orders');
  const order = await ensureRelease(await loadOrder(salesOrderId), actor);
  assertStage(order.release!.stage as ReleaseStage, 'PO_VALIDATION');
  if (input && Object.keys(input).some((k) => k.startsWith('po'))) {
    await db().salesOrderRelease.update({ where: { id: order.release!.id }, data: poData(input) });
  }
  return advance(actor, salesOrderId, 'PO_VALIDATION', 'VALIDATE_PO', async (o) => {
    const r = o.release!;
    return evaluatePoChecks(
      { poNumber: r.poNumber, poDate: r.poDate, poValue: num(r.poValue), poCurrency: r.poCurrency, poQuantityKm: num(r.poQuantityKm) },
      await figuresOf(o)
    );
  }, input.overrideReason);
}

export async function financeRelease(actor: RequestActor, salesOrderId: string, overrideReason?: string | null) {
  assertCap(actor, 'finance', 'release orders financially');
  return advance(
    actor,
    salesOrderId,
    'FINANCIAL_RELEASE',
    'FINANCE_RELEASE',
    async (o) => evaluateFinanceChecks(orderFigures(o), await latestFinance(o.customerMasterId)),
    overrideReason
  );
}

export interface WorkOrderInput {
  lineNumber: number;
  plannedFinish?: string | null;
}

export async function technicalRelease(actor: RequestActor, salesOrderId: string, input: { overrideReason?: string | null; workOrders?: WorkOrderInput[] }) {
  assertCap(actor, 'technical', 'release orders to production');
  const planned = new Map((input.workOrders || []).map((w) => [Number(w.lineNumber), w.plannedFinish || null]));
  return advance(
    actor,
    salesOrderId,
    'TECHNICAL_RELEASE',
    'TECHNICAL_RELEASE',
    technicalChecksFor,
    input.overrideReason,
    (o) => ({
      workOrdersJson: o.lines.map((l) => ({
        workOrder: `${o.salesOrderNumber}-${String(l.lineNumber).padStart(2, '0')}`,
        lineNumber: l.lineNumber,
        materialNumber: l.materialNumber,
        description: l.itemDescription,
        quantity: orderLineKm(o, l),
        quantityUom: 'KM',
        drums: l.drumType ? `${num(l.drumQuantity) ?? ''} × ${l.drumType}`.trim() : null,
        plannedFinish: planned.get(l.lineNumber) || null,
      })) as unknown as Prisma.InputJsonValue,
    })
  );
}

export async function returnRelease(actor: RequestActor, salesOrderId: string, reason: string) {
  const order = await ensureRelease(await loadOrder(salesOrderId), actor);
  const stage = order.release!.stage as ReleaseStage;
  const cap = stage === 'PO_VALIDATION' ? 'po' : stage === 'FINANCIAL_RELEASE' ? 'finance' : 'technical';
  if (stage === 'RELEASED') throw issue('CONFLICT', 'A released order cannot be returned here; raise a change with Planning.');
  assertCap(actor, cap, 'return this order');
  const text = (reason || '').trim();
  if (text.length < 10) throw issue('VALIDATION_FAILED', 'Give a reason of at least 10 characters.');
  const to = previousStage(stage);
  await db().$transaction(async (tx) => {
    await tx.salesOrderRelease.update({ where: { id: order.release!.id }, data: { stage: to, stageStartedAt: new Date(), returnedReason: text } });
    await record(tx, actor, order, { action: 'RETURN', fromStage: stage, toStage: stage === 'PO_VALIDATION' ? 'SALES' : to, note: text });
  });
  await notifyOrderReleaseHandoff({
    handoff: 'RETURNED',
    salesOrderId: order.id,
    salesOrderNumber: order.salesOrderNumber,
    customerName: order.customerName,
    customerMasterId: (order as { customerMasterId?: string | null }).customerMasterId ?? null,
    createdBy: (order as { createdBy?: string | null }).createdBy ?? null,
    toStage: stage === 'PO_VALIDATION' ? 'SALES' : to,
    reason: text,
  });
  return present(actor, await loadOrder(salesOrderId));
}

/** Audit trail for the order-release and commercial entities, newest first. */
const COSTING_AUDIT_ENTITIES = [
  'RawMaterial',
  'RawMaterialPrice',
  'MarketMetalPrice',
  'MetalCostComponent',
  'CommercialPricingRule',
  'CableBomLine',
  'CableBom',
  'ScrapRule',
  'CostSheetParameter',
  'CommercialQuotation',
];

export async function listCommercialAudit(actor: RequestActor, input: {
  q?: string;
  entity?: string;
  actorId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
  limit?: number;
}) {
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The audit trail is for internal users.');
  const allowed =
    hasPermission(actor, 'ADMIN', 'SECURITY', 'VIEW') ||
    hasPermission(actor, 'COMMERCIAL', 'QUOTATION', 'APPROVE') ||
    hasPermission(actor, 'FINANCE', 'COLLECTION', 'VIEW') ||
    hasPermission(actor, 'REPORT', 'REPORT', 'VIEW') ||
    // rc6: the Costing workspace's "Audit Trail" entry opens this global trail.
    hasPermission(actor, 'COSTING', 'COSTING_RUN', 'VIEW');
  if (!allowed) throw issue('UNAUTHORIZED', 'Your role cannot view the audit trail.');
  // The audit trail page is the administrator's, the Auditor's and the Costing team's (as its menu entry).
  assertCanOpenAuditTrail(actor);
  const take = Math.min(Math.max(Number(input.pageSize) || Number(input.limit) || 50, 1), 300);
  const page = Math.max(Number(input.page) || 1, 1);
  const q = (input.q || '').trim();
  const entityFilter =
    // "Costing" is a group filter: every costing master-data entity (CostingFormula, RawMaterialPrice, ...).
    input.entity === 'Costing'
      ? { OR: [{ entity: { startsWith: 'Costing' } }, { entity: { in: COSTING_AUDIT_ENTITIES } }] }
      : input.entity
        ? { entity: input.entity }
        : {};
  const textFilter = q
    ? {
        OR: [
          { message: { contains: q, mode: 'insensitive' as const } },
          { action: { contains: q, mode: 'insensitive' as const } },
          { actorName: { contains: q, mode: 'insensitive' as const } },
          { entityId: { contains: q } },
        ],
      }
    : {};
  const atFilter = input.from || input.to ? {
    at: {
      ...(input.from && !Number.isNaN(Date.parse(input.from)) ? { gte: new Date(input.from) } : {}),
      ...(input.to && !Number.isNaN(Date.parse(input.to)) ? { lte: new Date(input.to) } : {}),
    },
  } : {};
  const actorFilter = input.actorId ? { actorId: input.actorId } : {};
  const where = { AND: [entityFilter, textFilter, atFilter, actorFilter] };
  const [total, events] = await Promise.all([
    db().auditEvent.count({ where }),
    db().auditEvent.findMany({
      where,
      skip: (page - 1) * take,
      take: take + 1,
      orderBy: { at: 'desc' },
    }),
  ]);
  const hasNext = events.length > take;
  const pageEvents = events.slice(0, take);
  const entities = await db().auditEvent.groupBy({ by: ['entity'], _count: { _all: true }, orderBy: { _count: { entity: 'desc' } }, take: 30 });
  return {
    events: pageEvents.map((e) => ({
      id: e.id,
      at: e.at,
      actorName: e.actorName,
      entity: e.entity,
      entityId: e.entityId,
      action: e.action,
      message: e.message,
    })),
    entities: entities.map((e) => ({ entity: e.entity, count: e._count._all })),
    total,
    page,
    pageSize: take,
    hasNext,
  };
}
