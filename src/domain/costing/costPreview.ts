/**
 * Costing's cost preview (pure): what Costing done would lock, shaped for the Costing box before the step.
 *
 * Every number comes from the cost sheet engine run Costing done itself runs (in a dry run); this module only splits
 * the engine's own result into the parts Costing reads (metal, other materials, scrap, drums, overheads, freight)
 * and adds the lines up. The line total is the engine's total, exactly the one Costing done locks.
 */
import { roundMoney } from '../inquiryLineValue';
import type { CostSheetEstimateInput, CostSheetEstimateResult } from './costSheetTypes';
import { csAutoRule } from './costSheetScrap';
import type { CostSheetBomScrapChoices } from './costSheetBomScrap';
import type { CostPreviewFreight } from './quotationFreight';
import type { CostPreviewBomPrice, CostPreviewPriceEntry, CostPreviewRateStrip } from './costPreviewPrices';

/** The parts of a line's cost, in the quotation currency, for the whole line (all its metres). */
export interface CostPreviewParts {
  /** Copper and aluminium, priced from the metal rates. */
  metal: number;
  /** Every other raw material of the BOM. */
  otherMaterials: number;
  /** The extra material the scrap rules (or the drum cut lengths) add. */
  scrap: number;
  /** The drums (packing). */
  drums: number;
  /** Manufacturing, finance and general overheads. */
  overheads: number;
  /** Freight and insurance from the container study (0 when none is included). */
  shipping: number;
}

/** One BOM line of a costed cable, with the scrap it was costed with and whether Costing chose it. */
export interface CostPreviewBomLine {
  materialCode: string;
  description: string | null;
  kgPerKm: number;
  /** Scrap rule the line was costed with ('' = none). */
  rule: string;
  /** The rule the line takes when Costing chooses nothing. */
  autoRule: string;
  /** Scrap from the drum plan instead of the rule. */
  drum: boolean;
  /** True when Costing chose the rule or the drum tick for this line. */
  chosen: boolean;
  /** Scrap the line was costed with, in percent; null when the engine did not price the line. */
  scrapPercent: number | null;
  /** The price behind the material on the costing date, with its state. */
  price?: CostPreviewBomPrice;
  /** What one kg cost in the costing, in the cost sheet's base currency (LE); null when the engine did not price it. */
  costPerKg?: number | null;
}

/** One drum row of a cable (the Technical Office's Cutting & Drums) with Costing's standard production length. */
export interface CostPreviewDrumRow {
  drumCode: string;
  numberOfDrums: number;
  /** Length wound on each drum, metres. */
  cuttingLengthM: number;
  /** Standard production length per drum (OneFlow `cut`), metres; null when Costing entered none. */
  standardLengthM: number | null;
}

/** Why a line Costing done accepts has no full cost: no BOM, no estimate settings, or a cost sheet the engine could not work out. */
export type NotCostedCode = 'NO_BOM' | 'NO_SETTINGS' | 'NO_COST_SHEET';

export interface CostPreviewLine {
  /** The quotation line (inquiry line) id. */
  lineId?: string;
  lineNumber: number;
  materialNumber: string | null;
  description: string | null;
  /** Metres the Technical Office put on drums (Cutting & Drums). */
  metres: number;
  drums: number;
  /** Null when the line cannot be costed (see blocker). */
  costPerMetre: number | null;
  /** The line total per kilometre (what the cost sheet engine works in); null when the line cannot be costed. */
  costPerKm: number | null;
  lineTotal: number | null;
  parts: CostPreviewParts | null;
  /** What stops Costing done on this line; null when Costing done would lock it. */
  blocker: string | null;
  /** Why the line has no cost although it does not stop Costing done (a cable with no BOM); absent on every other line. */
  notCosted?: string;
  /** Which of the reasons it is, for the words beside Costing done. */
  notCostedCode?: NotCostedCode;
  /** What the engine warned about on this line; they do not stop Costing done. */
  warnings: string[];
  /** The BOM lines the engine costed, with their scrap choice (empty when the engine did not run). */
  bom?: CostPreviewBomLine[];
  /** False when the BOM is the cable's own because the engine did not run: it is shown, and its scrap cannot be chosen yet. */
  bomCosted?: boolean;
  /** The drum rows of the cable with their standard production length (drum scrap). */
  drumRows?: CostPreviewDrumRow[];
  /** True when at least one drum row has a standard production length: only then can a BOM line take scrap from drums. */
  drumScrapAvailable?: boolean;
}

export interface CostPreviewMetal {
  metal: 'Copper' | 'Aluminium';
  /** LME cash price the engine used, USD per tonne. */
  usdPerTonne: number;
  /** Where the price came from, in plain words. */
  source: string;
  /** Quote date of the price, YYYY-MM-DD; null when the quotation header gives none. */
  quoteDate: string | null;
}

export interface CostPreviewExchangeRate {
  /** One unit of this currency... */
  currency: string;
  /** ...is this many units of toCurrency (the cost sheet's base currency). */
  rate: number;
  toCurrency: string;
  source: string;
  /** Date the rate applies from, YYYY-MM-DD; null when it has no date (a rate typed on the quotation). */
  date: string | null;
}

export interface CostPreview {
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  /** When the preview was computed (ISO). */
  computedAt: string;
  /** The currency of every amount below (the quotation currency the costing uses). */
  currency: string | null;
  lines: CostPreviewLine[];
  /** Sum of the line totals of the lines that can be costed. */
  total: number | null;
  /** The freight of the whole quotation, a line of its own: `total` above is the cables only. */
  freight?: CostPreviewFreight;
  /** True when every line can be costed (Costing done would lock this preview). */
  complete: boolean;
  /**
   * Whether Costing done would pass its checks now: no quotation refusal and no line refused, exactly as the Costing
   * done checks decided. The Costing box turns Costing done off only when this is false.
   */
  costingDoneWouldPass: boolean;
  /** A reason that stops Costing done for the whole quotation (no cables), else null. */
  quotationBlocker: string | null;
  metals: CostPreviewMetal[];
  exchangeRates: CostPreviewExchangeRate[];
  /** Both metals and the exchange rates of the quotation, also when no cable can be costed. */
  rates?: CostPreviewRateStrip;
  /** Entering a missing price from here (absent: the screen offers none). */
  priceEntry?: CostPreviewPriceEntry;
  /** The active scrap rules Costing can choose for a BOM line. */
  scrapRules?: string[];
}

/** What the engine gave for one line (the same objects Costing done saves in the locked calculation). */
export interface CostPreviewEngineLine {
  /** The line total the engine computed (the one Costing done locks). */
  lineTotal: number;
  lengthMeters: number;
  input: CostSheetEstimateInput;
  result: CostSheetEstimateResult;
}

/** Splits the engine's result for one line into the parts Costing reads (quotation currency, whole line). */
export function costPreviewParts(engine: Pick<CostPreviewEngineLine, 'input' | 'result'>): CostPreviewParts {
  const { input, result } = engine;
  const q = result.quoteRate;
  const km = result.km;
  const metalCodes = new Set(input.materials.filter((m) => m.metal).map((m) => m.code));
  let metal = 0;
  let other = 0;
  let scrap = 0;
  for (const l of result.lines) {
    const base = (l.kgPerKm * l.costPerKg) / q;
    if (metalCodes.has(l.materialCode)) metal += base;
    else other += base;
    scrap += (l.kgPerKm * l.scrapFraction * l.costPerKg) / q;
  }
  return {
    metal: roundMoney(metal * km),
    otherMaterials: roundMoney(other * km),
    scrap: roundMoney(scrap * km),
    drums: roundMoney((result.drumCostPerKm / q) * km),
    overheads: roundMoney((result.costPerKm - result.materialPerKmQuote) * km),
    shipping: roundMoney(result.shipping),
  };
}

/** The BOM lines of one engine input, with the scrap they were costed with and Costing's choices. */
export function costPreviewBomLines(
  input: CostSheetEstimateInput,
  result: CostSheetEstimateResult | null,
  choices: CostSheetBomScrapChoices
): CostPreviewBomLine[] {
  return input.bom.map((b) => {
    const m = input.materials.find((x) => x.code === b.materialCode);
    const priced = result?.lines.find((l) => l.materialCode === b.materialCode);
    return {
      materialCode: b.materialCode,
      description: m?.description ?? null,
      kgPerKm: b.kg,
      rule: b.rule,
      autoRule: m ? csAutoRule({ description: m.description, metal: m.metal }, b.materialCode, input.rules) : '',
      drum: b.drum,
      chosen: Boolean(choices[b.materialCode.trim().toUpperCase()]),
      scrapPercent: priced ? Math.round(priced.scrapFraction * 100 * 1000) / 1000 : null,
    };
  });
}

/** The scrap rule names of the inputs, sorted (what Costing can choose from). */
export function scrapRuleNames(inputs: readonly CostSheetEstimateInput[]): string[] {
  return Array.from(new Set(inputs.flatMap((i) => Object.keys(i.rules)))).sort();
}

/** One line of the preview: its numbers when the engine priced it and nothing blocks it, else its blocker. */
export function costPreviewLine(input: {
  lineId?: string;
  lineNumber: number;
  materialNumber: string | null;
  description: string | null;
  metres: number;
  drums: number;
  engine: CostPreviewEngineLine | null;
  blocker: string | null;
  notCosted?: string | null;
  notCostedCode?: NotCostedCode | null;
  warnings?: readonly string[];
  bom?: readonly CostPreviewBomLine[];
  drumRows?: readonly CostPreviewDrumRow[];
}): CostPreviewLine {
  const priced = input.engine && !input.blocker ? input.engine : null;
  const km = priced ? priced.lengthMeters / 1000 : 0;
  return {
    ...(input.lineId ? { lineId: input.lineId } : {}),
    lineNumber: input.lineNumber,
    materialNumber: input.materialNumber,
    description: input.description,
    metres: input.metres,
    drums: input.drums,
    costPerMetre: priced && priced.lengthMeters > 0 ? Math.round((priced.lineTotal / priced.lengthMeters) * 10000) / 10000 : null,
    costPerKm: priced && km > 0 ? roundMoney(priced.lineTotal / km) : null,
    lineTotal: priced ? roundMoney(priced.lineTotal) : null,
    parts: priced ? costPreviewParts(priced) : null,
    blocker: priced || input.blocker || input.notCosted ? input.blocker : 'the costing engine did not price this cable',
    ...(input.notCosted && !priced && !input.blocker ? { notCosted: input.notCosted, ...(input.notCostedCode ? { notCostedCode: input.notCostedCode } : {}) } : {}),
    warnings: Array.from(new Set(input.warnings ?? [])),
    bom: [...(input.bom ?? [])],
    drumRows: [...(input.drumRows ?? [])],
    drumScrapAvailable: (input.drumRows ?? []).some((r) => r.standardLengthM != null && r.standardLengthM > 0),
  };
}

/** Notes the engine always adds that are not warnings about this cable. */
const ENGINE_NOTES: readonly RegExp[] = [/^Logistics and packing come from the CostSheet estimate/, /^ALARM: (MISSING_PRICE|PRICE_NOT_APPROVED): /];

/** Gate codes the costing also says material by material. */
const PRICE_LINE_CODES: ReadonlySet<string> = new Set(['MISSING_PRICE', 'PRICE_NOT_APPROVED']);

/**
 * What the engine warned about on a line, without its standing notes and without what already stops Costing done
 * (a drum without a price is a blocker, not a warning).
 */
export function costPreviewWarnings(
  calculationWarnings: readonly string[] | null | undefined,
  gates: ReadonlyArray<{ status: string; message: string; codes?: readonly string[] }> | null | undefined
): string[] {
  const out = (calculationWarnings ?? []).filter((w) => w && !ENGINE_NOTES.some((n) => n.test(w)));
  for (const g of gates ?? []) {
    // Each missing or not approved price already has its own line above.
    if (g.status === 'WARN' && g.codes?.length && g.codes.every((c) => PRICE_LINE_CODES.has(c))) continue;
    if (g.status === 'WARN' && !(g.codes ?? []).includes('DRUM_PRICE_MISSING') && g.message) out.push(g.message);
  }
  return Array.from(new Set(out));
}

/** Costing done passes its checks only when the quotation has cables and no line is refused (as the checks decided). */
export function costingDoneWouldPass(quotationRefusal: string | null, lineReasons: ReadonlyArray<string | null>): boolean {
  return !quotationRefusal && lineReasons.length > 0 && lineReasons.every((r) => !r);
}

/** What to do about each reason Costing done gives, in the order they are tried (first match wins). */
const FIXES: ReadonlyArray<[RegExp, string]> = [
  [/^This quotation has no cables to cost/, 'Return the quotation to the Technical Office to add its cables.'],
  [/is waiting for the Technical Office manager's approval/, "Ask the Technical Office manager to approve the new cable."],
  [/has not chosen a cable/, 'Ask the Technical Office to choose the cable for this line.'],
  [/is not in the Cable Master/, 'Add the cable to the Cable Master, or ask the Technical Office to choose another cable.'],
  [/^cable \S+ is not approved/, 'Approve the cable in the Cable Master.'],
  [/has no BOM/, 'Import the BOM of this cable.'],
  [/unresolved BOM conflicts/, 'Resolve the BOM conflicts of this cable.'],
  [/has no diameter and weight/, 'Add the diameter and weight of this cable in the Cable Master.'],
  [/saved no drums/, 'Ask the Technical Office to save the Cutting & Drums of this cable.'],
  [/^Cutting & Drums:|^cutting length .* is not valid|^the drums for .* cannot be planned|^the drums do not hold the cable/, 'Ask the Technical Office to correct the Cutting & Drums of this cable.'],
  [/^no approved raw material price/, 'Approve a price for these raw materials in Raw material prices.'],
  [/has no price in the Drum Master|have no price in the Drum Master/, 'Add the drum price in the Drum Master.'],
  [/material cost of 0/, "Check this cable's BOM and its raw material prices."],
  [/^costing cannot start/, "Check the quotation's currency, date and incoterms."],
  [/weight of one m2 is not entered/, 'Ask an administrator to enter the weight of one m2 of this material (Administration, Platform settings).'],
  [/, not kg: it is left out of the cost/, 'Change the unit of this BOM line to kg (kg per km) in the BOM of the cable.'],
  [/^costing is not ready/, 'Fix what the costing names above in the costing master data.'],
];

/** What to fix so Costing done accepts the line (or the quotation), for a reason the Costing done checks gave. */
export function costingDoneFix(reason: string): string {
  return FIXES.find(([re]) => re.test(reason))?.[1] ?? 'Fix this, then run the preview again.';
}

/** The quotation total of the lines that can be costed; complete only when every line can be and there is one. */
export function costPreviewTotal(lines: readonly CostPreviewLine[], quotationBlocker: string | null): { total: number | null; complete: boolean } {
  const priced = lines.filter((l) => l.lineTotal !== null);
  const total = priced.length ? roundMoney(priced.reduce((n, l) => n + (l.lineTotal ?? 0), 0)) : null;
  return { total, complete: !quotationBlocker && lines.length > 0 && priced.length === lines.length };
}

/** The metal header source, in plain words. */
export function metalSourceLabel(source: string | null | undefined, marketPriceId: string | null | undefined): string {
  if (source === 'INQUIRY_OVERRIDE') return 'Set on the quotation';
  if (source === 'SYSTEM_DEFAULT' || marketPriceId) return 'Published market price';
  return 'On the quotation';
}

/** Where an exchange rate came from, in plain words. */
export function exchangeRateSourceLabel(source: string): string {
  switch (source) {
    case 'GOVERNED_TABLE':
      return 'Exchange rate table';
    case 'GOVERNED_TABLE_VIA_BASE':
      return 'Exchange rate table (through the base currency)';
    case 'INQUIRY_EXCHANGE_RATE':
    case 'INQUIRY_RAW_MATERIAL_RATE':
      return 'Set on the quotation';
    default:
      return 'Exchange rate table';
  }
}

/** The metals the costed lines use (from their BOM), in a fixed order. */
export function metalsUsed(inputs: readonly CostSheetEstimateInput[]): Array<'CU' | 'AL'> {
  const used = new Set<string>();
  for (const input of inputs) {
    const inBom = new Set(input.bom.map((b) => b.materialCode));
    for (const m of input.materials) if (m.metal && inBom.has(m.code)) used.add(m.metal);
  }
  return (['CU', 'AL'] as const).filter((m) => used.has(m));
}
