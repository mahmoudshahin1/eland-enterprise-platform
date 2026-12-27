import React, { useCallback, useEffect, useState } from 'react';
import { quotationFlowApi, type SalesTermsState } from '../../services/quotationFlowApiService';
import { Card } from '../ui/Card';
import { Field, Input, Select } from '../ui/Form';

const money = (value: number, currency: string) => `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

const DELIVERY = { COLLECT: 'Collected from factory', SITE_INSIDE: 'Delivered to site, inside the price', SITE_SEPARATE: 'Delivered to site, own line' } as const;
const VAT = { INCLUDED: 'Price includes VAT', ADDED: 'VAT added on top' } as const;

const pill = (on: boolean) => `min-h-11 rounded-chip border px-3 py-1.5 text-[14px] sm:min-h-0 ${on ? 'border-accent-500 bg-tint font-semibold text-ink' : 'border-line-strong bg-white text-muted'}`;

const Choice = <T extends string>({ label, value, options, onPick, disabled }: { label: string; value: T | null; options: ReadonlyArray<readonly [T, string]>; onPick: (next: T | null) => void; disabled: boolean }) => (
  <Field label={label}>
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {options.map(([key, text]) => (
        // Pressing the chosen one again takes the choice away: every field is optional.
        <button key={key} type="button" role="radio" aria-checked={value === key} className={pill(value === key)} disabled={disabled} onClick={() => onPick(value === key ? null : key)}>
          {text}
        </button>
      ))}
    </div>
  </Field>
);

const Value = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-[13px] font-semibold text-muted">{label}</dt>
    <dd className="text-[14px] text-ink">{value}</dd>
  </div>
);

/** How the cables are delivered and whether the price includes VAT (owner, 27 Dec). Nothing here is required. */
export const SalesTermsCard: React.FC<{ token: string; inquiryId: string; reloadKey: string; onSaved: () => void }> = ({ token, inquiryId, reloadKey, onSaved }) => {
  const [state, setState] = useState<SalesTermsState | null>(null);
  const [place, setPlace] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback((next: SalesTermsState) => {
    setState(next);
    setPlace(next.place);
  }, []);

  useEffect(() => {
    let live = true;
    quotationFlowApi
      .salesTerms(token, inquiryId)
      .then((next) => { if (live) show(next); })
      .catch(() => { if (live) setState(null); });
    return () => { live = false; };
  }, [token, inquiryId, reloadKey, show]);

  if (!state?.applies) return null;
  const { terms, local, editable, currency, result } = state;

  const save = async (change: Partial<SalesTermsState['terms']> & { place?: string }) => {
    const next = { ...terms, ...change };
    const dropsTransport = state.transport !== null && state.transport > 0 && (next.delivery === 'COLLECT' || next.incoterm === 'EXW');
    const wasDropped = terms.delivery === 'COLLECT' || terms.incoterm === 'EXW';
    if (dropsTransport && !wasDropped && !window.confirm(`Costing entered transport of ${money(state.transport!, currency)}. With this choice it is not charged. Save?`)) return;
    setSaving(true);
    setError(null);
    try {
      show(await quotationFlowApi.setSalesTerms(token, inquiryId, { ...next, place: change.place ?? place }));
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The choice could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Terms and delivery">
      <div data-testid="sales-terms-card">
        {!editable ? (
          <dl className="grid gap-3 sm:grid-cols-2">
            {local ? (
              <>
                <Value label="Delivery" value={terms.delivery ? DELIVERY[terms.delivery] : 'Not chosen'} />
                <Value label="VAT" value={terms.vatMode ? VAT[terms.vatMode] : 'Not chosen'} />
              </>
            ) : (
              <>
                <Value label="Incoterm" value={state.incoterms ?? 'Not chosen'} />
                <Value label="Place" value={state.place || 'Not entered'} />
              </>
            )}
          </dl>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {local ? (
              <>
                <Choice label="Delivery" value={terms.delivery} disabled={saving} options={Object.entries(DELIVERY) as Array<[keyof typeof DELIVERY, string]>} onPick={(delivery) => void save({ delivery })} />
                <Choice label="VAT" value={terms.vatMode} disabled={saving} options={Object.entries(VAT) as Array<[keyof typeof VAT, string]>} onPick={(vatMode) => void save({ vatMode })} />
              </>
            ) : (
              <>
                <Field label="Incoterm" htmlFor="sales-incoterm">
                  <Select id="sales-incoterm" value={terms.incoterm ?? ''} disabled={saving} onChange={(e) => void save({ incoterm: e.target.value || null })}>
                    <option value="">{state.incoterms ? `As it is (${state.incoterms})` : 'Not chosen'}</option>
                    {state.incotermOptions.map((code) => <option key={code} value={code}>{code}</option>)}
                  </Select>
                </Field>
                <Field label="Place" htmlFor="sales-place">
                  <Input id="sales-place" value={place} maxLength={120} disabled={saving} onChange={(e) => setPlace(e.target.value)} onBlur={() => { if (place.trim() !== state.place) void save({ place: place.trim() }); }} />
                </Field>
              </>
            )}
          </div>
        )}
        <dl className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
          <Value label="Transport (from Costing)" value={state.transport === null ? 'Not entered yet' : money(state.transport, currency)} />
          {local
            ? <Value label="VAT rate" value={state.vatRatePercent === null ? 'Not set' : `${state.vatRatePercent}%`} />
            : <Value label="Insurance (from Costing)" value={state.insurance === null ? 'Not entered yet' : money(state.insurance, currency)} />}
        </dl>
        {result?.reminders.map((text) => (
          <p key={text} className="mt-2 text-[13px] text-near" role="status">{text}</p>
        ))}
        {error && <p className="mt-2 text-[13px] text-error-600" role="alert">{error}</p>}
      </div>
    </Card>
  );
};
