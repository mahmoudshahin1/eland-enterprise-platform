/**
 * Who reads a cable's bill of materials: which materials go in it, how much of each, scrap and their prices. The one place this is decided.
 *
 *  - Technical Office: it builds the BOM.
 *  - Costing: once the Technical Office has released the quotation to it. A customer's own request never takes that step.
 *  - The roles of BOM_ALSO_FOR_NOW.
 *  - Nobody else: Sales keeps the cost totals, a customer keeps the status of the calculation.
 */
import { LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../domain/inquiryLineAttachments';
import { flowActorRoles } from '../domain/quotationFlow';
import { isSalesQuotationRecord } from '../domain/salesQuotationNumber';
import type { RequestActor } from './auth';
import { getPrisma } from './db';

/** Business owner, 23 Dec 2026: "for now". Change this list to change who else reads a BOM. */
export const BOM_ALSO_FOR_NOW: readonly string[] = ['SYSTEM_ADMINISTRATOR', 'PROCUREMENT_MANAGER', 'PROCUREMENT_USER'];

export const BOM_REFUSED_MESSAGE = 'The materials of a cable are for the Technical Office and Costing.';
export const MATERIAL_DATA_NOT_READY = 'The material data of this cable is not complete. Costing completes it.';

function hasForNowRole(actor: RequestActor): boolean {
  return [...(actor.roles || []), actor.role || ''].some((r) => BOM_ALSO_FOR_NOW.includes(String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')));
}

/** The reader's role may read a BOM at all (of a cable, outside any quotation). */
export function canReadBom(actor: RequestActor): boolean {
  if (actor.userType === 'customer') return false;
  const roles = flowActorRoles(actor);
  return roles.technicalOffice || roles.costing || hasForNowRole(actor);
}

/** The reader may read the BOM inside this quotation: Costing only after the Technical Office released it (now or in an earlier round). */
export async function canReadBomOfQuotation(actor: RequestActor, inquiryIdOrNumber: string): Promise<boolean> {
  if (!canReadBom(actor)) return false;
  if (flowActorRoles(actor).technicalOffice || hasForNowRole(actor)) return true;
  const prisma = getPrisma();
  if (!prisma) return false;
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryIdOrNumber }, { inquiryNumber: inquiryIdOrNumber }] },
    select: {
      commercialMetadata: true,
      quotationFlow: { select: { stage: true, events: { where: { toStage: 'COSTING' }, take: 1, select: { id: true } } } },
    },
  });
  if (!inquiry) return false;
  if (inquiry.quotationFlow) return inquiry.quotationFlow.stage === 'COSTING' || inquiry.quotationFlow.events.length > 0;
  return !isSalesQuotationRecord(inquiry.commercialMetadata);
}

type Json = Record<string, unknown>;
const objectOf = (value: unknown): Json | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null);
const rowsOf = (value: unknown): Json[] => (Array.isArray(value) ? value.map(objectOf).filter((row): row is Json => row !== null) : []);

/** Material codes and names a costing result holds, to find them in its messages. */
function materialWords(result: Json): string[] {
  const sheet = objectOf(result.costSheet);
  const input = objectOf(sheet?.input);
  const estimate = objectOf(sheet?.result);
  const rows = [...rowsOf(result.materialBreakdown), ...rowsOf(result.unpricedMaterials), ...rowsOf(input?.materials), ...rowsOf(input?.bom), ...rowsOf(estimate?.lines)];
  const words = rows.flatMap((r) => [r.rawMaterialCode, r.rawMaterialDesc, r.materialCode, r.code, r.description]);
  return [...new Set(words.filter((w): w is string => typeof w === 'string' && w.trim().length > 1).map((w) => w.toLowerCase()))];
}

const ABOUT_A_MATERIAL = /raw materials?\b|\bRM\b|\bBOM\b|bill of materials|Gate [234] Failed|Unpriced|^\s*[A-Z0-9][A-Z0-9._/-]{2,}\s*:\s/;

/** The messages of a costing with every one that speaks of a material replaced by one neutral line. Other messages stay word for word. */
export function messagesWithoutMaterials(messages: unknown, result?: unknown): string[] {
  const words = materialWords(objectOf(result) ?? {});
  const out: string[] = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (typeof message !== 'string') continue;
    const text = message.toLowerCase();
    const kept = ABOUT_A_MATERIAL.test(message) || words.some((w) => text.includes(w)) ? MATERIAL_DATA_NOT_READY : message;
    if (!out.includes(kept)) out.push(kept);
  }
  return out;
}

/** Gate errors and price alarms of an estimate, without the material code they carry. */
function alarmsWithoutMaterials(alarms: unknown, result: Json): Json[] {
  return rowsOf(alarms).map(({ materialCode: _code, ...alarm }) => ({ ...alarm, message: messagesWithoutMaterials([alarm.message], result)[0] ?? '' }));
}

const MATERIAL_FIELDS = ['materialBreakdown', 'unpricedMaterials', 'layers', 'formulaTrace', 'gates', 'bomVersion'] as const;

/** A costing result for Sales: every total stays; the material lines, the cost by layer and the material names go. */
export function costingTotalsOnly<T>(result: T): T {
  const source = objectOf(result);
  if (!source) return result;
  const copy: Json = { ...source };
  for (const key of MATERIAL_FIELDS) delete copy[key];
  for (const key of ['blockingReasons', 'calculationWarnings'] as const) if (key in copy) copy[key] = messagesWithoutMaterials(copy[key], source);
  const totals = objectOf(copy.totals);
  if (totals) {
    const { layerTotals: _layers, ...kept } = totals;
    copy.totals = kept;
  }
  const sheet = objectOf(copy.costSheet);
  if (sheet) {
    const input = objectOf(sheet.input);
    const estimate = objectOf(sheet.result);
    copy.costSheet = {
      ...sheet,
      ...(input ? { input: { ...input, materials: [], bom: [] } } : {}),
      ...(estimate ? { result: { ...estimate, lines: [], priceAlarms: alarmsWithoutMaterials(estimate.priceAlarms, source), materialLinesHidden: true } } : {}),
      ...(Array.isArray(sheet.warnings) ? { warnings: messagesWithoutMaterials(sheet.warnings, source) } : {}),
      ...(Array.isArray(sheet.errors) ? { errors: alarmsWithoutMaterials(sheet.errors, source) } : {}),
    };
  }
  return copy as T;
}

const CUSTOMER_COSTING_FIELDS = ['status', 'costingStatus', 'errorCode', 'materialNumber', 'costingDate', 'currency', 'quantity', 'lengthMeters', 'persisted', 'incotermChargeStatus'] as const;

/** A costing result for a customer: whether their line is calculated, and why not. No material, cost, margin or internal id. */
export function costingForCustomer(result: unknown): Json {
  const source = objectOf(result) ?? {};
  const out: Json = {};
  for (const key of CUSTOMER_COSTING_FIELDS) if (key in source) out[key] = source[key];
  out.blockingReasons = messagesWithoutMaterials(source.blockingReasons, source);
  return out;
}

/** A file of a Cable Master cable: a customer opens its TDS and no other kind; internal users as before. */
export function mayOpenCableFile(actor: RequestActor, kind: string): boolean {
  return actor.userType !== 'customer' || kind === LINE_ATTACHMENT_KIND_TECHNICAL_OFFER;
}
