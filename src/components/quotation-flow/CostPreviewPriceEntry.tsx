import React, { useState } from 'react';
import type { CostPreview, CostPreviewBomLine, TypedMaterialPrice } from '../../services/quotationFlowApiService';
import { canEnterPrice, type CostPreviewPriceEntry as PriceEntry, type CostPreviewPriceRequest } from '../../domain/costing/costPreviewPrices';
import { typedAmount } from '../../domain/costing/quotationPrice';
import { Badge } from '../ui/Badge';
import { METAL_PRICES_HREF, RAW_MATERIAL_PRICES_HREF, dayText, materialsToPrice } from './CostPreviewModel';

/** Entering a missing price from the quotation (R13-14.5). Each save works the cost out again by itself. */
export interface CostPreviewPricing {
  entry: PriceEntry;
  saving: boolean;
  /** Each answers whether it was saved; a refusal is shown on the panel. */
  onType: (prices: TypedMaterialPrice[], approve: boolean) => Promise<boolean>;
  onDecide: (priceId: string, decision: 'approve' | 'reject', reason?: string) => Promise<boolean>;
  onDrum: (input: { drumCode: string; price: string; currency: string }) => Promise<boolean>;
  /** Asks Procurement for these materials; absent, the screen offers no Ask for price. */
  onAsk?: (materialCodes: string[], note: string) => Promise<boolean>;
}

const PRICE_WORDS = 'Enter a price above zero, in digits with a point for decimals.';

type Draft = Pick<TypedMaterialPrice, 'price' | 'currency' | 'per'>;
const emptyDraft = (entry: PriceEntry): Draft => ({ price: '', currency: entry.currencies[0] ?? 'USD', per: 'tonne' });

const AmountFields: React.FC<{
  name: string;
  price: string;
  currency: string;
  currencies: readonly string[];
  disabled: boolean;
  onPrice: (v: string) => void;
  onCurrency: (v: string) => void;
}> = ({ name, price, currency, currencies, disabled, onPrice, onCurrency }) => (
  <>
    <input
      type="text"
      inputMode="decimal"
      className="eq-input h-7 w-28 py-0 text-right text-[12px]"
      aria-label={`Price of ${name}`}
      placeholder="Price"
      value={price}
      disabled={disabled}
      onChange={(e) => onPrice(e.target.value)}
    />
    <select className="eq-input h-7 py-0 text-[12px]" aria-label={`Currency of ${name}`} value={currency} disabled={disabled} onChange={(e) => onCurrency(e.target.value)}>
      {currencies.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  </>
);

const PriceFields: React.FC<{ code: string; draft: Draft; entry: PriceEntry; disabled: boolean; onChange: (d: Draft) => void }> = ({ code, draft, entry, disabled, onChange }) => (
  <>
    <AmountFields
      name={code}
      price={draft.price}
      currency={draft.currency}
      currencies={entry.currencies}
      disabled={disabled}
      onPrice={(price) => onChange({ ...draft, price })}
      onCurrency={(currency) => onChange({ ...draft, currency })}
    />
    <select
      className="eq-input h-7 py-0 text-[12px]"
      aria-label={`Unit of the price of ${code}`}
      value={draft.per}
      disabled={disabled}
      onChange={(e) => onChange({ ...draft, per: e.target.value === 'kg' ? 'kg' : 'tonne' })}
    >
      <option value="tonne">per tonne</option>
      <option value="kg">per kg</option>
    </select>
  </>
);

const SmallButton: React.FC<{ label: string; testId: string; disabled?: boolean; onClick: () => void }> = ({ label, testId, disabled, onClick }) => (
  <button type="button" className="eq-btn2 h-7 px-2 py-0 text-[12px]" disabled={disabled} onClick={onClick} data-testid={testId}>
    {label}
  </button>
);

const Problem: React.FC<{ text: string | null }> = ({ text }) =>
  text ? (
    <span className="text-[12px] text-red-700" role="alert">
      {text}
    </span>
  ) : null;

const appliesFrom = (entry: PriceEntry) => `Applies from ${dayText(entry.appliesFrom) ?? entry.appliesFrom}.`;

/** Price, currency and unit of one material, with Save (and Save and approve for a Costing manager). */
const EnterPriceForm: React.FC<{ b: CostPreviewBomLine; pricing: CostPreviewPricing; onClose: () => void }> = ({ b, pricing, onClose }) => {
  const { entry, saving } = pricing;
  const waiting = b.price?.state === 'NOT_APPROVED' ? b.price : null;
  const [draft, setDraft] = useState<Draft>(() => ({
    price: waiting?.price != null ? String(waiting.price) : '',
    currency: waiting?.currency && entry.currencies.includes(waiting.currency) ? waiting.currency : emptyDraft(entry).currency,
    per: waiting?.per === 'kg' ? 'kg' : 'tonne',
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (approve: boolean) => {
    if (typedAmount(draft.price) === null) {
      setProblem(PRICE_WORDS);
      return;
    }
    setProblem(null);
    if (await pricing.onType([{ materialCode: b.materialCode, ...draft, replaces: waiting?.waiting?.priceId ?? null }], approve)) onClose();
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Enter a price for ${b.materialCode}`} data-testid={`price-form-${b.materialCode}`}>
      <span className="font-semibold text-ink">{b.materialCode}</span>
      <PriceFields code={b.materialCode} draft={draft} entry={entry} disabled={saving} onChange={setDraft} />
      <SmallButton label="Save" testId={`price-save-${b.materialCode}`} disabled={saving} onClick={() => void save(false)} />
      {entry.canApprove && <SmallButton label="Save and approve" testId={`price-save-approve-${b.materialCode}`} disabled={saving} onClick={() => void save(true)} />}
      <SmallButton label="Cancel" testId={`price-cancel-${b.materialCode}`} disabled={saving} onClick={onClose} />
      <span className="text-[12px] text-slate-600">{appliesFrom(entry)}</span>
      <Problem text={problem} />
    </div>
  );
};

/** The reason a Costing manager gives with a rejection. */
const RejectForm: React.FC<{ b: CostPreviewBomLine; priceId: string; pricing: CostPreviewPricing; onClose: () => void }> = ({ b, priceId, pricing, onClose }) => {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const reject = async () => {
    if (!reason.trim()) {
      setProblem('Say why the price is rejected.');
      return;
    }
    setProblem(null);
    if (await pricing.onDecide(priceId, 'reject', reason.trim())) onClose();
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Reject the price of ${b.materialCode}`} data-testid={`price-reject-form-${b.materialCode}`}>
      <input
        type="text"
        className="eq-input h-7 w-72 max-w-full py-0 text-[12px]"
        aria-label={`Why the price of ${b.materialCode} is rejected`}
        placeholder="Why it is rejected"
        value={reason}
        disabled={pricing.saving}
        onChange={(e) => setReason(e.target.value)}
      />
      <SmallButton label="Reject the price" testId={`price-reject-confirm-${b.materialCode}`} disabled={pricing.saving} onClick={() => void reject()} />
      <SmallButton label="Cancel" testId={`price-reject-cancel-${b.materialCode}`} disabled={pricing.saving} onClick={onClose} />
      <Problem text={problem} />
    </div>
  );
};

export type BomPriceForm = 'enter' | 'reject';

/** What can be done about the price of one BOM material, under its state. */
export const BomPriceActions: React.FC<{ b: CostPreviewBomLine; pricing: CostPreviewPricing; onOpen: (form: BomPriceForm) => void }> = ({ b, pricing, onOpen }) => {
  const { entry, saving } = pricing;
  const state = b.price?.state;
  if (!state || state === 'LME') return null;
  if (b.price?.metal) {
    return (
      <a className="block text-[11px] font-semibold text-brand-500 underline" href={METAL_PRICES_HREF} aria-label={`Enter the LME price of ${b.materialCode}`}>
        Metal prices
      </a>
    );
  }
  if (!canEnterPrice(state)) {
    return (
      <a className="block text-[11px] font-semibold text-brand-500 underline" href={RAW_MATERIAL_PRICES_HREF} aria-label={`Change the price of ${b.materialCode} in Raw Material Prices`}>
        Raw Material Prices
      </a>
    );
  }
  const waiting = b.price?.waiting;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {waiting && entry.canApprove && (
        <>
          <SmallButton label="Approve" testId={`price-approve-${b.materialCode}`} disabled={saving} onClick={() => void pricing.onDecide(waiting.priceId, 'approve')} />
          <SmallButton label="Reject" testId={`price-reject-${b.materialCode}`} disabled={saving} onClick={() => onOpen('reject')} />
        </>
      )}
      {entry.canType && <SmallButton label={waiting ? 'Change' : 'Enter price'} testId={`price-enter-${b.materialCode}`} disabled={saving} onClick={() => onOpen('enter')} />}
    </div>
  );
};

export const BomPriceFormRow: React.FC<{ b: CostPreviewBomLine; form: BomPriceForm; pricing: CostPreviewPricing; onClose: () => void }> = ({ b, form, pricing, onClose }) => {
  const priceId = b.price?.waiting?.priceId;
  if (form === 'reject') return priceId ? <RejectForm b={b} priceId={priceId} pricing={pricing} onClose={onClose} /> : null;
  return <EnterPriceForm b={b} pricing={pricing} onClose={onClose} />;
};

/** Where a material's price request stands. */
const RequestState: React.FC<{ request: CostPreviewPriceRequest | undefined }> = ({ request }) => {
  if (!request || request.status === 'ANSWERED') return null;
  if (request.status === 'DECLINED') {
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <Badge tone="error">No price from Procurement</Badge>
        <span className="text-accent-700">{request.reason} ({request.answeredBy}, {dayText(request.answeredAt)})</span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone="info">Asked Procurement</Badge>
      <span className="text-slate-500">{request.askedBy}, {dayText(request.askedAt)}</span>
    </span>
  );
};

/** Asks Procurement for the ticked materials, with a note. */
const AskForPrice: React.FC<{ codes: string[]; pricing: CostPreviewPricing; onAsked: () => void }> = ({ codes, pricing, onAsked }) => {
  const [note, setNote] = useState('');
  const ask = async () => {
    if (await pricing.onAsk!(codes, note.trim())) {
      setNote('');
      onAsked();
    }
  };
  return (
    <span className="ml-auto flex flex-wrap items-center gap-2">
      <input type="text" className="eq-input h-7 w-56 max-w-full py-0 text-[12px]" aria-label="Note to Procurement" placeholder="Note to Procurement (optional)" maxLength={500} value={note} disabled={pricing.saving} onChange={(e) => setNote(e.target.value)} />
      <SmallButton label={codes.length ? `Ask Procurement (${codes.length})` : 'Ask Procurement'} testId="missing-prices-ask" disabled={pricing.saving || codes.length === 0} onClick={() => void ask()} />
    </span>
  );
};

/** Every material of the quotation with no price, in one list with one Save. A row left empty stays missing. */
const MissingMaterials: React.FC<{ materials: Array<{ materialCode: string; description: string | null }>; pricing: CostPreviewPricing }> = ({ materials, pricing }) => {
  const { entry, saving } = pricing;
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const requestOf = (code: string) => entry.requests?.find((r) => r.materialCode === code);
  // Ticked unless already asked, or Costing took the tick off.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const canAsk = (code: string) => requestOf(code)?.status !== 'OPEN';
  const toAsk = materials.map((m) => m.materialCode).filter((c) => canAsk(c) && !unticked.has(c));
  const draftOf = (code: string) => drafts[code] ?? emptyDraft(entry);
  const save = async (approve: boolean) => {
    const filled = materials.map((m) => ({ materialCode: m.materialCode, ...draftOf(m.materialCode), replaces: null })).filter((p) => p.price.trim());
    if (filled.length === 0) {
      setProblem('Enter at least one price.');
      return;
    }
    const wrong = filled.find((p) => typedAmount(p.price) === null);
    if (wrong) {
      setProblem(`${wrong.materialCode}: ${PRICE_WORDS}`);
      return;
    }
    setProblem(null);
    if (await pricing.onType(filled, approve)) setDrafts({});
  };
  return (
    <div className="space-y-2 border border-line bg-white px-3 py-2" data-testid="missing-prices">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-semibold text-ink">Missing prices ({materials.length})</h4>
        <span className="text-[12px] text-slate-600">
          {appliesFrom(entry)} {entry.canApprove ? '' : 'A price you save counts in this quotation at once, until a Costing manager approves or rejects it.'}
        </span>
      </div>
      <ul className="space-y-1">
        {materials.map((m) => (
          <li key={m.materialCode} className="flex flex-wrap items-center gap-2 text-[12px]" data-testid={`missing-price-${m.materialCode}`}>
            {pricing.onAsk && (
              <input
                type="checkbox"
                aria-label={`Ask Procurement for ${m.materialCode}`}
                checked={canAsk(m.materialCode) && !unticked.has(m.materialCode)}
                disabled={saving || !canAsk(m.materialCode)}
                onChange={() => setUnticked((was) => { const next = new Set(was); if (!next.delete(m.materialCode)) next.add(m.materialCode); return next; })}
              />
            )}
            <span className="min-w-[14rem] max-sm:min-w-0 max-sm:basis-[85%]">
              <span className="font-semibold text-ink">{m.materialCode}</span>
              {m.description && <span className="ml-1 text-slate-500">{m.description}</span>}
            </span>
            <PriceFields code={`${m.materialCode} (list)`} draft={draftOf(m.materialCode)} entry={entry} disabled={saving} onChange={(d) => setDrafts((prev) => ({ ...prev, [m.materialCode]: d }))} />
            <RequestState request={requestOf(m.materialCode)} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <SmallButton label="Save prices" testId="missing-prices-save" disabled={saving} onClick={() => void save(false)} />
        {entry.canApprove && <SmallButton label="Save and approve" testId="missing-prices-save-approve" disabled={saving} onClick={() => void save(true)} />}
        <Problem text={problem} />
        {pricing.onAsk && <AskForPrice codes={toAsk} pricing={pricing} onAsked={() => setUnticked(new Set())} />}
      </div>
    </div>
  );
};

/** One drum of the quotation with no price. Its price works at once, with no approval, as in the drum prices. */
const MissingDrum: React.FC<{ drum: PriceEntry['drums'][number]; pricing: CostPreviewPricing }> = ({ drum, pricing }) => {
  const { entry, saving } = pricing;
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState(entry.currencies[0] ?? 'USD');
  const [problem, setProblem] = useState<string | null>(null);
  const save = () => {
    if (typedAmount(price) === null) {
      setProblem(PRICE_WORDS);
      return;
    }
    setProblem(null);
    void pricing.onDrum({ drumCode: drum.drumCode, price, currency });
  };
  return (
    <li className="flex flex-wrap items-center gap-2 text-[12px]" data-testid={`missing-drum-${drum.drumCode}`}>
      <span className="min-w-[14rem] max-sm:min-w-0 max-sm:basis-[85%]">
        <span className="font-semibold text-ink">Drum {drum.drumCode} has no price.</span>
        <span className="ml-1 text-slate-500">{drum.lineNumbers.length === 1 ? `Line ${drum.lineNumbers[0]}` : `Lines ${drum.lineNumbers.join(', ')}`}</span>
      </span>
      {entry.canPriceDrums && (
        <>
          <AmountFields name={`drum ${drum.drumCode}`} price={price} currency={currency} currencies={entry.currencies} disabled={saving} onPrice={setPrice} onCurrency={setCurrency} />
          <span className="text-slate-600">per drum</span>
          <SmallButton label="Save" testId={`missing-drum-save-${drum.drumCode}`} disabled={saving} onClick={save} />
          <Problem text={problem} />
        </>
      )}
    </li>
  );
};

/** What the quotation has no price for, to fill in one place: its materials, then its drums. Nothing when all is priced. */
export const MissingPricesPanel: React.FC<{ preview: CostPreview; pricing: CostPreviewPricing }> = ({ preview, pricing }) => {
  const materials = pricing.entry.canType ? materialsToPrice(preview) : [];
  const { drums } = pricing.entry;
  return (
    <>
      {materials.length > 0 && <MissingMaterials materials={materials} pricing={pricing} />}
      {drums.length > 0 && (
        <ul className="space-y-1 border border-line bg-white px-3 py-2" aria-label="Drums with no price" data-testid="missing-drums">
          {drums.map((d) => (
            <MissingDrum key={d.drumCode} drum={d} pricing={pricing} />
          ))}
        </ul>
      )}
    </>
  );
};
