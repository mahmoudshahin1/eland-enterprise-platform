import React, { useState } from 'react';
import { CostingBtn, CostingCard, CostingField, CostingInput, CostingPageHeader, CostingSelect } from '../CostingUiPrimitives';
import { costingApi } from '../costingV3Api';
import { CostingPanelProps } from './types';
import { CostSheetBreakdownView } from '../../costsheet/CostSheetBreakdownView';
import { CostSheetGatesList } from '../../costsheet/CostSheetGatesList';
import { asCostSheetPreview } from '../../costsheet/costSheetPreviewTypes';

export const ValidationPanel: React.FC<CostingPanelProps> = ({ token, setError }) => {
  const [form, setForm] = useState({
    materialNumber: '10009487',
    quantity: '1',
    lengthMeters: '1000',
    currency: 'USD',
    costingDate: new Date().toISOString().slice(0, 10),
    copperPrice: '14600',
    aluminiumPrice: '3300',
  });
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await costingApi(token, '/api/admin/costing/validate', {
        method: 'POST',
        body: JSON.stringify({
          materialNumber: form.materialNumber,
          quantity: Number(form.quantity),
          lengthMeters: Number(form.lengthMeters),
          currency: form.currency,
          costingDate: form.costingDate,
          commercialMetadata: {
            copperPriceRate: Number(form.copperPrice),
            copperPriceUom: 'MT',
            copperPriceCurrency: 'USD',
            aluminiumPriceRate: Number(form.aluminiumPrice),
            aluminiumPriceUom: 'MT',
            aluminiumPriceCurrency: 'USD',
          },
        }),
      });
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Validation failed');
    } finally {
      setBusy(false);
    }
  };

  const preview = asCostSheetPreview(result?.preview);
  const gates = preview?.gates ?? [];
  const reasons = (result?.blockingReasons as string[] | undefined) ?? [];

  return (
    <>
      <CostingPageHeader title="Costing Validation" breadcrumb="Costing > Validation" />
      <p className="mb-4 text-xs font-medium text-slate-600">CostSheet estimate (OneFlow validated formula). Dry run: nothing is saved.</p>
      <CostingCard title="Test costing readiness">
        <div className="grid md:grid-cols-3 gap-3">
          <CostingField label="Cable Material Number">
            <CostingInput value={form.materialNumber} onChange={(e) => setForm({ ...form, materialNumber: e.target.value })} />
          </CostingField>
          <CostingField label="Quantity">
            <CostingInput value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          </CostingField>
          <CostingField label="Length (m)">
            <CostingInput value={form.lengthMeters} onChange={(e) => setForm({ ...form, lengthMeters: e.target.value })} />
          </CostingField>
          <CostingField label="Currency">
            <CostingSelect value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {['USD', 'EUR', 'GBP', 'LE'].map((c) => <option key={c} value={c}>{c}</option>)}
            </CostingSelect>
          </CostingField>
          <CostingField label="Costing Date">
            <CostingInput type="date" value={form.costingDate} onChange={(e) => setForm({ ...form, costingDate: e.target.value })} />
          </CostingField>
          <CostingField label="Copper Price">
            <div className="flex items-center gap-2">
              <CostingInput value={form.copperPrice} onChange={(e) => setForm({ ...form, copperPrice: e.target.value })} />
              <span className="text-sm font-semibold text-slate-700 whitespace-nowrap">USD/MT</span>
            </div>
          </CostingField>
          <CostingField label="Aluminium Price">
            <div className="flex items-center gap-2">
              <CostingInput value={form.aluminiumPrice} onChange={(e) => setForm({ ...form, aluminiumPrice: e.target.value })} />
              <span className="text-sm font-semibold text-slate-700 whitespace-nowrap">USD/MT</span>
            </div>
          </CostingField>
        </div>
        <div className="mt-4">
          <CostingBtn variant="primary" onClick={() => void run()} disabled={busy}>
            Run Costing Validation
          </CostingBtn>
        </div>
      </CostingCard>

      {gates.length > 0 && (
        <CostingCard title={`Readiness gates (1–${gates.length})`} className="mt-4">
          <CostSheetGatesList gates={gates} />
          {reasons.length > 0 && (
            <ul className="mt-3 list-disc space-y-0.5 pl-4 text-xs text-red-700">
              {reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </CostingCard>
      )}

      {preview && (
        <CostingCard title="CostSheet estimate" className="mt-4">
          <CostSheetBreakdownView preview={preview} />
        </CostingCard>
      )}
    </>
  );
};
