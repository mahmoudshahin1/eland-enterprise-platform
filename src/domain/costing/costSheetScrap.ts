/**
 * CostSheet scrap: scrap() and autoRule(). Ported 1:1 from OneFlow CostSheet.html.
 */
import type { CostSheetGateError, CostSheetScrapRules } from './costSheetTypes';

export type CostSheetScrapOutcome = { ok: true; value: number } | { ok: false; error: CostSheetGateError };

/** Scrap fraction of one rule: percent + length/order + per-cut + fixed mass (material-group sum). */
export function csScrap(
  rules: CostSheetScrapRules,
  ruleName: string,
  orderMeters: number,
  cutMeters: number,
  kgByCode: Readonly<Record<string, number>>
): CostSheetScrapOutcome {
  const o = orderMeters;
  const cut = cutMeters;
  const invalid = (message: string): CostSheetScrapOutcome => ({
    ok: false,
    error: { code: 'SCRAP_RULE_INVALID', message },
  });
  let t = 0;
  for (const c of rules[ruleName] || []) {
    if (c.kind === 'percent') t += c.value;
    else if (c.kind === 'fixed_length_m') t += c.value / o;
    else if (c.kind === 'per_cut_m') {
      if (!(cut > 0)) return invalid(`Rule ${ruleName} needs a cutting length greater than zero.`);
      t += c.value / cut;
    } else if (c.kind === 'fixed_mass_kg') {
      const k = c.group.reduce((a, x) => a + (kgByCode[x] || 0), 0);
      if (k <= 0) return invalid(`Rule ${ruleName}: the material group has no kg/km.`);
      t += c.value / k / (o / 1000);
    } else {
      return invalid(`Rule ${ruleName}: unknown scrap kind.`);
    }
  }
  return { ok: true, value: t };
}

/**
 * Two active rules of one name give the materials of that name two scraps, and only one is used: said for each name a
 * BOM line really takes. Rules of different names are for different materials and never overlap.
 */
export function scrapRuleOverlapAlarms(rules: ReadonlyArray<{ code: string; ruleName: string | null }>, usedNames: Iterable<string>): string[] {
  return Array.from(new Set(usedNames)).flatMap((name) => {
    const codes = rules.filter((r) => r.ruleName === name).map((r) => r.code).sort();
    return codes.length > 1 ? [`ALARM: Overlapping ACTIVE scrap rules (${codes.join(', ')}) for the same materials (${name}). Keep one of them active.`] : [];
  });
}

/**
 * Which scrap rule applies to a BOM line, from the material description / code and metal flag.
 * Same regex cascade as CostSheet.html autoRule(); falls back to OTHER, then to no rule.
 */
export function csAutoRule(
  material: { description?: string | null; metal?: string | null } | undefined,
  code: string,
  rules: CostSheetScrapRules
): string {
  const d = `${(material && material.description) || ''} ${code}`;
  let r = 'OTHER';
  if (/water|swell|glue|adhes|binder/i.test(d)) r = 'OTHER';
  else if (/semi[- ]?cond|conducting|semicon|\bs\.\s?c\b/i.test(d)) r = 'SEMICON';
  else if (/xlpe|cross[- ]?link/i.test(d)) r = 'XLPE';
  else if (/sheath|lshf|\bpvc\b|mdpe|hdpe|\bpe\b|compound|halogen|jacket/i.test(d)) r = 'SHEATH';
  else if (/tape|foil|laminat/i.test(d)) r = 'CU_TAPE';
  else if (/swa|armou?r|steel wire|galvani/i.test(d)) r = 'SWA';
  else if ((material && material.metal) || /rod|conductor|\bwire\b/i.test(d)) r = 'CONDUCTOR';
  return rules[r] ? r : rules.OTHER ? 'OTHER' : '';
}
