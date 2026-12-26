/**
 * Who reads a cable's bill of materials: which materials go in it, how much of each, scrap and their prices. The one place this is decided.
 *
 *  - Technical Office: it builds the BOM.
 *  - Costing: once the Technical Office has released the quotation to it. A customer's own request never takes that step.
 *  - The roles of BOM_ALSO_FOR_NOW.
 *  - Nobody else: Sales keeps the cost totals, a customer keeps the status of the calculation.
 */
import { maySeeCosts, maySeeMaterialPrices } from '../domain/accessPolicy';
import { QUOTATION_FREIGHT_META_KEY, freightAmountOnly } from '../domain/costing/quotationFreight';
import { LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../domain/inquiryLineAttachments';
import { BOM_SCRAP_META_KEY } from '../domain/costing/costSheetBomScrap';
import { BOM_ROW_LABEL } from '../domain/nearestCable';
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

/**
 * Owner decision, 24 Dec 2026: the BOM list and everything that names a cable's materials is closed to Sales. Planning, Finance and the other
 * roles that never needed it are not part of that decision; to close it to them too, answer `!canReadBom(actor)` here.
 */
export function bomClosedToSales(actor: RequestActor): boolean {
  return flowActorRoles(actor).sales && !canReadBom(actor);
}

/** The detail of a custom cable request for this reader: Sales keeps the cable and its values, without the materials. The cable's own record is not touched. */
export function customCableDetailFor<T extends { bom: unknown[]; bomVersion: unknown }>(actor: RequestActor, detail: T): T & { bomHidden?: true } {
  return bomClosedToSales(actor) ? { ...detail, bom: [], bomVersion: null, bomHidden: true } : detail;
}

/** The comparison with the nearest released cable for this reader: Sales keeps every row but the one that names materials. */
export function nearestCableFor<T extends { nearest: { bomOverlapPercent: number | null } | null; rows: Array<{ label: string }> }>(actor: RequestActor, view: T): T {
  if (!bomClosedToSales(actor)) return view;
  return { ...view, nearest: view.nearest && { ...view.nearest, bomOverlapPercent: null }, rows: view.rows.filter((row) => row.label !== BOM_ROW_LABEL) };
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
  const rows = [...rowsOf(result.materialBreakdown), ...rowsOf(result.unpricedMaterials), ...rowsOf(input?.materials), ...rowsOf(input?.bom), ...rowsOf(estimate?.lines), ...rowsOf(estimate?.priceAlarms), ...rowsOf(sheet?.errors)];
  const words = rows.flatMap((r) => [r.rawMaterialCode, r.rawMaterialDesc, r.materialCode, r.code, r.description]);
  return [...new Set(words.filter((w): w is string => typeof w === 'string' && w.trim().length > 1).map((w) => w.toLowerCase()))];
}

const ABOUT_A_MATERIAL = /raw materials?\b|\bRM\b|\bBOM\b|bill of materials|Gate [234] Failed|Unpriced|Missing price:|\bscrap\b/i;
/** What a message may start with: "ALARM: ", then an error code of the estimate ("FX_NOT_CONFIGURED: "). Neither names a material. */
const ALARM_OR_ERROR_CODE = /^\s*(?:ALARM:\s+)?(?:[A-Z]+(?:_[A-Z]+)+:\s+)?/;
/** A code before the reason, as the material engine writes it: "RM-12: No exchange rate for EUR (FX_RATE_MISSING)." */
const LEADING_CODE = /^[A-Z0-9][A-Z0-9._/-]{2,}\s*:\s+/;

/** One message for a reader without the BOM: word for word, or without the code it starts with, or (when it is about a material) the neutral line. */
function messageWithoutMaterial(message: string, words: string[]): string {
  const start = ALARM_OR_ERROR_CODE.exec(message)?.[0] ?? '';
  const reason = message.slice(start.length).replace(LEADING_CODE, '');
  const text = reason.toLowerCase();
  if (ABOUT_A_MATERIAL.test(reason) || words.some((w) => text.includes(w))) return MATERIAL_DATA_NOT_READY;
  return start + reason;
}

/**
 * The messages of a costing for a reader without the BOM. One that speaks of a material becomes one neutral line; any other keeps its real
 * reason (a missing exchange rate, a drum without a price), without a material's code in front of it.
 */
export function messagesWithoutMaterials(messages: unknown, result?: unknown): string[] {
  const words = materialWords(objectOf(result) ?? {});
  const texts = (Array.isArray(messages) ? messages : []).filter((m): m is string => typeof m === 'string');
  return [...new Set(texts.map((m) => messageWithoutMaterial(m, words)))];
}

/** What Sales reads of an estimate: the totals per km and per line, the margin, and the exchange rates. No scrap rule and no price bracket. */
const ESTIMATE_TOTALS = [
  'drumCostPerKm', 'materialPerKmQuote', 'materialPerKmBase', 'overheadFraction', 'costPerKm', 'pricePerKm', 'km', 'totalPrice', 'totalCost', 'shipping', 'insuranceCharged',
  'grandPrice', 'grandCost', 'markup', 'quoteRate', 'usdRate', 'basis', 'quoteCurrency', 'marginMode', 'margin', 'ratesUsed',
] as const;
const only = (source: Json, keys: readonly string[]): Json => Object.fromEntries(keys.filter((k) => k in source).map((k) => [k, source[k]]));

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
  // The metal rates of the copper and aluminium layers are the estimate's own input; the freight and packing layers stay.
  const extension = objectOf(copy.extensionLayers);
  if (extension) copy.extensionLayers = only(extension, ['logistics', 'packing']);
  const sheet = objectOf(copy.costSheet);
  if (sheet) {
    const input = objectOf(sheet.input);
    const estimate = objectOf(sheet.result);
    copy.costSheet = {
      ...sheet,
      ...(input ? { input: { drums: rowsOf(input.drums).map((d) => only(d, ['count', 'size', 'len'])) } } : {}),
      ...(estimate ? { result: { ...only(estimate, ESTIMATE_TOTALS), materialLinesHidden: true } } : {}),
      ...(Array.isArray(sheet.warnings) ? { warnings: messagesWithoutMaterials(sheet.warnings, source) } : {}),
      ...(Array.isArray(sheet.errors) ? { errors: alarmsWithoutMaterials(sheet.errors, source) } : {}),
    };
  }
  return copy as T;
}

/** A stored costing run (or a list row of one): Sales keeps the run and its cost, without the material lines behind it. */
export function costingRunFor<T extends { costingLines?: unknown[] }>(actor: RequestActor, run: T): T {
  return bomClosedToSales(actor) ? { ...run, costingLines: [] } : run;
}

/** A V2 costing run and where its cost came from: Sales keeps the cost and the plans; the BOM lines and the material prices it used go. */
export function v2CostingRunFor<T extends { blockingReasons?: unknown; lineage?: unknown }>(actor: RequestActor, run: T): T {
  if (!bomClosedToSales(actor)) return run;
  const { governedBomLineIds: _lines, rawMaterialPriceIds: _prices, ...lineage } = objectOf(run.lineage) ?? {};
  return { ...run, lineage, ...('blockingReasons' in run ? { blockingReasons: messagesWithoutMaterials(run.blockingReasons) } : {}) };
}

/** The costing behind an offer's lines: Sales keeps the totals of each calculation. */
export function quotationCostingFor<T extends { lines: Array<{ calculation: { outputSnapshot: unknown; referenceSnapshot: unknown } | null }> }>(actor: RequestActor, costing: T): T {
  if (!bomClosedToSales(actor)) return costing;
  return {
    ...costing,
    lines: costing.lines.map((line) => ({
      ...line,
      calculation: line.calculation && { ...line.calculation, outputSnapshot: costingTotalsOnly(line.calculation.outputSnapshot), referenceSnapshot: null },
    })),
  };
}

/** The new cable the Technical Office is building on a quotation line: Sales reads the cable, not what it is made of. */
export function pendingCableFor<T extends { bomLines: unknown[] }>(actor: RequestActor, cable: T): T {
  return bomClosedToSales(actor) ? { ...cable, bomLines: [] } : cable;
}

function withoutScrapChoices(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutScrapChoices);
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== BOM_SCRAP_META_KEY).map(([key, item]) => [key, key === QUOTATION_FREIGHT_META_KEY ? freightAmountOnly(item) : withoutScrapChoices(item)]));
}

/** A commercial record for this reader. Costing's scrap choice is stored in the quotation's own metadata, by material code: Sales does not receive it, at any depth. Of the freight Sales reads the amount, not the rates. */
export function commercialRecordFor<T>(actor: RequestActor, record: T): T {
  const kept = actor.userType !== 'internal' || readsCosts(actor) ? record : (withoutCosts(record) as T);
  return bomClosedToSales(actor) ? (withoutScrapChoices(kept) as T) : kept;
}

/** Costs and margins are for Costing, and for Sales on its own quotations. */
export function readsCosts(actor: RequestActor): boolean {
  return actor.userType === 'internal' && maySeeCosts([...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])]);
}

const COST_KEY = /cost|margin|mark_?-?up/i;
/** What the customer pays for the way to them has "cost" in some names too, and belongs to the price. */
const PRICE_OF_SHIPPING_KEY = /freight|shipping|shipment|delivery/i;
const isAmount = (value: unknown) =>
  typeof value === 'number' || (typeof value === 'string' && /^-?[\d.,]+%?$/.test(value.trim())) || (typeof value === 'object' && value !== null && typeof (value as { toFixed?: unknown }).toFixed === 'function');

/** Beside a selling price these give the margin away under other names. */
const MARGIN_BY_ANOTHER_NAME: ReadonlySet<string> = new Set(['percentageValue', 'baseSellingPrice', 'resolutionReason', 'approvalReason', 'freightAtCost', 'pricingRuleType']);

/** Every amount that is a cost or a margin goes, at any depth. Names, states and ids stay: the pages show how far Costing is. */
function withoutCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, MARGIN_BY_ANOTHER_NAME.has(key) ? null : COST_KEY.test(key) && !PRICE_OF_SHIPPING_KEY.test(key) && isAmount(item) ? null : withoutCosts(item)]));
}

/** The header's own metal prices are for whoever fills the header to complete: those messages stay word for word (the page looks for them). */
const HEADER_METAL = /copper price|alumini?um price|published cash ask/i;

/** The reasons of a "calculate the whole inquiry" answer for a reader without the BOM. */
export function calculationReasonsWithoutMaterials(messages: string[], result: unknown): string[] {
  return (messages || []).flatMap((m) => (HEADER_METAL.test(m) ? [m] : messagesWithoutMaterials([m], result)));
}

interface CalculateAnswer { gates: Array<{ message: string }>; blockingReasons: string[]; optionalWarnings: string[]; lines: Array<{ blockingReasons: string[] }>; unpricedMaterials?: unknown }

/** The answer of "calculate the whole inquiry": Sales keeps the result and its price warnings; the materials without a price go. */
export function calculateAnswerFor<T extends CalculateAnswer>(actor: RequestActor, result: T): T {
  if (!bomClosedToSales(actor)) return result;
  const reasons = (messages: string[]) => calculationReasonsWithoutMaterials(messages, result);
  const { unpricedMaterials: _unpriced, ...kept } = result;
  return {
    ...kept,
    gates: result.gates.map((gate) => ({ ...gate, message: reasons([gate.message])[0] ?? '' })),
    blockingReasons: reasons(result.blockingReasons),
    optionalWarnings: reasons(result.optionalWarnings),
    lines: result.lines.map((line) => ({ ...line, blockingReasons: reasons(line.blockingReasons) })),
  } as T;
}

/** An event of an inquiry's activity: Sales reads the reasons a calculation stopped, without the material a reason names. */
export function activityEventFor<T>(actor: RequestActor, event: T): T {
  if (!bomClosedToSales(actor)) return commercialRecordFor(actor, event);
  const row = objectOf(commercialRecordFor(actor, event));
  const stored = objectOf(row?.newValue);
  if (!row || !stored) return row ? (row as T) : event;
  const newValue: Json = { ...stored };
  for (const key of ['blockingReasons', 'warnings']) if (Array.isArray(newValue[key])) newValue[key] = messagesWithoutMaterials(newValue[key]);
  if (Array.isArray(newValue.gates)) newValue.gates = rowsOf(newValue.gates).map((gate) => ({ ...gate, message: messagesWithoutMaterials([gate.message])[0] ?? '' }));
  return { ...row, newValue } as T;
}

export const MATERIAL_PRICE_MESSAGE = 'Material prices are for Costing.';

export function readsMaterialPrices(actor: RequestActor): boolean {
  return actor.userType === 'internal' && maySeeMaterialPrices([...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])]);
}

/** A raw material for whoever works with it: the Technical Office reads everything but its price. */
export function rawMaterialFor<T extends { price?: number | null; currency?: string }>(actor: RequestActor, material: T): T & { priceHidden?: true } {
  return readsMaterialPrices(actor) ? material : { ...material, price: null, currency: undefined, priceHidden: true };
}

/** One row of the import history: Sales reads that the import was made and its counts, not its notes, which may name a cable's materials. */
export function importBatchFor<T extends { rows: unknown[]; errorsJson: unknown; warningsJson: unknown; dataType?: string }>(actor: RequestActor, batch: T): T {
  return bomClosedToSales(actor) || (batch.dataType === 'raw_materials' && !readsMaterialPrices(actor)) ? { ...batch, rows: [], errorsJson: [], warningsJson: [] } : batch;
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
