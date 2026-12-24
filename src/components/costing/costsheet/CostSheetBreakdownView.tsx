import React from 'react';
import { AlertCircle } from 'lucide-react';
import { COST_SHEET_BASE_CURRENCY } from '../../../domain/costing/costSheetTypes';
import type { CostSheetEstimateResult } from '../../../domain/costing/costSheetTypes';
import type { CostSheetPreviewDto } from './costSheetPreviewTypes';
import { parseNoDrumPriceWarning } from '../../../domain/costing/drumPriceWarning';

const BASE = COST_SHEET_BASE_CURRENCY;

const num = (value: number, digits = 2) =>
  Number.isFinite(value) ? value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
const pct = (fraction: number, digits = 2) => `${num(fraction * 100, digits)} %`;

const Th: React.FC<{ children: React.ReactNode; right?: boolean }> = ({ children, right }) => (
  <th className={`px-2 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500 ${right ? 'text-right' : 'text-left'}`}>{children}</th>
);
const Td: React.FC<{ children: React.ReactNode; right?: boolean; strong?: boolean }> = ({ children, right, strong }) => (
  <td className={`px-2 py-1.5 text-xs tabular-nums ${right ? 'text-right' : 'text-left'} ${strong ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>{children}</td>
);

const Warning: React.FC<{ children: React.ReactNode; fix?: string }> = ({ children, fix }) => (
  <p role="status" className="flex items-start gap-1.5 rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
    <span>
      {children}
      {fix ? (
        <span className="mt-0.5 block text-[11.5px] text-amber-800">
          <b>How to fix:</b> {fix}
        </span>
      ) : null}
    </span>
  </p>
);

/**
 * rc8: one clear message per cause, with where to fix it. The same "assumed drum plan" fact used to be reported up to
 * three times (sheet flag, gate and default-plan warnings).
 */
export function explainCostWarnings(assumed: boolean, raw: string[]): Array<{ text: string; fix?: string }> {
  const out: Array<{ text: string; fix?: string }> = [];
  if (assumed) {
    out.push({
      text: 'Drum plan assumed — this line has no confirmed drum schedule yet, so the costing used a standard drum plan to estimate packing.',
      fix: 'Confirm the drums on the inquiry line (Cable lines → Cutting length & drums, by the customer or the Technical Office), then recalculate.',
    });
  }
  const seen = new Set<string>();
  for (const w of raw) {
    if (/drum plan (is|was) assumed/i.test(w)) continue;
    const unpricedDrums = parseNoDrumPriceWarning(w);
    if (unpricedDrums) {
      const key = `price:${unpricedDrums.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        text: `No price for drum ${unpricedDrums.join(', ')} — the packing (drum) cost of this line was counted as 0, so the price is too low.`,
        fix: 'Enter the drum unit price in Master data → Drum Master, then recalculate the cost.',
      });
      continue;
    }
    if (seen.has(w)) continue;
    seen.add(w);
    out.push({ text: w });
  }
  return out;
}

const SummaryRow: React.FC<{ label: string; value: string; strong?: boolean }> = ({ label, value, strong }) => (
  <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 py-1 last:border-0">
    <dt className="text-[11px] text-slate-600">{label}</dt>
    <dd className={`text-xs tabular-nums ${strong ? 'font-bold text-slate-900' : 'font-medium text-slate-800'}`}>{value}</dd>
  </div>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-1.5">
    <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</h4>
    {children}
  </section>
);

type CostSheetDrums = NonNullable<NonNullable<CostSheetPreviewDto['costSheet']>['input']>['drums'];

const DrumList: React.FC<{ drums: CostSheetDrums }> = ({ drums }) => (
  <p className="text-[11px] text-slate-500 tabular-nums">
    {drums.map((d) => `${d.count} x ${d.size} drum (${num(d.len, 0)} m each)`).join(' · ')}
  </p>
);

/** The drums of the line, in words: for a reader who gets the totals without the materials (Sales). */
function DrumCost({ result, drums }: { result: CostSheetEstimateResult; drums: CostSheetDrums }) {
  return (
    <Section title={`Drums (${BASE} per km)`}>
      <dl className="rounded-none border border-slate-200 bg-white px-3 py-1">
        <SummaryRow label="Drum cost per km" value={num(result.drumCostPerKm)} strong />
      </dl>
      {drums.length > 0 && <DrumList drums={drums} />}
    </Section>
  );
}

function Breakdown({ result, preview }: { result: CostSheetEstimateResult & { materialLinesHidden?: boolean }; preview: CostSheetPreviewDto }) {
  const q = result.quoteCurrency;
  const drums = preview.costSheet?.input?.drums ?? [];
  const rates = Object.entries(result.ratesUsed);
  return (
    <div className="space-y-3">
      {result.materialLinesHidden ? (
        <DrumCost result={result} drums={drums} />
      ) : (
      <Section title={`Bill of materials (${BASE} per km)`}>
        <div className="overflow-x-auto rounded-none border border-slate-200">
          <table className="w-full min-w-[420px] border-collapse">
            <thead className="bg-slate-50">
              <tr>
                <Th>Material</Th>
                <Th right>kg / km</Th>
                <Th right>Scrap</Th>
                <Th right>{BASE} / kg</Th>
                <Th right>Value</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.lines.map((l) => (
                <tr key={l.materialCode}>
                  <Td>
                    <span className="font-mono">{l.materialCode}</span>
                    {l.description && <span className="block max-w-[200px] truncate text-[10px] text-slate-500">{l.description}</span>}
                  </Td>
                  <Td right>{num(l.kgPerKm, 3)}</Td>
                  <Td right>
                    {pct(l.scrapFraction, 3)}
                    {l.scrapSource === 'DRUM_PLAN' && <span className="block text-[10px] text-slate-500">drum plan</span>}
                  </Td>
                  <Td right>{num(l.costPerKg, 4)}</Td>
                  <Td right strong>{num(l.lineValue)}</Td>
                </tr>
              ))}
              <tr className="bg-slate-50">
                <Td strong>Drums</Td>
                <Td right>{drums.reduce((a, d) => a + d.count, 0) || '—'}</Td>
                <Td right>—</Td>
                <Td right>—</Td>
                <Td right strong>{num(result.drumCostPerKm)}</Td>
              </tr>
            </tbody>
          </table>
        </div>
        {drums.length > 0 && <DrumList drums={drums} />}
      </Section>
      )}

      <Section title={`Cost and price (${q})`}>
        <dl className="rounded-none border border-slate-200 bg-white px-3 py-1">
          <SummaryRow label="Material and drums per km" value={num(result.materialPerKmQuote)} />
          <SummaryRow label={`Overheads (${pct(result.overheadFraction)})`} value={num(result.costPerKm - result.materialPerKmQuote)} />
          <SummaryRow label="Cost per km" value={num(result.costPerKm)} strong />
          <SummaryRow
            label={`Price per km (${result.marginMode === 'MARGIN_ON_PRICE' ? 'margin on price' : 'markup on cost'} ${pct(result.margin)})`}
            value={num(result.pricePerKm)}
            strong
          />
          <SummaryRow label={`Total cost (${num(result.km, 3)} km)`} value={num(result.totalCost)} />
          <SummaryRow label="Total price" value={num(result.totalPrice)} />
          <SummaryRow label={`Shipping${result.insuranceCharged ? ' and insurance' : ''}`} value={num(result.shipping)} />
          <SummaryRow label="Grand total cost" value={num(result.grandCost)} strong />
          <SummaryRow label="Grand total price" value={num(result.grandPrice)} strong />
          <SummaryRow label="Equivalent markup on cost" value={pct(result.markup)} />
          {!result.materialLinesHidden && <SummaryRow label="Volume tier adjustment" value={result.tier ? `${pct(result.tierAdj)} (from ${num(result.tier.min, 0)} m)` : 'None'} />}
        </dl>
      </Section>

      <Section title={`Rates used (${result.basis === 'BUY' ? 'buy' : 'sell'}, ${BASE} per unit)`}>
        <p className="text-xs text-slate-700 tabular-nums">
          {rates.length ? rates.map(([code, rate]) => `${code} ${num(rate, 4)}`).join(' · ') : `All amounts are in ${BASE}.`}
          {Number.isFinite(result.usdRate) && !result.ratesUsed.USD ? ` · USD ${num(result.usdRate, 4)}` : ''}
        </p>
      </Section>
    </div>
  );
}

/** Full CostSheet estimate of one run: BOM lines, drums, cost and price roll-up, rates and the plan/freight warnings. */
export const CostSheetBreakdownView: React.FC<{ preview: CostSheetPreviewDto }> = ({ preview }) => {
  const sheet = preview.costSheet;
  const assumed = sheet?.assumedDrumPlan ?? preview.assumedDrumPlan;
  const freight = sheet?.freightIncluded ?? preview.freightIncluded;
  const warnings = Array.from(new Set([...(sheet?.warnings ?? []), ...(preview.calculationWarnings ?? [])]));
  return (
    <div className="space-y-3">
      {freight && <Warning>Freight is included in this cost. The commercial offer does not add it again.</Warning>}
      {explainCostWarnings(Boolean(assumed), warnings).map((w) => (
        <Warning key={w.text} fix={w.fix}>
          {w.text}
        </Warning>
      ))}
      {sheet?.result ? (
        <Breakdown result={sheet.result} preview={preview} />
      ) : (
        <p className="text-xs text-slate-500">No estimate was produced. Resolve the blocked gates above and calculate again.</p>
      )}
    </div>
  );
};
