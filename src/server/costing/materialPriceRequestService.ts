/**
 * D7: Costing asks Procurement for the prices a quotation misses. The quotation never moves. Procurement's answer is saved
 * as a price typed in that quotation (quotationMissingPriceService), so it counts there at once and nowhere else until a
 * Costing manager approves it. Procurement reads the material, the note and the quotation's number: no cost, no quantity.
 */
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import { displayInquiryNumber } from '../../domain/inquiryPortalLifecycle';
import { bomPriceFromLookup, type BomPriceState } from '../../domain/costing/costPreviewPrices';
import { TYPED_PRICE_CURRENCIES, checkTypedPrices, priceForQuotation, quotationPriceKey } from '../../domain/costing/quotationPrice';
import { notificationPaths } from '../../domain/notificationTargets';
import { normalizeCostingDate } from '../../services/costingRequestService';
import { QuotationFlowError, requireActor } from '../quotationFlowService';
import { PROCUREMENT_ROLES, recipientsFor } from '../quotationFlowNotifications';
import { deliverQuotationNotice } from '../quotationNoticeDelivery';
import { disabledChannelsFor } from '../notificationEventChannels';
import type { OpenPriceRequest } from '../../services/quotationFlowApiService';
import { metalOf } from './costSheetInputRepository';
import { bomMaterialsOf, loadVersionToPrice, onQuotation, saveTypedPriceTx, tellManagers, type PricedVersion } from './quotationMissingPriceService';

export const PRICE_ASKED_EVENT = 'MATERIAL_PRICE_ASKED';
export const PRICE_ANSWERED_EVENT = 'MATERIAL_PRICE_ANSWERED';
const NOTE_MAX = 500;

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const textOf = (v: unknown) => String(v ?? '').trim();
const nameOfQuotation = (v: Pick<PricedVersion, 'inquiryNumber' | 'versionNo' | 'commercialMetadata'>) => `${displayInquiryNumber(v)} V${v.versionNo}`;

/** A notice never undoes what was saved. */
async function tell(users: string[], roles: string[], actor: RequestActor, eventCode: string, inquiryId: string, title: string, message: string, link: string) {
  try {
    const people = await recipientsFor(users, roles, actor.id!);
    await deliverQuotationNotice(people, { title, message, link, eventCode, entityId: inquiryId }, await disabledChannelsFor(eventCode), { email: true, emailFailure: '[price request] email not queued (request kept)' });
  } catch (err) {
    console.warn('[price request] notice failed (request kept)', err);
  }
}

type StoredPrice = Prisma.RawMaterialPriceGetPayload<object>;
function priceStateOf(code: string, stored: readonly StoredPrice[], costingDate: Date, key: string): BomPriceState {
  const prices = stored.map((p) => ({ ...p, price: p.price != null ? Number(p.price) : null }));
  return bomPriceFromLookup(priceForQuotation(code, costingDate, prices, key), prices, costingDate).state;
}

/** Costing asks for the missing prices of the materials named. One already asked stays as it is. */
export async function askForPrices(inquiryId: string, body: unknown, actor: RequestActor): Promise<{ asked: string[]; alreadyAsked: string[] }> {
  const version = await loadVersionToPrice(inquiryId, actor);
  const input = record(body);
  const wanted = Array.isArray(input.materialCodes) ? Array.from(new Set(input.materialCodes.map((c) => textOf(c).toUpperCase()).filter(Boolean))) : [];
  if (!wanted.length) throw new QuotationFlowError('Choose at least one material.', 'VALIDATION_FAILED');
  const note = textOf(input.note);
  if (note.length > NOTE_MAX) throw new QuotationFlowError(`The note can be at most ${NOTE_MAX} characters.`, 'VALIDATION_FAILED');
  const bom = await bomMaterialsOf(version);
  const stranger = wanted.find((c) => !bom.has(c));
  if (stranger) throw new QuotationFlowError(`${stranger} is not in the BOM of a cable of this quotation.`, 'VALIDATION_FAILED');
  const codes = wanted.map((c) => bom.get(c)!).sort();
  const key = quotationPriceKey(version);

  const result = await onQuotation(version, async (tx) => {
    const out = { asked: [] as string[], alreadyAsked: [] as string[] };
    for (const code of codes) {
      const material = await tx.rawMaterial.findUnique({ where: { code }, include: { prices: { where: { status: 'ACTIVE', isCurrent: true } } } });
      if (!material) throw new QuotationFlowError(`${code} is not in Raw Materials. Add it there first.`, 'INVALID_STATE');
      if (metalOf(material)) throw new QuotationFlowError(`${code} is priced from the LME. Enter it in the metal prices.`, 'INVALID_STATE');
      const state = priceStateOf(code, material.prices, version.costingDate, key);
      if (state !== 'MISSING' && state !== 'EXPIRED') throw new QuotationFlowError(`${code} already has a price.`, 'INVALID_STATE');
      if (await tx.materialPriceRequest.findFirst({ where: { quotationKey: key, rawMaterialCode: code, status: 'OPEN' }, select: { id: true } })) {
        out.alreadyAsked.push(code);
        continue;
      }
      await tx.materialPriceRequest.create({
        data: { quotationKey: key, inquiryId: version.id, rawMaterialCode: code, note: note || null, requestedByUserId: actor.id!, requestedByName: actor.name || actor.email || 'Costing' },
      });
      out.asked.push(code);
    }
    if (out.asked.length) {
      await appendServerAuditTx(tx, {
        actorId: actor.id, actorName: actor.name || actor.email, entity: 'MaterialPriceRequest', entityId: version.id, action: 'MATERIAL_PRICE_ASKED',
        newValue: { materialCodes: out.asked, note: note || null }, message: `Prices of ${out.asked.join(', ')} asked from Procurement for quotation ${nameOfQuotation(version)}`,
      });
    }
    return out;
  });
  if (result.asked.length) {
    const n = result.asked.length;
    await tell([], PROCUREMENT_ROLES, actor, PRICE_ASKED_EVENT, version.id, `${n === 1 ? 'A price' : `${n} prices`} asked for ${nameOfQuotation(version)}`,
      `${actor.name || 'Costing'} needs the price of ${result.asked.join(', ')} for quotation ${nameOfQuotation(version)}.${note ? `\n\n${note}` : ''}`, notificationPaths.procurementPrices());
  }
  return result;
}

function requireProcurement(actor: RequestActor) {
  if (!requireActor(actor).roles.procurement) throw new QuotationFlowError('Only Procurement answers price requests.', 'FORBIDDEN');
}

/** Every open request, oldest first. A quotation cancelled or closed since needs no price. */
export async function listPriceRequests(actor: RequestActor): Promise<{ currencies: string[]; requests: OpenPriceRequest[] }> {
  requireProcurement(actor);
  const rows = await prismaOrThrow().materialPriceRequest.findMany({
    where: { status: 'OPEN', inquiry: { status: { notIn: ['CANCELLED', 'CLOSED'] } } },
    orderBy: [{ requestedAt: 'asc' }, { rawMaterialCode: 'asc' }],
    include: { rawMaterial: { select: { description: true } }, inquiry: { select: { inquiryNumber: true, versionNo: true, commercialMetadata: true, inquiryDate: true } } },
  });
  return {
    currencies: [...TYPED_PRICE_CURRENCIES],
    requests: rows.map((r) => ({
      id: r.id,
      materialCode: r.rawMaterialCode,
      description: r.rawMaterial.description,
      quotation: nameOfQuotation(r.inquiry),
      askedBy: r.requestedByName,
      askedAt: r.requestedAt.toISOString(),
      note: r.note,
      appliesFrom: normalizeCostingDate(r.inquiry.inquiryDate).slice(0, 10),
    })),
  };
}

const DECIDED = 'This request was answered or cancelled a moment ago. Refresh the list.';

/** Procurement's prices, one or several in one save: all of them, or none. */
export async function answerPriceRequests(body: unknown, actor: RequestActor): Promise<{ answered: string[]; /** Priced elsewhere since they were asked: closed, nothing saved. */ notNeeded: string[] }> {
  requireProcurement(actor);
  const prisma = prismaOrThrow();
  const answers = Array.isArray(record(body).answers) ? (record(body).answers as unknown[]).map(record) : [];
  if (!answers.length) throw new QuotationFlowError('Enter at least one price.', 'VALIDATION_FAILED');
  const ids = answers.map((a) => textOf(a.requestId));
  if (new Set(ids).size !== ids.length) throw new QuotationFlowError('The same request is in the list twice.', 'VALIDATION_FAILED');
  const requests = await prisma.materialPriceRequest.findMany({ where: { id: { in: ids } }, include: { inquiry: true } });
  const byId = new Map(requests.map((r) => [r.id, r]));
  const checked = answers.map((a, i) => {
    const request = byId.get(ids[i]);
    if (!request) throw new QuotationFlowError('This price request was not found.', 'NOT_FOUND');
    const one = checkTypedPrices({ prices: [{ ...a, materialCode: request.rawMaterialCode, replaces: null }] });
    if (one.ok === false) throw new QuotationFlowError(one.error, 'VALIDATION_FAILED');
    return { request, price: { ...one.prices[0], supplier: textOf(a.supplier).slice(0, 200) || null } };
  });
  // One order for everybody, so two saves never wait for each other's rows.
  checked.sort((a, b) => a.request.inquiryId.localeCompare(b.request.inquiryId) || a.request.rawMaterialCode.localeCompare(b.request.rawMaterialCode));
  const versionOf = ({ inquiry }: (typeof requests)[number]): PricedVersion => ({ ...inquiry, costingDate: new Date(normalizeCostingDate(inquiry.inquiryDate)) });

  const notNeeded: string[] = [];
  const saved = await onQuotation({ id: checked[0].request.inquiryId }, async (tx) => {
    const out: Array<{ request: (typeof requests)[number]; row: Awaited<ReturnType<typeof saveTypedPriceTx>> }> = [];
    for (const { request, price } of checked) {
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${request.inquiryId} FOR UPDATE`;
      // Priced in Raw Material Prices since it was asked: the request is closed, and the other prices are still saved.
      const stored = await tx.rawMaterialPrice.findMany({ where: { rawMaterialCode: request.rawMaterialCode, status: 'ACTIVE', isCurrent: true } });
      const state = priceStateOf(request.rawMaterialCode, stored, versionOf(request).costingDate, request.quotationKey);
      if (state !== 'MISSING' && state !== 'EXPIRED' && (await tx.materialPriceRequest.updateMany({ where: { id: request.id, status: 'OPEN' }, data: { status: 'CANCELLED' } })).count === 1) {
        notNeeded.push(request.rawMaterialCode);
        continue;
      }
      const taken = await tx.materialPriceRequest.updateMany({ where: { id: request.id, status: 'OPEN' }, data: { status: 'ANSWERED', answeredByName: actor.name || actor.email || 'Procurement', answeredAt: new Date() } });
      if (taken.count !== 1) throw new QuotationFlowError(DECIDED, 'CONFLICT');
      const row = await saveTypedPriceTx(tx, price, request.rawMaterialCode, versionOf(request), actor, 'PROCUREMENT');
      await tx.materialPriceRequest.update({ where: { id: request.id }, data: { priceId: row.id } });
      out.push({ request, row });
    }
    return out;
  });

  for (const inquiryId of new Set(saved.map((s) => s.request.inquiryId))) {
    const own = saved.filter((s) => s.request.inquiryId === inquiryId);
    const version = versionOf(own[0].request);
    await tellManagers(version, actor, own.map((s) => s.row)).catch((err) => console.error('[price request] managers not told', err));
    await tell(own.map((s) => s.request.requestedByUserId), [], actor, PRICE_ANSWERED_EVENT, inquiryId, `Procurement gave ${own.length === 1 ? 'a price' : `${own.length} prices`} for ${nameOfQuotation(version)}`,
      `The price of ${own.map((s) => s.request.rawMaterialCode).join(', ')} is in quotation ${nameOfQuotation(version)}. Press Calculate to use it.`, notificationPaths.costingQuotation(inquiryId));
  }
  return { answered: saved.map((s) => s.request.rawMaterialCode), notNeeded };
}

/** Procurement cannot supply a price: Costing reads why. */
export async function declinePriceRequest(requestId: string, body: unknown, actor: RequestActor): Promise<{ id: string }> {
  requireProcurement(actor);
  const reason = textOf(record(body).reason).slice(0, NOTE_MAX);
  if (!reason) throw new QuotationFlowError('Say why there is no price.', 'REASON_REQUIRED');
  const prisma = prismaOrThrow();
  const request = await prisma.materialPriceRequest.findUnique({ where: { id: requestId }, include: { inquiry: true } });
  if (!request) throw new QuotationFlowError('This price request was not found.', 'NOT_FOUND');
  const name = nameOfQuotation(request.inquiry);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.materialPriceRequest.updateMany({
      where: { id: requestId, status: 'OPEN' },
      data: { status: 'DECLINED', declineReason: reason, answeredByName: actor.name || actor.email || 'Procurement', answeredAt: new Date() },
    });
    if (count !== 1) throw new QuotationFlowError(DECIDED, 'CONFLICT');
    await appendServerAuditTx(tx, {
      actorId: actor.id, actorName: actor.name || actor.email, entity: 'MaterialPriceRequest', entityId: requestId, action: 'MATERIAL_PRICE_DECLINED',
      newValue: { materialCode: request.rawMaterialCode, reason }, message: `Procurement has no price for ${request.rawMaterialCode} (quotation ${name}): ${reason}`,
    });
  });
  await tell([request.requestedByUserId], [], actor, PRICE_ANSWERED_EVENT, request.inquiryId, `No price for ${request.rawMaterialCode} on ${name}`, `Procurement cannot supply a price for ${request.rawMaterialCode}: ${reason}`, notificationPaths.costingQuotation(request.inquiryId));
  return { id: requestId };
}
