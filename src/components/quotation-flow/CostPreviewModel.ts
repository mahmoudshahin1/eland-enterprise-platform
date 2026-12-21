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
  CostPreviewExchangeRate,
  CostPreviewLine,
  CostPreviewMetal,
  CostPreviewParts,
  DrumStandardLengthInput,
} from '../../services/quotationFlowApiService';
import { costingDoneFix } from '../../domain/costing/costPreview';
import { DRUM_STANDARD_LENGTH_MAX_M } from '../../domain/costing/costSheetDrumStandardLength';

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
export const metres = (n: number): string => `${METRES.format(n)} m`;

/** A YYYY-MM-DD day as "10 Dec 2026". */
export function dayText(day: string | null | undefined): string | null {
  if (!day) return null;
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function metalText(m: CostPreviewMetal): string {
  const date = dayText(m.quoteDate);
  return `${m.metal}: ${MONEY.format(m.usdPerTonne)} USD per tonne (${m.source}${date ? `, quoted ${date}` : ', no quote date'})`;
}

export function rateText(r: CostPreviewExchangeRate): string {
  const date = dayText(r.date);
  return `1 ${r.currency} = ${RATE.format(r.rate)} ${r.toCurrency} (${r.source}${date ? `, from ${date}` : ''})`;
}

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

/**
 * Costing done mirrors the server: it is off only when a preview the server just ran says Costing done would be
 * refused. With no preview (not run, or it failed) it stays on, and the server checks again when it is pressed.
 */
export function costingDoneState(preview: CostPreview | null): { disabled: boolean; note: string } {
  if (preview && !preview.costingDoneWouldPass) {
    return {
      disabled: false,
      note: 'ALARM: Some items are missing (e.g. drums, BOM, raw material prices, or freight) and were treated as 0. You can still press Costing done to proceed.',
    };
  }
  return { disabled: false, note: 'Costing done builds the cutting and drum plans, locks this costing and sends the quotation back to Sales.' };
}

export const COST_PREVIEW_NOT_RUN = 'Run the preview to see what Costing done would lock and anything that would stop it.';

/** The total row's caption: the whole quotation, or only the lines that can be costed. */
export function totalCaption(preview: CostPreview): string {
  if (preview.complete) return preview.currency ? `Total for the quotation (${preview.currency})` : 'Total for the quotation';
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
