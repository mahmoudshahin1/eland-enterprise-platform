import React, { useState } from 'react';
import type { BomScrapInput, CostPreviewBomLine, CostPreviewLine, DrumStandardLengthInput } from '../../services/quotationFlowApiService';
import { BOM_PRICE_STATE_LABEL } from '../../domain/costing/costPreviewPrices';
import {
  bomPriceDate,
  bomPriceText,
  bomScrapInput,
  drumTickDisabledReason,
  priceIsMissing,
  rateNumber,
  scrapPercentText,
  scrapRuleOptions,
  scrapRuleValue,
} from './CostPreviewModel';
import { CostPreviewDrums } from './CostPreviewDrums';
import { BomPriceActions, BomPriceFormRow, type BomPriceForm, type CostPreviewPricing } from './CostPreviewPriceEntry';

export interface CostPreviewBomProps {
  line: CostPreviewLine;
  rules: readonly string[];
  saving: boolean;
  /** Costing's scrap choice; the scrap is read-only without it. */
  onChange?: (input: BomScrapInput) => void;
  /** Saves a drum row's standard production length; the drum rows are read-only without it. */
  onDrumLength?: (input: DrumStandardLengthInput) => void;
  /** Entering a missing price and deciding a typed one; the prices are read-only without it. */
  pricing?: CostPreviewPricing;
}

/** The "Scrap from drums" tick of one BOM line, off (with the reason) until a drum has a standard production length. */
const DrumTick: React.FC<{ line: CostPreviewLine; materialCode: string; drum: boolean; saving: boolean; onToggle: (drum: boolean) => void }> = ({
  line,
  materialCode,
  drum,
  saving,
  onToggle,
}) => {
  const reason = drumTickDisabledReason(line, { drum });
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="checkbox"
        aria-label={`Scrap from drums for ${materialCode}`}
        aria-describedby={reason ? `drum-tick-why-${line.lineNumber}-${materialCode}` : undefined}
        checked={drum}
        disabled={saving || Boolean(reason)}
        onChange={(e) => onToggle(e.target.checked)}
      />
      {reason && (
        <span id={`drum-tick-why-${line.lineNumber}-${materialCode}`} className="text-[11px] text-slate-500">
          {reason}
        </span>
      )}
    </span>
  );
};

/** The price behind one material: the figure, where it came from, its day and its state. */
const PriceCells: React.FC<{ b: CostPreviewBomLine; pricing?: CostPreviewPricing; onOpen: (form: BomPriceForm) => void }> = ({ b, pricing, onOpen }) => {
  const price = bomPriceText(b.price);
  const alert = priceIsMissing(b.price);
  return (
    <>
      <td data-label="Price" className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{price ?? <span className="text-slate-500">No price</span>}</td>
      <td data-label="Source" className="px-2 py-1 text-slate-600">{b.price?.source ?? '—'}</td>
      <td data-label="Date" className="whitespace-nowrap px-2 py-1 text-slate-600">{bomPriceDate(b.price)}</td>
      <td data-label="State" className="px-2 py-1" data-testid={`cost-preview-price-state-${b.materialCode}`}>
        <span className={alert || b.price?.state === 'NOT_APPROVED' ? 'font-semibold text-accent-700' : 'text-slate-700'}>{b.price ? BOM_PRICE_STATE_LABEL[b.price.state] : '—'}</span>
        {b.price?.waiting?.typedBy && <div className="text-[11px] text-slate-600">Typed by {b.price.waiting.typedBy}.</div>}
        {b.price?.note && <div className="text-[11px] text-slate-600">{b.price.note}</div>}
        {pricing && <BomPriceActions b={b} pricing={pricing} onOpen={onOpen} />}
      </td>
    </>
  );
};

/** The scrap of one BOM line: Costing's choice while the quotation is costed, else read-only. */
const ScrapCells: React.FC<{ line: CostPreviewLine; b: CostPreviewBomLine; rules: readonly string[]; saving: boolean; onChange?: (input: BomScrapInput) => void }> = ({
  line,
  b,
  rules,
  saving,
  onChange,
}) =>
  onChange ? (
    <>
      <td data-label="Scrap rule" className="px-2 py-1">
        <select
          className="eq-input h-7 py-0 text-[12px]"
          aria-label={`Scrap rule for ${b.materialCode}`}
          value={scrapRuleValue(b)}
          disabled={saving}
          onChange={(e) => onChange(bomScrapInput(b, { ruleValue: e.target.value }))}
        >
          {scrapRuleOptions(b, rules).map((o) => (
            <option key={o.value || 'none'} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </td>
      <td data-label="Scrap from drums" className="px-2 py-1">
        <DrumTick line={line} materialCode={b.materialCode} drum={b.drum} saving={saving} onToggle={(drum) => onChange(bomScrapInput(b, { drum }))} />
      </td>
    </>
  ) : (
    <>
      <td data-label="Scrap rule" className="px-2 py-1 text-slate-500">{b.rule || '—'}</td>
      <td data-label="Scrap from drums" className="px-2 py-1 text-slate-500">{b.drum ? 'Yes' : '—'}</td>
    </>
  );

/**
 * The BOM lines of one cable with the price behind each material and the scrap each was costed with. Costing picks the scrap rule or ticks
 * "Scrap from drums" per BOM line, and enters each drum's standard production length; the server checks and keeps
 * them, and the preview runs again. The drum tick is off until a drum has a standard production length.
 */
export const CostPreviewBom: React.FC<CostPreviewBomProps> = ({ line, rules, saving, onChange, onDrumLength, pricing }) => {
  const [open, setOpen] = useState<{ code: string; form: BomPriceForm } | null>(null);
  return (
  <div className="space-y-1 bg-brand-surface px-3 py-2" data-testid={`cost-preview-bom-${line.lineNumber}`}>
    <p className="text-[12px] text-slate-600">
      {onChange
        ? "Scrap per BOM line: your choice is kept for this cable line, also when its BOM is loaded again. Scrap from drums replaces the scrap rule with each drum's standard production length minus its length (drums below)."
        : 'The BOM of the cable version on this line. The scrap can be chosen once the cable can be costed.'}
    </p>
    <table className="w-full text-[12px] max-sm:!block">
      <thead>
        <tr className="text-left text-[11px] text-slate-500">
          <th className="px-2 py-1">Material</th>
          <th className="px-2 py-1 text-right">kg per km</th>
          <th className="px-2 py-1 text-right">Price</th>
          <th className="px-2 py-1">Source</th>
          <th className="px-2 py-1">Date</th>
          <th className="px-2 py-1">State</th>
          <th className="px-2 py-1">Scrap rule</th>
          <th className="px-2 py-1">Scrap from drums</th>
          <th className="px-2 py-1 text-right">Scrap</th>
          <th className="px-2 py-1 text-right">Cost used per kg (LE)</th>
        </tr>
      </thead>
      <tbody>
        {(line.bom ?? []).map((b) => (
          <React.Fragment key={b.materialCode}>
          <tr className="border-t border-line align-top" data-testid={`cost-preview-bom-row-${b.materialCode}`}>
            <td className="px-2 py-1">
              <span className="font-semibold text-ink">{b.materialCode}</span>
              {b.description && <span className="ml-1 text-slate-500">{b.description}</span>}
              {b.chosen && <span className="ml-1 text-[11px] font-semibold text-brand-500">(set by Costing)</span>}
            </td>
            <td data-label="kg per km" className="px-2 py-1 text-right tabular-nums">{b.kgPerKm.toLocaleString('en-US', { maximumFractionDigits: 3 })}</td>
            <PriceCells b={b} pricing={pricing} onOpen={(form) => setOpen({ code: b.materialCode, form })} />
            <ScrapCells line={line} b={b} rules={rules} saving={saving} onChange={onChange} />
            <td data-label="Scrap" className="px-2 py-1 text-right tabular-nums">{scrapPercentText(b.scrapPercent)}</td>
            <td data-label="Cost used per kg (LE)" className="px-2 py-1 text-right tabular-nums">{b.costPerKg == null ? '—' : b.costPerKg === 0 && priceIsMissing(b.price) ? <span className="text-accent-700">Counted as 0</span> : rateNumber(b.costPerKg)}</td>
          </tr>
          {pricing && open?.code === b.materialCode && (
            <tr>
              <td colSpan={10} className="bg-brand-50 px-2 py-2">
                <BomPriceFormRow b={b} form={open.form} pricing={pricing} onClose={() => setOpen(null)} />
              </td>
            </tr>
          )}
          </React.Fragment>
        ))}
      </tbody>
    </table>
    {onDrumLength && (line.drumRows ?? []).length > 0 && (
      <CostPreviewDrums lineNumber={line.lineNumber} rows={line.drumRows ?? []} saving={saving} onSave={onDrumLength} />
    )}
  </div>
  );
};
