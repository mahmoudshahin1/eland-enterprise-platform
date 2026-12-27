import React, { useCallback, useEffect, useState } from 'react';
import { Button, Card, Field, Input } from '../../ui';
import { Select } from '../../ui/Form';
import { Failure } from './AdminParts';

interface VatRates {
  general: number | null;
  customers: Record<string, number>;
  list: Array<{ id: string; name: string }>;
}

type Api = (url: string, init?: RequestInit) => Promise<any>;
const URL = '/api/admin/platform/vat-rates';

/** The VAT rate of Local quotations: one for all customers, and a customer's own, which wins. Empty: no VAT is worked out. */
export const VatRatesPanel: React.FC<{ api: Api }> = ({ api }) => {
  const [rates, setRates] = useState<VatRates | null>(null);
  const [general, setGeneral] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [own, setOwn] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const show = useCallback((next: VatRates) => {
    setRates(next);
    setGeneral(next.general === null ? '' : String(next.general));
  }, []);

  useEffect(() => {
    void api(URL).then(show).catch((e: unknown) => setError(e instanceof Error ? e.message : 'The VAT rates could not be read.'));
  }, [api, show]);

  const save = async (body: object) => {
    setBusy(true);
    setError('');
    try {
      show(await api(URL, { method: 'PUT', body: JSON.stringify(body) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The rate could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (id: string) => rates?.list.find((c) => c.id === id)?.name ?? id;

  return (
    <Card title="VAT rate (Local quotations)" subtitle="A customer's own rate wins over the general one. Empty means no VAT is worked out; 0 is a rate. A quotation keeps the rate it was priced with.">
      <div data-testid="vat-rates" className="space-y-4">
        <Failure message={error} />
        <div className="flex flex-wrap items-end gap-2">
          <Field label="General rate for all customers (%)" htmlFor="vat-general" className="sm:w-64">
            <Input id="vat-general" inputMode="decimal" value={general} disabled={busy || !rates} onChange={(e) => setGeneral(e.target.value)} />
          </Field>
          <Button variant="secondary" disabled={busy || !rates} onClick={() => void save({ general })}>Save general rate</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
          <Field label="Customer" htmlFor="vat-customer" className="sm:w-72">
            <Select
              id="vat-customer"
              value={customerId}
              disabled={busy || !rates}
              onChange={(e) => {
                setCustomerId(e.target.value);
                const current = rates?.customers[e.target.value];
                setOwn(current === undefined ? '' : String(current));
              }}
            >
              <option value="">Choose a customer</option>
              {rates?.list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="This customer's rate (%)" htmlFor="vat-own" className="sm:w-44">
            <Input id="vat-own" inputMode="decimal" value={own} disabled={busy || !customerId} onChange={(e) => setOwn(e.target.value)} />
          </Field>
          <Button variant="secondary" disabled={busy || !customerId} onClick={() => void save({ customerId, rate: own })}>Save customer rate</Button>
        </div>
        {rates && Object.keys(rates.customers).length > 0 && (
          <ul className="text-[14px] text-ink">
            {Object.entries(rates.customers).map(([id, rate]) => (
              <li key={id} className="border-t border-line py-1.5">{nameOf(id)}: {rate}%</li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
};
