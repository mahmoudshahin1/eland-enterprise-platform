/**
 * OneFlow material prices (table sql_materials of the OneFlow data dump) as DRAFT raw material prices.
 *
 * OneFlow keeps one price per material: per tonne, in the material's currency (USD, EUR, GBP or EGP). Copper and
 * aluminium are priced from the LME, so their list price is not imported. Every other material that exists in Eland
 * becomes a DRAFT RawMaterialPrice (MT, PER_TON) that the Costing manager submits and approves in the existing flow;
 * nothing here approves a price. Re-running finds what it already created (same source, material, price, currency and
 * unit, not rejected or cancelled) and skips it. Pure domain: parsing and planning only.
 */
import { matchMaterialCodes, toElandCurrency } from './costSheetImportMapping';

export const ONEFLOW_PRICE_SOURCE = 'OneFlow material list (sql_materials)';
export const ONEFLOW_PRICE_COMMENT = 'Imported from OneFlow as a draft. Check it, then submit it for approval.';
const IMPORT_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'LE']);

export interface OneflowMaterialRow {
  code: string;
  description: string;
  /** Per tonne in `currency`; null when OneFlow has none. */
  price: number | null;
  currency: string;
  metal: string;
  /** YYYY-MM-DD of OneFlow's last change, or null. */
  changedOn: string | null;
}

/** COPY columns OneFlow's dump uses for sql_materials (the header of a pg_restore text file names them). */
const REQUIRED_COLUMNS = ['code', 'description', 'price', 'currency', 'metal'] as const;

function unescapeCopy(v: string): string {
  return v.replace(/\\(t|n|r|\\)/g, (_, c: string) => (c === 't' ? '\t' : c === 'n' ? '\n' : c === 'r' ? '\r' : '\\'));
}

/**
 * Reads the material rows from the text pg_restore writes for sql_materials (`COPY public.sql_materials (...) FROM
 * stdin;` then tab-separated rows, ending with `\.`). Throws when the file has no sql_materials block.
 */
export function parseOneflowMaterialDump(text: string): OneflowMaterialRow[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^COPY\s+(?:public\.)?sql_materials\s*\(/i.test(l));
  if (start < 0) throw new Error('No sql_materials table data found (expected the text pg_restore writes for it).');
  const columns = /\(([^)]*)\)/.exec(lines[start])![1].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  for (const c of REQUIRED_COLUMNS) {
    if (!columns.includes(c)) throw new Error(`sql_materials has no column ${c}.`);
  }
  const at = (cells: string[], name: string): string | null => {
    const v = cells[columns.indexOf(name)];
    return v === undefined || v === '\\N' ? null : unescapeCopy(v);
  };
  const rows: OneflowMaterialRow[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === '\\.') break;
    if (!line.trim()) continue;
    const cells = line.split('\t');
    const priceText = at(cells, 'price');
    const price = priceText === null || priceText.trim() === '' ? null : Number(priceText);
    const changed = columns.includes('changed_at') ? at(cells, 'changed_at') : null;
    rows.push({
      code: (at(cells, 'code') ?? '').trim(),
      description: (at(cells, 'description') ?? '').trim(),
      price: price !== null && Number.isFinite(price) ? price : null,
      currency: (at(cells, 'currency') ?? '').trim().toUpperCase(),
      metal: (at(cells, 'metal') ?? '').trim().toUpperCase(),
      changedOn: changed && /^\d{4}-\d{2}-\d{2}/.test(changed) ? changed.slice(0, 10) : null,
    });
  }
  return rows;
}

export interface ExistingPriceRow {
  rawMaterialCode: string;
  price: number | null;
  currency: string | null;
  uom: string | null;
  source: string | null;
  workflowStatus: string;
}

export interface PlannedDraftPrice {
  rawMaterialCode: string;
  price: number;
  currency: string;
  uom: 'MT';
  priceBasis: 'PER_TON';
  effectiveFrom: string | null;
  source: string;
  comment: string;
}

export type MaterialPriceAction =
  | { oneflowCode: string; action: 'create'; draft: PlannedDraftPrice }
  | { oneflowCode: string; action: 'skip'; reason: string };

const LIVE = (status: string) => !['REJECTED', 'CANCELLED', 'EXPIRED'].includes(status);
const same = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-9;

/** What the import would do for each OneFlow row (dry-run report and the --apply writes come from this). */
export function planOneflowMaterialPriceImport(
  rows: readonly OneflowMaterialRow[],
  context: { elandCodes: readonly string[]; existing: readonly ExistingPriceRow[] }
): MaterialPriceAction[] {
  const match = matchMaterialCodes(rows.map((r) => r.code), context.elandCodes);
  const elandOf = new Map(match.matched.map((m) => [m.oneflowCode, m.elandCode]));
  const ambiguous = new Set(match.ambiguous.map((a) => a.oneflowCode));
  const planned = new Set<string>();
  return rows.map((r): MaterialPriceAction => {
    const skip = (reason: string): MaterialPriceAction => ({ oneflowCode: r.code, action: 'skip', reason });
    if (!r.code) return skip('no material code');
    if (r.metal === 'AL' || r.metal === 'CU') return skip('copper / aluminium are priced from the LME');
    if (ambiguous.has(r.code)) return skip('the code matches more than one Eland raw material, or is listed twice');
    const elandCode = elandOf.get(r.code);
    if (!elandCode) return skip('not an Eland raw material');
    if (r.price === null || !(r.price > 0)) return skip('no price in OneFlow');
    const currency = toElandCurrency(r.currency);
    if (!currency || !IMPORT_CURRENCIES.has(currency)) return skip(`currency ${r.currency || 'missing'} is not supported`);
    const key = elandCode.toUpperCase();
    if (planned.has(key)) return skip('another OneFlow row already gives this material a price');
    const done = context.existing.some(
      (p) =>
        p.rawMaterialCode.toUpperCase() === key &&
        (p.source ?? '').startsWith(ONEFLOW_PRICE_SOURCE) &&
        same(p.price, r.price as number) &&
        toElandCurrency(p.currency) === currency &&
        String(p.uom ?? '').toUpperCase() === 'MT' &&
        LIVE(p.workflowStatus)
    );
    if (done) return skip('already imported');
    planned.add(key);
    return {
      oneflowCode: r.code,
      action: 'create',
      draft: {
        rawMaterialCode: elandCode,
        price: r.price,
        currency,
        uom: 'MT',
        priceBasis: 'PER_TON',
        effectiveFrom: r.changedOn,
        source: ONEFLOW_PRICE_SOURCE,
        comment: ONEFLOW_PRICE_COMMENT,
      },
    };
  });
}

/** Counts per action and per skip reason, for the report. */
export function summarizeMaterialPricePlan(plan: readonly MaterialPriceAction[]): { create: number; skip: Record<string, number> } {
  const skip: Record<string, number> = {};
  let create = 0;
  for (const a of plan) {
    if (a.action === 'create') create += 1;
    else skip[a.reason] = (skip[a.reason] ?? 0) + 1;
  }
  return { create, skip };
}
