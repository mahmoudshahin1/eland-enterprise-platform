/**
 * R13-14.5: Costing enters a missing raw material price or drum price from inside the quotation, and a Costing manager
 * approves or rejects a price typed there. A typed price counts in this quotation at once (with an alarm) and
 * nowhere else before it is approved (src/domain/costing/quotationPrice.ts). Nothing approved is changed from here.
 *
 * Every write needs the quotation to be with Costing (loadVersionWithCosting) and today's price rights (rbac.ts),
 * runs in one transaction with its audit entry, and takes the quotation's row first, so two people typing the same
 * material leave one waiting price.
 */
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { GIVEN_BY_PROCUREMENT } from '../bomAccess';
import {
  assertCanApproveRawMaterialPrice,
  assertCanManageCostingConfiguration,
  assertCanProposeRawMaterialPrice,
} from '../rbac';
import { appendServerAuditTx } from '../serverAudit';
import { createUserNotification } from '../userNotificationService';
import { deliverQuotationNotice } from '../quotationNoticeDelivery';
import { disabledChannelsFor } from '../notificationEventChannels';
import { displayInquiryNumber } from '../../domain/inquiryPortalLifecycle';
import { notificationPaths } from '../../domain/notificationTargets';
import { priceBasisFromPriceUom } from '../../domain/priceUom';
import { bomPriceFromLookup, canEnterPrice } from '../../domain/costing/costPreviewPrices';
import {
  checkTypedDrumPrice,
  checkTypedPrices,
  isWaitingPrice,
  priceAmountText,
  priceForQuotation,
  quotationPriceKey,
  storedAmount,
  typedPricePeriod,
  type QuotationPriceRecord,
  type TypedPriceInput,
} from '../../domain/costing/quotationPrice';
import { normalizeCostingDate } from '../../domain/costing/costingDate';
import { loadVersionWithCosting } from '../costingPreviewService';
import { CONCURRENT_CHANGE_MESSAGE, QuotationFlowError, isConcurrentChangeAbort } from '../quotationFlowService';
import { metalOf } from './costSheetInputRepository';
import { loadCableBom } from './quotationCostingRates';
import { drumLinesOf } from './quotationPriceEntry';

type Tx = Prisma.TransactionClient;
type PriceRow = Prisma.RawMaterialPriceGetPayload<object>;
/** The quotation version Costing holds, with the day it is costed on. */
export type PricedVersion = Pick<Awaited<ReturnType<typeof loadVersionWithCosting>>, 'id' | 'inquiryNumber' | 'customerId' | 'inquiryGroupKey' | 'versionNo' | 'commercialMetadata'> & { costingDate: Date };
type Version = PricedVersion;

export const TYPED_PRICE_EVENT = 'RAW_MATERIAL_PRICE_PENDING';
const COSTING_MANAGER_ROLE = 'COSTING_MANAGER';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

function requireRight(check: (actor: RequestActor) => void, actor: RequestActor) {
  try {
    check(actor);
  } catch (err) {
    throw new QuotationFlowError((err as Error).message, 'FORBIDDEN');
  }
}

const nameOf = (actor: RequestActor) => actor.name || actor.email || 'user';
const quotationName = (version: Version) => `${displayInquiryNumber(version)} V${version.versionNo}`;
export async function loadVersionToPrice(inquiryId: string, actor: RequestActor): Promise<Version> {
  const version = await loadVersionWithCosting(inquiryId, actor);
  const { inquiryDate } = await prismaOrThrow().commercialInquiry.findUniqueOrThrow({ where: { id: version.id }, select: { inquiryDate: true } });
  return { ...version, costingDate: new Date(normalizeCostingDate(inquiryDate)) };
}

const recordOf = (p: PriceRow): QuotationPriceRecord => ({ ...p, price: p.price != null ? Number(p.price) : null });

/** One write on the quotation at a time: the row lock, and a clash said in plain words. */
export function onQuotation<T>(version: Pick<Version, 'id'>, work: (tx: Tx) => Promise<T>): Promise<T> {
  return prismaOrThrow()
    .$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
      return work(tx);
    })
    .catch((err: unknown) => {
      if (isConcurrentChangeAbort(err)) throw new QuotationFlowError(CONCURRENT_CHANGE_MESSAGE, 'CONFLICT');
      throw err;
    });
}

/** Every material code of the quotation's BOMs, upper case to the code as it is stored. */
export async function bomMaterialsOf(version: Version): Promise<Map<string, string>> {
  const lines = await prismaOrThrow().commercialInquiryLine.findMany({ where: { inquiryId: version.id }, select: { id: true, materialNumber: true }, orderBy: { lineNumber: 'asc' } });
  const codes = new Map<string, string>();
  for (const line of lines) {
    if (!line.materialNumber) continue;
    for (const b of (await loadCableBom(line.materialNumber, line.id, version.costingDate)).lines) codes.set(b.materialCode.toUpperCase(), b.materialCode);
  }
  return codes;
}

type Period = { effectiveFrom: Date | null; effectiveTo: Date | null };
/** Whether two prices share a day. */
const samePeriod = (a: Period, b: Period): boolean =>
  (a.effectiveFrom?.getTime() ?? -Infinity) <= (b.effectiveTo?.getTime() ?? Infinity) && (b.effectiveFrom?.getTime() ?? -Infinity) <= (a.effectiveTo?.getTime() ?? Infinity);

/** Approves a waiting price inside the caller's transaction; the reason in words when it cannot be approved. */
async function approveTx(tx: Tx, price: PriceRow, version: Version, actor: RequestActor): Promise<string | null> {
  // Two approvals of one material wait for each other here, so two overlapping prices are never both approved.
  await tx.$queryRaw`SELECT code FROM "RawMaterial" WHERE code = ${price.rawMaterialCode} FOR UPDATE`;
  const approved = await tx.rawMaterialPrice.findMany({ where: { rawMaterialCode: price.rawMaterialCode, workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true } });
  // Whatever its currency or unit: with two approved prices on one day the costing can use neither.
  const clash = approved.find((p) => samePeriod(p, price));
  if (clash) {
    const day = (d: Date | null | undefined, none: string) => (d ? d.toISOString().slice(0, 10) : none);
    return `${price.rawMaterialCode} already has an approved price for these days (${priceAmountText(recordOf(clash))}, from ${day(clash.effectiveFrom, 'the start')} to ${day(clash.effectiveTo, 'no end')}). Change it in Raw Material Prices.`;
  }
  await tx.rawMaterialPrice.update({
    where: { id: price.id },
    data: { workflowStatus: 'APPROVED', approvedBy: nameOf(actor), approvedAt: new Date(), updatedBy: nameOf(actor) },
  });
  await tx.rawMaterial.update({ where: { code: price.rawMaterialCode }, data: { priceStatus: 'CONFIGURED' } });
  await auditPrice(tx, price, version, actor, 'APPROVE', 'APPROVED', `${price.rawMaterialCode}: ${priceAmountText(recordOf(price))} approved`);
  return null;
}

function auditPrice(tx: Tx, price: PriceRow, version: Version, actor: RequestActor, action: string, status: string, what: string, comment?: string) {
  return appendServerAuditTx(tx, {
    actorId: actor.id,
    actorName: nameOf(actor),
    entity: 'RawMaterialPrice',
    entityId: price.id,
    action,
    oldValue: action === 'CREATE' ? undefined : { status: price.workflowStatus },
    newValue: { status, quotation: quotationName(version), inquiryId: version.id, price: priceAmountText(recordOf(price)), ...(comment ? { comment } : {}) },
    message: `${what} in quotation ${quotationName(version)}`,
  });
}

/** Saves one typed price as waiting for approval, in place of the one the person saw waiting. */
export async function saveTypedPriceTx(tx: Tx, input: TypedPriceInput, code: string, version: Version, actor: RequestActor, from: 'COSTING' | 'PROCUREMENT' = 'COSTING'): Promise<PriceRow> {
  const key = quotationPriceKey(version);
  const { costingDate } = version;
  const [material, rows] = await Promise.all([
    tx.rawMaterial.findUnique({ where: { code } }),
    tx.rawMaterialPrice.findMany({ where: { rawMaterialCode: code } }),
  ]);
  if (!material) throw new QuotationFlowError(`${code} is not in Raw Materials. Add it there first.`, 'INVALID_STATE');
  if (metalOf(material)) throw new QuotationFlowError(`${code} is priced from the LME. Enter it in the metal prices.`, 'INVALID_STATE');
  const current = rows.filter((r) => r.status === 'ACTIVE' && r.isCurrent).map(recordOf);
  const { state } = bomPriceFromLookup(priceForQuotation(code, costingDate, current, key), current, costingDate);
  if (!canEnterPrice(state)) {
    throw new QuotationFlowError(
      state === 'APPROVED' ? `${code} has an approved price. Change it in Raw Material Prices.` : `The approved price of ${code} cannot be used. Correct it in Raw Material Prices.`,
      'INVALID_STATE'
    );
  }
  const waiting = rows.filter((r) => r.quotationKey === key && isWaitingPrice(r));
  if (waiting.length ? !waiting.some((w) => w.id === input.replaces) : Boolean(input.replaces)) {
    throw new QuotationFlowError(`The price of ${code} was changed by someone else a moment ago. Look at it, then save again if it is still needed.`, 'CONFLICT');
  }
  for (const old of waiting) {
    await tx.rawMaterialPrice.update({ where: { id: old.id }, data: { workflowStatus: 'CANCELLED', updatedBy: nameOf(actor) } });
    await auditPrice(tx, old, version, actor, 'UPDATE', 'CANCELLED', `${code}: ${priceAmountText(recordOf(old))} replaced by a new typed price`);
  }
  const approved = rows.filter((r) => r.workflowStatus === 'APPROVED' && r.status === 'ACTIVE' && r.isCurrent);
  const { price, uom } = storedAmount(input, approved);
  const created = await tx.rawMaterialPrice.create({
    data: {
      rawMaterialCode: code,
      price,
      currency: input.currency,
      uom,
      priceBasis: priceBasisFromPriceUom(uom),
      ...typedPricePeriod(costingDate, approved),
      supplier: input.supplier || null,
      source: `${from === 'PROCUREMENT' ? GIVEN_BY_PROCUREMENT : 'Typed in'} quotation ${quotationName(version)}`,
      workflowStatus: 'SUBMITTED',
      isCurrent: true,
      revision: Math.max(0, ...rows.map((r) => r.revision)) + 1,
      temporalStatus: 'EFFECTIVE',
      createdBy: nameOf(actor),
      quotationKey: key,
    },
  });
  await auditPrice(tx, created, version, actor, 'CREATE', 'SUBMITTED', `${code}: ${priceAmountText(recordOf(created))} ${from === 'PROCUREMENT' ? 'given by Procurement' : 'typed'}`);
  // Costing found the price itself: Procurement is no longer asked for it.
  if (from === 'COSTING') await tx.materialPriceRequest.updateMany({ where: { quotationKey: key, rawMaterialCode: code, status: 'OPEN' }, data: { status: 'CANCELLED' } });
  return created;
}

export async function tellManagers(version: Version, actor: RequestActor, prices: PriceRow[]) {
  const managers = await prismaOrThrow().userAccount.findMany({
    where: { isActive: true, isLocked: false, status: 'ACTIVE', userType: 'internal', roles: { some: { role: { code: COSTING_MANAGER_ROLE } } }, ...(actor.id ? { id: { not: actor.id } } : {}) },
    select: { id: true, email: true },
  });
  const list = prices.map((p) => `${p.rawMaterialCode} ${priceAmountText(recordOf(p))}`).join('; ');
  for (const m of managers) {
    await createUserNotification({
      userAccountId: m.id,
      title: prices.length === 1 ? 'Raw material price to approve' : `${prices.length} raw material prices to approve`,
      message: `${nameOf(actor)} entered ${list} in quotation ${quotationName(version)}. It counts in that quotation until you approve or reject it.`,
      eventCode: TYPED_PRICE_EVENT,
      entityType: 'CommercialInquiry',
      entityId: version.id,
      link: notificationPaths.costingQuotation(version.id),
    });
  }
  // The mail names no amount, and opens the prices page: it lists the waiting prices also after the quotation has left Costing.
  const off = await disabledChannelsFor(TYPED_PRICE_EVENT).catch(() => new Set<'EMAIL' | 'WHATSAPP' | 'BELL'>());
  await deliverQuotationNotice(
    managers,
    {
      title: prices.length === 1 ? `Material price to approve: ${quotationName(version)}` : `${prices.length} material prices to approve: ${quotationName(version)}`,
      message: `${nameOf(actor)} entered the price of ${prices.map((p) => p.rawMaterialCode).join(', ')} in quotation ${quotationName(version)}. Until you approve or reject it, Sales needs a manager's reason to approve the offer.`,
      link: notificationPaths.costingMaterialPrices(),
      eventCode: TYPED_PRICE_EVENT,
      entityId: version.id,
    },
    new Set([...off, 'BELL' as const]),
    { email: true, emailFailure: '[quotationMissingPrice] mail not queued (prices kept)' }
  );
}

export interface TypedPricesSaved {
  saved: Array<{ materialCode: string; priceId: string; approved: boolean }>;
  /** Why a price the manager asked to approve stayed waiting. */
  notApproved: string[];
}

/** Saves one or several typed prices; a Costing manager can approve them in the same press. All of them, or none. */
export async function typeQuotationMaterialPrices(inquiryId: string, body: unknown, actor: RequestActor): Promise<TypedPricesSaved> {
  const version = await loadVersionToPrice(inquiryId, actor);
  const approve = (body as { approve?: unknown } | null)?.approve === true;
  requireRight(assertCanProposeRawMaterialPrice, actor);
  if (approve) requireRight(assertCanApproveRawMaterialPrice, actor);
  const checked = checkTypedPrices(body);
  if (checked.ok === false) throw new QuotationFlowError(checked.error, 'VALIDATION_FAILED');
  const bom = await bomMaterialsOf(version);
  const inputs = checked.prices.map((p) => ({ input: p, code: bom.get(p.materialCode.toUpperCase()) }));
  const stranger = inputs.find((i) => !i.code);
  if (stranger) throw new QuotationFlowError(`${stranger.input.materialCode} is not in the BOM of a cable of this quotation.`, 'VALIDATION_FAILED');

  const result = await onQuotation(version, async (tx) => {
    const out: TypedPricesSaved & { waiting: PriceRow[] } = { saved: [], notApproved: [], waiting: [] };
    // One order for everybody, so two saves never wait for each other's rows.
    for (const { input, code } of [...inputs].sort((a, b) => a.code!.localeCompare(b.code!))) {
      const row = await saveTypedPriceTx(tx, input, code!, version, actor);
      const refusal = approve ? await approveTx(tx, row, version, actor) : null;
      const approved = approve && !refusal;
      out.saved.push({ materialCode: code!, priceId: row.id, approved });
      if (refusal) out.notApproved.push(refusal);
      if (!approved) out.waiting.push(row);
    }
    return out;
  });
  if (result.waiting.length) await tellManagers(version, actor, result.waiting).catch((err) => console.error('[quotationMissingPrice] managers not told', err));
  return { saved: result.saved, notApproved: result.notApproved };
}

/** A Costing manager approves or rejects (with a reason) a price typed in this quotation. */
export async function decideQuotationMaterialPrice(inquiryId: string, priceId: string, body: unknown, actor: RequestActor): Promise<{ priceId: string; decision: 'APPROVED' | 'REJECTED' }> {
  const version = await loadVersionToPrice(inquiryId, actor);
  requireRight(assertCanApproveRawMaterialPrice, actor);
  const { decision, reason: rawReason } = (body ?? {}) as { decision?: unknown; reason?: unknown };
  if (decision !== 'approve' && decision !== 'reject') throw new QuotationFlowError('Choose Approve or Reject.', 'VALIDATION_FAILED');
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (decision === 'reject' && !reason) throw new QuotationFlowError('Say why the price is rejected.', 'REASON_REQUIRED');

  return onQuotation(version, async (tx) => {
    // The price's own row too: it can be decided on the Raw Material Prices screen at the same moment.
    await tx.$queryRaw`SELECT id FROM "RawMaterialPrice" WHERE id = ${priceId} FOR UPDATE`;
    const price = await tx.rawMaterialPrice.findUnique({ where: { id: priceId } });
    if (!price || price.quotationKey !== quotationPriceKey(version)) throw new QuotationFlowError('This price was not typed in this quotation.', 'NOT_FOUND');
    if (!isWaitingPrice(price)) throw new QuotationFlowError(`The price of ${price.rawMaterialCode} was already decided or replaced.`, 'CONFLICT');
    if (decision === 'approve') {
      const refusal = await approveTx(tx, price, version, actor);
      if (refusal) throw new QuotationFlowError(refusal, 'INVALID_STATE');
      return { priceId, decision: 'APPROVED' as const };
    }
    await tx.rawMaterialPrice.update({ where: { id: priceId }, data: { workflowStatus: 'REJECTED', comment: reason, updatedBy: nameOf(actor) } });
    await auditPrice(tx, price, version, actor, 'REJECT', 'REJECTED', `${price.rawMaterialCode}: ${priceAmountText(recordOf(price))} rejected`, reason);
    return { priceId, decision: 'REJECTED' as const };
  });
}

/** The price of a drum on this quotation that has none. It works at once, as on the drum prices screen. */
export async function typeQuotationDrumPrice(inquiryId: string, body: unknown, actor: RequestActor): Promise<{ drumCode: string }> {
  const version = await loadVersionToPrice(inquiryId, actor);
  requireRight(assertCanManageCostingConfiguration, actor);
  const checked = checkTypedDrumPrice(body);
  if (checked.ok === false) throw new QuotationFlowError(checked.error, 'VALIDATION_FAILED');
  const { drumCode, price, currency } = checked;
  if (!(await drumLinesOf(version.id)).has(drumCode)) throw new QuotationFlowError(`Drum ${drumCode} is not on a cable of this quotation.`, 'VALIDATION_FAILED');
  await onQuotation(version, async (tx) => {
    const drum = await tx.drumMaster.findUnique({ where: { drumCode }, select: { id: true } });
    if (!drum) throw new QuotationFlowError(`Drum ${drumCode} is not in the Drum Master.`, 'INVALID_STATE');
    // Only a drum with no price: a price that is there is never changed from a quotation.
    const { count } = await tx.drumMaster.updateMany({ where: { id: drum.id, unitPrice: null }, data: { unitPrice: price, priceCurrency: currency } });
    if (count === 0) throw new QuotationFlowError(`Drum ${drumCode} already has a price. Change it in the drum prices.`, 'CONFLICT');
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: nameOf(actor),
      entity: 'DrumMaster',
      entityId: drum.id,
      action: 'UPDATE',
      oldValue: { unitPrice: null },
      newValue: { unitPrice: price, priceCurrency: currency, quotation: quotationName(version), inquiryId: version.id },
      message: `Drum ${drumCode}: price ${price} ${currency} typed in quotation ${quotationName(version)}`,
    });
  });
  return { drumCode };
}
