/**
 * Costing's cost preview on screen (pure): number and date formats, the cost parts shown as columns, the
 * plain-words lines for prices, rates, warnings and what stops Costing done, and whether Costing done is on. The
 * numbers and the pass / refuse decision come from the server.
 */
import type {
  BomScrapInput,
  CostPreview,
  CostPreviewBomLine,
  CostPreviewDrumRow,
  CostPreviewLine,
  CostPreviewParts,
  DrumStandardLengthInput,
} from '../../services/quotationFlowApiService';
import type { CostPreviewBomPrice } from '../../domain/costing/costPreviewPrices';
import { costingDoneFix, type NotCostedCode } from '../../domain/costing/costPreview';
import { parseNoDrumPriceWarning } from '../../domain/costing/drumPriceWarning';
import { DRUM_STANDARD_LENGTH_MAX_M } from '../../domain/costing/costSheetDrumStandardLength';

/** Where Costing enters what the strip or a BOM line says is missing. */
export const METAL_PRICES_HREF = '/internal/costing?tab=market_metal_pricing';
export const EXCHANGE_RATES_HREF = '/internal/costing?tab=exchange_rates';
export const RAW_MATERIAL_PRICES_HREF = '/internal/costing?tab=raw_material_prices';

export const COST_PREVIEW_STALE = 'Something changed. Press Calculate.';

/** Up to this many cables, every BOM is open when the quotation opens. */
export const BOM_OPEN_UP_TO = 5;

export const COST_PREVIEW_LABEL = 'Preview: not saved. Costing done saves and locks it.';

/** The cost parts, in the order the cost builds up, with their column titles. */
export const COST_PART_COLUMNS: ReadonlyArray<{ key: keyof CostPreviewParts; title: string }> = [
  { key: 'metal', title: 'Copper / aluminium' },
  { key: 'otherMaterials', title: 'Other materials' },
  { key: 'scrap', title: 'Scrap' },
  { key: 'drums', title: 'Drums' },
  { key: 'overheads', title: 'Overheads' },
  { key: 'shipping', title: 'Freight & insurance' },
];

const MONEY = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const METRES = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const RATE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export const money = (n: number | null | undefined): string => (n == null ? '—' : MONEY.format(n));
export const rateNumber = (n: number): string => RATE.format(n);
export const metres = (n: number): string => `${METRES.format(n)} m`;

/** A YYYY-MM-DD day as "10 Dec 2026". */
export function dayText(day: string | null | undefined): string | null {
  if (!day) return null;
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "2,150.00 USD per tonne"; null when there is no figure to show. */
export function bomPriceText(p: CostPreviewBomPrice | undefined): string | null {
  return p?.price == null ? null : `${MONEY.format(p.price)} ${p.currency ?? ''}${p.per ? ` per ${p.per}` : ''}`.replace(/\s+/g, ' ').trim();
}

/** The day a price applies from, or ended. */
export function bomPriceDate(p: CostPreviewBomPrice | undefined): string {
  const day = dayText(p?.date);
  return day ? (p!.state === 'EXPIRED' ? `ended ${day}` : day) : '—';
}

/** A material the costing counts as 0 for want of a price it can use. */
export const priceIsMissing = (p: CostPreviewBomPrice | undefined): boolean => Boolean(p && p.state !== 'LME' && p.state !== 'APPROVED' && p.state !== 'NOT_APPROVED');

/** The materials with no price that can be entered here, each once, in the order of the cables. */
export function materialsToPrice(preview: CostPreview): Array<{ materialCode: string; description: string | null }> {
  const out = new Map<string, { materialCode: string; description: string | null }>();
  for (const b of preview.lines.flatMap((l) => l.bom ?? [])) {
    if (b.price?.metal) continue;
    if ((b.price?.state === 'MISSING' || b.price?.state === 'EXPIRED') && !out.has(b.materialCode)) out.set(b.materialCode, { materialCode: b.materialCode, description: b.description });
  }
  return Array.from(out.values());
}

const hasPriceToApprove = (preview: CostPreview): boolean => preview.lines.some((l) => (l.bom ?? []).some((b) => b.price?.state === 'NOT_APPROVED'));

const lineName = (l: { lineNumber: number; materialNumber: string | null }) => `Line ${l.lineNumber}${l.materialNumber ? ` (${l.materialNumber})` : ''}`;

export interface PreviewProblem {
  /** "Line 2 (CD-NOBOM)", or "Quotation" for the whole quotation. */
  where: string;
  text: string;
  /** What to fix (problems that stop Costing done only). */
  fix?: string;
}

/** What stops Costing done, one item each (the whole quotation first), with what to fix. */
export function blockerItems(preview: CostPreview): PreviewProblem[] {
  const lines = preview.lines.filter((l) => l.blocker).map((l) => ({ where: lineName(l), text: l.blocker!, fix: costingDoneFix(l.blocker!) }));
  return preview.quotationBlocker
    ? [{ where: 'Quotation', text: preview.quotationBlocker, fix: costingDoneFix(preview.quotationBlocker) }, ...lines]
    : lines;
}

/** What the costing warned about, one item each; these do not stop Costing done. */
export function warningItems(preview: CostPreview): PreviewProblem[] {
  return preview.lines.flatMap((l) => (l.warnings ?? []).map((w) => ({ where: lineName(l), text: w })));
}

/** Whether a price, a metal price or an exchange rate the quotation needs is missing (Costing done raises an alarm for it). */
export function hasMissingPrice(preview: CostPreview): boolean {
  return (
    preview.lines.some((l) => (l.bom ?? []).some((b) => priceIsMissing(b.price)) || l.warnings?.some((w) => parseNoDrumPriceWarning(w))) ||
    Boolean(preview.rates?.metals.some((m) => m.used && m.usdPerTonne == null) || preview.rates?.exchangeRates.some((r) => r.rate == null))
  );
}

/** One sentence per reason a line has no full cost; none of them stops Costing done. */
const NOT_COSTED_NOTES: ReadonlyArray<[NotCostedCode, string]> = [
  ['NO_BOM', 'has no BOM and no cost. It does not stop Costing done, but the offer cannot be issued until the BOM is imported and the quotation is costed again.'],
  ['NO_SETTINGS', 'is costed on its materials only: no Costing Estimate Setting is active, so overheads, freight and drums are missing. It does not stop Costing done; a Sales manager must approve the price with a reason.'],
  ['NO_COST_SHEET', 'has no cost sheet; see the warnings above. It does not stop Costing done.'],
];

/**
 * The words beside Costing done, as the server decides it: a missing price, drum price or rate is an alarm and does not
 * stop it, nor does a cable with no BOM; a line with no drums or no diameter does, and the note names it. The button itself is never off: the
 * server checks again when it is pressed.
 */
export function costingDoneState(preview: CostPreview | null): { disabled: boolean; note: string; refused?: boolean } {
  if (preview && !preview.costingDoneWouldPass) {
    const items = blockerItems(preview).map((b) => `${b.where}: ${b.text}`);
    const more = items.length > 3 ? ` And ${items.length - 3} more above.` : '';
    return { disabled: false, refused: true, note: `Costing done will be refused until this is fixed. ${items.slice(0, 3).map((t) => t.replace(/\.?$/, '.')).join(' ')}${more}` };
  }
  const notes = NOT_COSTED_NOTES.flatMap(([code, words]) => {
    const lines = (preview?.lines ?? []).filter((l) => l.notCosted && (l.notCostedCode ?? 'NO_BOM') === code);
    return lines.length ? [`${lines.map(lineName).join(', ')} ${words}`] : [];
  });
  if (notes.length) return { disabled: false, note: notes.join(' ') };
  if (preview && hasMissingPrice(preview)) {
    return { disabled: false, note: 'A missing price or rate counts as 0, with an alarm. It does not stop Costing done.' };
  }
  if (preview?.freight?.canEnter && preview.freight.total === null) {
    return { disabled: false, note: 'The freight is not entered, so the offer will not carry it. Enter it, or press No freight. It does not stop Costing done.' };
  }
  if (preview && hasPriceToApprove(preview)) {
    return { disabled: false, note: 'A price typed here is not approved yet. It counts, with an alarm. It does not stop Costing done.' };
  }
  return { disabled: false, note: 'Costing done builds the cutting and drum plans, locks this costing and sends the quotation back to Sales.' };
}

export const COST_PREVIEW_NOT_RUN = 'Press Calculate to see what Costing done would lock and anything that would stop it.';

/** The total row's caption: the whole quotation, or only the lines that can be costed. */
export function totalCaption(preview: CostPreview): string {
  if (preview.complete) {
    const what = preview.freight ? 'Total of the cables' : 'Total for the quotation';
    return preview.currency ? `${what} (${preview.currency})` : what;
  }
  const priced = preview.lines.filter((l) => l.lineTotal !== null).length;
  return `Total of the lines that can be costed (${priced} of ${preview.lines.length})`;
}

/** Value of the scrap rule list for "the automatic rule" (a rule name can never be empty or start with two underscores). */
export const AUTO_RULE_VALUE = '__auto__';

/** The scrap rule list of one BOM line: the automatic rule (named), no rule, then every active rule. */
export function scrapRuleOptions(line: CostPreviewBomLine, rules: readonly string[]): Array<{ value: string; label: string }> {
  return [
    { value: AUTO_RULE_VALUE, label: `Automatic (${line.autoRule || 'no rule'})` },
    { value: '', label: 'No scrap rule' },
    ...rules.map((r) => ({ value: r, label: r })),
  ];
}

/** The list's value for what the line was costed with: automatic unless Costing chose a rule. */
export function scrapRuleValue(line: CostPreviewBomLine): string {
  return line.chosen && line.rule !== line.autoRule ? line.rule : AUTO_RULE_VALUE;
}

/** What to send when Costing picks a rule or ticks the drum box (the server checks it again). */
export function bomScrapInput(line: CostPreviewBomLine, change: { ruleValue?: string; drum?: boolean }): BomScrapInput {
  const ruleValue = change.ruleValue ?? scrapRuleValue(line);
  return {
    materialCode: line.materialCode,
    rule: ruleValue === AUTO_RULE_VALUE ? null : ruleValue,
    drum: change.drum ?? line.drum,
  };
}

export const scrapPercentText = (p: number | null): string => (p == null ? '—' : `${RATE.format(p)} %`);

/** Why the "Scrap from drums" tick of a BOM line is off (null: it can be changed). A ticked box can always be unticked. */
export function drumTickDisabledReason(line: Pick<CostPreviewLine, 'drumScrapAvailable'>, bom: Pick<CostPreviewBomLine, 'drum'>): string | null {
  if (bom.drum || line.drumScrapAvailable) return null;
  return 'Enter a standard production length on a drum below first.';
}

/**
 * What to send for a drum row's standard production length typed by Costing: empty clears it; otherwise a number of
 * metres not below the drum length (the server checks it again).
 */
export function drumStandardLengthInput(
  row: CostPreviewDrumRow,
  text: string
): { ok: true; input: DrumStandardLengthInput } | { ok: false; error: string } {
  const base = { drumCode: row.drumCode, cuttingLengthM: row.cuttingLengthM };
  const t = text.trim();
  if (!t) return { ok: true, input: { ...base, standardLengthM: null } };
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Enter the standard production length in metres.' };
  if (n < row.cuttingLengthM) return { ok: false, error: `It must be at least the drum length (${METRES.format(row.cuttingLengthM)} m).` };
  if (n > DRUM_STANDARD_LENGTH_MAX_M) return { ok: false, error: `It can be at most ${METRES.format(DRUM_STANDARD_LENGTH_MAX_M)} m per drum.` };
  return { ok: true, input: { ...base, standardLengthM: n } };
}

/** The drum scrap one drum row adds per drum, in metres (standard length minus drum length); null when none is set. */
export function drumScrapMetres(row: CostPreviewDrumRow): number | null {
  return row.standardLengthM == null ? null : Math.max(0, row.standardLengthM - row.cuttingLengthM);
}
