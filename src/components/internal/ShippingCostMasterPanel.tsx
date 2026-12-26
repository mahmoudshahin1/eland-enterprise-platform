import React, { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Badge, Button, Card, Field, Input, LoadingState, Modal, Select, TBody, Td, Th, THead, Tr } from '../ui';
import { CardTable, FieldGroup, Note, type NoteTone } from './masterData/MasterParts';
import { inUseTone, sentence } from './masterData/masterDataWords';

type OptionCustomer = { id: string; code: string; name: string };
type OptionIncoterm = { id: string; code: string; name: string };
type RateRow = {
  id: string;
  customerId: string;
  customerCode: string | null;
  customerName: string | null;
  deliveryPoint: string;
  incotermId: string;
  incotermCode: string | null;
  containerType: string;
  amount: number;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
};

/** What a person must fill before the server takes a rate (createCustomerShippingCostRate), in the order of the form. */
const REQUIRED: readonly string[] = ['customerId', 'deliveryPoint', 'incotermId', 'containerType', 'amount', 'currency', 'effectiveFrom'];

const money = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ShippingCostMasterPanel() {
  const { jwtToken } = useAuth();
  const headers = { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' };
  const [customers, setCustomers] = useState<OptionCustomer[]>([]);
  const [incoterms, setIncoterms] = useState<OptionIncoterm[]>([]);
  const [deliveryPoints, setDeliveryPoints] = useState<string[]>([]);
  const [containerTypes, setContainerTypes] = useState<string[]>([]);
  const [rates, setRates] = useState<RateRow[] | null>(null);
  const [history, setHistory] = useState<{ of: RateRow; versions: RateRow[] } | null>(null);
  const [message, setMessage] = useState<{ tone: NoteTone; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    customerId: '',
    deliveryPoint: '',
    incotermId: '',
    containerType: '',
    amount: '',
    currency: 'USD',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: '',
    status: 'ACTIVE',
  });

  const refuse = (text: string) => setMessage({ tone: 'error', text });

  const load = useCallback(async () => {
    if (!jwtToken) return;
    const [optionsRes, ratesRes] = await Promise.all([
      fetch('/api/v2/customer-shipping-cost-rates/options', { headers }),
      fetch('/api/v2/customer-shipping-cost-rates', { headers }),
    ]);
    if (optionsRes.ok) {
      const options = await optionsRes.json();
      setCustomers(options.customers || []);
      setIncoterms(options.incoterms || []);
      setDeliveryPoints(options.deliveryPoints || []);
      setContainerTypes(options.containerTypes || []);
    }
    if (ratesRes.ok) {
      const data = await ratesRes.json();
      setRates(data.rates || []);
    } else {
      const data = await ratesRes.json().catch(() => ({}));
      setRates([]);
      refuse(data.error || 'Could not load shipping cost rates.');
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const res = await fetch('/api/v2/customer-shipping-cost-rates', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...form,
        amount: Number(form.amount),
        effectiveTo: form.effectiveTo || null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      refuse(data.error || 'Could not save the rate.');
      return;
    }
    setMessage({ tone: 'success', text: `Saved version ${data.version}.` });
    setForm((prev) => ({ ...prev, amount: '' }));
    await load();
  };

  const openHistory = async (row: RateRow) => {
    const params = new URLSearchParams({
      customerId: row.customerId,
      deliveryPoint: row.deliveryPoint,
      incotermId: row.incotermId,
      containerType: row.containerType,
    });
    const res = await fetch(`/api/v2/customer-shipping-cost-rates/history?${params}`, { headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      refuse(data.error || 'Could not load history.');
      return;
    }
    setHistory({ of: row, versions: data.versions || [] });
  };

  type Key = keyof typeof form;
  const props = (key: Key) => ({
    id: `shipping-${key}`,
    value: form[key],
    required: REQUIRED.includes(key),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((prev) => ({ ...prev, [key]: key === 'currency' ? e.target.value.toUpperCase() : e.target.value })),
  });
  const field = (key: Key, label: string, control: React.ReactNode, hint?: string) => (
    <Field label={label} htmlFor={`shipping-${key}`} required={REQUIRED.includes(key)} hint={hint}>
      {control}
    </Field>
  );

  return (
    <div className="space-y-4">
      <Card title="Shipping Cost Master" subtitle="Save New Rate creates the next version. Historical amounts stay unchanged.">
        <div className="space-y-5">
          <FieldGroup title="Route">
            {field('customerId', 'Customer', (
              <Select {...props('customerId')}>
                <option value="">Select customer</option>
                {customers.map((row) => <option key={row.id} value={row.id}>{row.code} — {row.name}</option>)}
              </Select>
            ))}
            {field('deliveryPoint', 'Delivery Point', (
              <Select {...props('deliveryPoint')}>
                <option value="">Select delivery point</option>
                {deliveryPoints.map((point) => <option key={point} value={point}>{point}</option>)}
              </Select>
            ))}
            {field('incotermId', 'Incoterm', (
              <Select {...props('incotermId')}>
                <option value="">Select incoterm</option>
                {incoterms.map((row) => <option key={row.id} value={row.id}>{row.code} — {row.name}</option>)}
              </Select>
            ))}
            {field('containerType', 'Container Type', (
              <Select {...props('containerType')}>
                <option value="">Select container</option>
                {containerTypes.map((type) => <option key={type} value={type}>{type}</option>)}
              </Select>
            ))}
          </FieldGroup>
          <FieldGroup title="Rate">
            {field('amount', 'Shipping Cost', <Input {...props('amount')} inputMode="decimal" />)}
            {field('currency', 'Currency', <Input {...props('currency')} maxLength={3} />, 'Three letters, for example USD')}
            {field('effectiveFrom', 'Effective From', <Input {...props('effectiveFrom')} type="date" />)}
            {field('effectiveTo', 'Effective To', <Input {...props('effectiveTo')} type="date" />, 'Leave empty if it has no end')}
            {/* A new rate can only be active: the server closes the version before it by itself. */}
            {field('status', 'Status', (
              <Select {...props('status')}>
                <option value="ACTIVE">Active</option>
              </Select>
            ), 'Saving closes the rate before it automatically')}
          </FieldGroup>
          <Button onClick={() => void save()} disabled={saving}>Save New Rate</Button>
          {message ? <Note tone={message.tone} role={message.tone === 'success' ? 'status' : undefined}>{message.text}</Note> : null}
        </div>
      </Card>

      <Card title="Current rates" flushBody className="overflow-hidden">
        <div className="mt-3.5">
          {!rates ? (
            <LoadingState inline text="Loading the shipping cost rates…" className="eq-panel-pad pt-0" />
          ) : rates.length === 0 ? (
            <div className="eq-panel-pad pt-0"><Note>No current shipping cost rates.</Note></div>
          ) : (
            <CardTable minWidth={960}>
              <THead>
                <Tr><Th>Customer</Th><Th>Delivery Point / Incoterm</Th><Th>Container</Th><Th numeric>Cost / Currency</Th><Th>Effective From</Th><Th>Status</Th><Th numeric>Version</Th><Th>Actions</Th></Tr>
              </THead>
              <TBody>
                {rates.map((row) => (
                  <Tr key={row.id}>
                    <Td className="font-semibold">{row.customerName || row.customerCode}</Td>
                    <Td>
                      {row.deliveryPoint}
                      <span className="eq-muted block">{row.incotermCode}</span>
                    </Td>
                    <Td>{row.containerType}</Td>
                    <Td numeric>
                      {money(row.amount)}
                      <span className="eq-muted block">{row.currency}</span>
                    </Td>
                    <Td className="whitespace-nowrap">{row.effectiveFrom}</Td>
                    <Td><Badge tone={inUseTone(row.status)}>{sentence(row.status)}</Badge></Td>
                    <Td numeric>{row.version}</Td>
                    <Td><Button variant="secondary" size="sm" leadingIcon={History} onClick={() => void openHistory(row)}>History</Button></Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          )}
        </div>
      </Card>

      {history ? (
        <Modal open onClose={() => setHistory(null)} title="History" widthClassName="max-w-4xl" footer={<Button variant="secondary" onClick={() => setHistory(null)}>Close</Button>}>
          <p className="eq-muted">{[history.of.customerName || history.of.customerCode, history.of.deliveryPoint, history.of.incotermCode, history.of.containerType].filter(Boolean).join(' · ')}</p>
          <div className="overflow-hidden rounded-panel border border-line">
            <CardTable minWidth={720}>
              <THead>
                <Tr><Th>Version</Th><Th numeric>Cost</Th><Th>Currency</Th><Th>Effective From</Th><Th>Effective To</Th><Th>Status</Th><Th>Changed by</Th></Tr>
              </THead>
              <TBody>
                {history.versions.map((row) => (
                  <Tr key={row.id}>
                    <Td className="font-semibold">{row.version}</Td>
                    <Td numeric>{money(row.amount)}</Td>
                    <Td>{row.currency}</Td>
                    <Td className="whitespace-nowrap">{row.effectiveFrom}</Td>
                    <Td className="whitespace-nowrap">{row.effectiveTo || '—'}</Td>
                    <Td><Badge tone={inUseTone(row.status)}>{sentence(row.status)}</Badge></Td>
                    <Td>{row.updatedBy || row.createdBy || '—'}</Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
