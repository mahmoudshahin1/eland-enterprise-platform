/** Markdown rendering of the OneFlow CostSheet import summary (used for the console and docs/MIGRATION report). */
import type {
  CodeMatchResult,
  DrumPriceMatch,
  IncotermInsuranceResult,
  ScrapRuleRow,
} from '../../src/domain/costing/costSheetImportMapping';
import type { SourceSection } from './oneflowCostSheetSource';

export type RowAction = 'create' | 'update' | 'unchanged' | 'skipped';

export interface ActionRow<T> {
  item: T;
  action: RowAction;
  note?: string;
}

export interface ImportSummary {
  mode: 'DRY-RUN' | 'APPLY';
  generatedAt: string;
  sources: Record<SourceSection, string>;
  warnings: string[];
  materials: {
    oneflowTotal: number;
    match: CodeMatchResult;
    elandTotal: number;
    rows: Array<ActionRow<{ oneflowCode: string; elandCode: string }>>;
  };
  scrapRules: Array<ActionRow<ScrapRuleRow>>;
  tiers: Array<ActionRow<{ minMeters: number; adjFraction: number }>>;
  settings: ActionRow<{ mohPct: number; finPct: number; gaPct: number; insuranceRate: number; fxBasis: string; marginMode: string; defaultMarginPct: number | null }> | null;
  incoterms: { result: IncotermInsuranceResult; rows: Array<ActionRow<{ elandCode: string; insuranceCharged: boolean }>> };
  fx: Array<ActionRow<{ code: string; pair: string; rate: number; basis: string; rateDate: string | null }>>;
  drums: { plansFound: number; rows: Array<ActionRow<DrumPriceMatch>> };
}

function tally(rows: Array<{ action: RowAction }>): string {
  const c: Record<RowAction, number> = { create: 0, update: 0, unchanged: 0, skipped: 0 };
  for (const r of rows) c[r.action] += 1;
  return `create ${c.create}, update ${c.update}, unchanged ${c.unchanged}, skipped ${c.skipped}`;
}

export function renderImportReport(s: ImportSummary): string {
  const L: string[] = [];
  const verb = s.mode === 'APPLY' ? 'applied' : 'would be applied';
  L.push('# CostSheet master import report', '');
  L.push(`Mode: **${s.mode}** - generated ${s.generatedAt}. Source data is read-only (OneFlow is never modified).`, '');
  L.push('## Sources', '');
  for (const [section, source] of Object.entries(s.sources)) L.push(`- ${section}: ${source}`);
  for (const w of s.warnings) L.push(`- WARNING: ${w}`);
  L.push('');

  const m = s.materials;
  L.push('## Raw material cost parameters', '');
  L.push(`OneFlow materials: ${m.oneflowTotal}. Eland raw materials: ${m.elandTotal}. Matched: ${m.match.matched.length}. Unmapped: ${m.match.unmapped.length}. Ambiguous: ${m.match.ambiguous.length}.`);
  L.push(`Rows ${verb}: ${tally(m.rows)}.`, '');
  L.push(`Matched codes (${m.match.matched.length}):`);
  L.push(m.match.matched.map((x) => (x.exact ? x.elandCode : `${x.oneflowCode}->${x.elandCode}`)).join(', ') || '(none)', '');
  L.push(`Unmapped OneFlow codes - no Eland RawMaterial, no row created (${m.match.unmapped.length}):`);
  L.push(m.match.unmapped.join(', ') || '(none)', '');
  if (m.match.ambiguous.length > 0) {
    L.push('Ambiguous / duplicate codes (skipped):');
    for (const a of m.match.ambiguous) L.push(`- ${a.oneflowCode}: ${a.candidates.join(', ')}`);
    L.push('');
  }
  const notes = m.rows.filter((r) => r.note);
  if (notes.length > 0) {
    L.push('Notes:');
    for (const r of notes) L.push(`- ${r.item.elandCode}: ${r.action} - ${r.note}`);
    L.push('');
  }

  L.push('## Scrap rules', '');
  L.push(`Rows ${verb}: ${tally(s.scrapRules)}. PERCENT values are fractions (0.002 = 0.2 %), as in OneFlow.`, '');
  for (const r of s.scrapRules) {
    const parts = r.item.parts.map((p) => `${p.kind}=${p.value}${p.materialGroup.length ? `[${p.materialGroup.join(',')}]` : ''}`).join('; ');
    L.push(`- ${r.item.code} (${r.item.ruleName}): ${r.action}${r.note ? ` - ${r.note}` : ''}; ${r.item.parts.length} part(s): ${parts}`);
    for (const sk of r.item.skipped) L.push(`  - skipped part #${sk.index}: ${sk.reason}`);
  }
  L.push('');

  L.push('## Volume tiers', '');
  L.push(`Rows ${verb}: ${tally(s.tiers)}.`, '');
  for (const t of s.tiers) L.push(`- from ${t.item.minMeters} m: adjustment ${t.item.adjFraction} (${t.action}${t.note ? ` - ${t.note}` : ''})`);
  if (s.tiers.length === 0) L.push('(no tiers in source)');
  L.push('');

  L.push('## Estimate settings', '');
  if (s.settings) {
    const st = s.settings.item;
    L.push(`${s.settings.action}${s.settings.note ? ` - ${s.settings.note}` : ''}: MOH ${st.mohPct}, finance ${st.finPct}, G&A ${st.gaPct} (fractions), insurance ${st.insuranceRate}, FX basis ${st.fxBasis}, margin mode ${st.marginMode}, default margin ${st.defaultMarginPct ?? 'none'}.`);
  } else {
    L.push('(none)');
  }
  L.push('');

  const inc = s.incoterms;
  L.push('## Incoterm insurance', '');
  L.push(`Rows ${verb}: ${tally(inc.rows)}.`);
  for (const r of inc.rows) L.push(`- ${r.item.elandCode}: insuranceCharged=${r.item.insuranceCharged} (${r.action}${r.note ? ` - ${r.note}` : ''})`);
  L.push(`OneFlow keys with no Eland incoterm: ${inc.result.unmatched.join(', ') || '(none)'}.`);
  L.push(`OneFlow aliases covered by another key: ${inc.result.aliases.map((a) => `${a.oneflowKey}->${a.elandCode}`).join(', ') || '(none)'}.`);
  L.push(`Eland incoterms without a OneFlow entry (left null = treated as insurance charged): ${inc.result.notInOneflow.join(', ') || '(none)'}.`, '');

  L.push('## Exchange rates (SELL basis, base currency LE)', '');
  L.push(`Rows ${verb}: ${tally(s.fx)}.`);
  for (const r of s.fx) L.push(`- ${r.item.code} ${r.item.pair} = ${r.item.rate} (${r.item.basis}${r.item.rateDate ? `, ${r.item.rateDate}` : ''}): ${r.action}${r.note ? ` - ${r.note}` : ''}`);
  if (s.fx.length === 0) L.push('(no FX in source)');
  L.push('');

  L.push('## Drum prices', '');
  L.push(`Drum plan price rows found in OneFlow: ${s.drums.plansFound}. Rows ${verb}: ${tally(s.drums.rows)}.`);
  if (s.drums.plansFound === 0) L.push('No drum price data exists in the OneFlow dump or seed; DrumMaster.unitPrice stays empty.');
  for (const r of s.drums.rows) {
    const d = r.item;
    L.push(`- size ${d.size} price ${d.price} EGP: ${d.status}${d.elandCode ? ` -> ${d.elandCode}` : ''} (${r.action}${r.note ? ` - ${r.note}` : ''}${d.detail ? `; ${d.detail}` : ''}; OneFlow codes: ${d.oneflowCodes.join(', ') || 'none'})`);
  }
  L.push('');
  return L.join('\n');
}
