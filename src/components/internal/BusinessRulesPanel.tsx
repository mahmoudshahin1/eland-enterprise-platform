/**
 * Administration, Platform settings: the business rules the owner may still change, and the weight of one m2 of each tape. Every save goes
 * to the server, which checks it, uses it from the next action on and keeps it in the audit trail (26 Dec 2026).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Card, Input, LoadingState, Table, TBody, Td, Th, THead } from '../ui';
import { Failure, Saved } from './admin/AdminParts';

export interface BusinessRuleRow {
  key: string;
  valueJson: unknown;
  rule: { label: string; help: string; unit?: string; min?: number; max?: number } | null;
}

export interface SquareMetreMaterialRow {
  code: string;
  description: string;
  kgPerM2: number | null;
  /** What Costing uses while none is entered. */
  approximateKgPerM2?: number | null;
  cables: number;
}

type Api = (url: string, init?: RequestInit) => Promise<any>;
const BASE = '/api/admin/platform';

/** A figure with its own Save, which is off until it changes. */
const FigureField: React.FC<{ name: string; value: string; unit: string; busy: boolean; testId: string; onSave: (text: string) => void }> = ({ name, value, unit, busy, testId, onSave }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <span className="flex flex-wrap items-center gap-2 text-[14px]">
      <span className="w-28">
        <Input type="text" inputMode="decimal" className="text-right tabular-nums" aria-label={name} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid={testId} />
      </span>
      <span className="text-muted">{unit}</span>
      <Button size="sm" variant="secondary" disabled={busy || draft.trim() === value} onClick={() => onSave(draft.trim())} data-testid={`${testId}-save`}>
        Save
      </Button>
    </span>
  );
};

export const BusinessRulesPanel: React.FC<{ api: Api; rules: BusinessRuleRow[]; onRulesChanged: () => Promise<void> }> = ({ api, rules, onRulesChanged }) => {
  const [materials, setMaterials] = useState<SquareMetreMaterialRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadMaterials = useCallback(async () => {
    setMaterials((await api(`${BASE}/square-metre-materials`)).materials);
  }, [api]);
  useEffect(() => {
    loadMaterials().catch((e: Error) => setError(e.message));
  }, [loadMaterials]);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const put = (path: string, body: unknown) => api(`${BASE}${path}`, { method: 'PUT', body: JSON.stringify(body) });
  const saveRule = (r: BusinessRuleRow, value: boolean | number) =>
    void run(async () => {
      await put(`/settings/${encodeURIComponent(r.key)}`, { value });
      await onRulesChanged();
      await loadMaterials();
    }, `Saved: ${r.rule!.label}.`);
  const saveFigure = (r: BusinessRuleRow, text: string) => {
    const { min = 0, max = 100, label } = r.rule!;
    const value = /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
    if (!(value >= min && value <= max)) {
      setNotice(null);
      setError(`${label}: enter a number from ${min} to ${max}.`);
      return;
    }
    saveRule(r, value);
  };
  const saveWeight = (m: SquareMetreMaterialRow, text: string) =>
    void run(async () => {
      await put(`/square-metre-materials/${encodeURIComponent(m.code)}`, { kgPerM2: text || null });
      await loadMaterials();
    }, `Saved: ${m.code}. The next cost calculation uses it.`);
  const missing = (materials ?? []).filter((m) => m.kgPerM2 === null).length;

  return (
    <div className="space-y-4" role="region" aria-label="Business rules" data-testid="business-rules">
      <Card title="Business rules" subtitle="A change works from the next action on. Quotations already costed keep their cost.">
        <div className="space-y-3">
          <Failure message={error} testId="business-rules-error" />
          <Saved message={notice} testId="business-rules-notice" />
          <ul className="divide-y divide-line">
            {rules.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-[min(260px,100%)] flex-1">
                  <p className="text-[14px] font-semibold text-ink">{r.rule!.label}</p>
                  <p className="eq-muted">{r.rule!.help}</p>
                </div>
                {typeof r.valueJson === 'boolean' ? (
                  <label className="inline-flex items-center gap-2 text-[14px] font-semibold text-ink">
                    <input type="checkbox" className="h-4 w-4" aria-label={r.rule!.label} checked={r.valueJson} disabled={busy} onChange={(e) => saveRule(r, e.target.checked)} data-testid={`rule-${r.key}`} />
                    {r.valueJson ? 'On' : 'Off'}
                  </label>
                ) : (
                  <FigureField name={r.rule!.label} value={String(r.valueJson)} unit={r.rule!.unit ?? ''} busy={busy} testId={`rule-${r.key}`} onSave={(text) => saveFigure(r, text)} />
                )}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card
        title="Weight of one m2 of each tape"
        subtitle={
          <>
            Tapes are used by the m2 and priced by the kg. Until its real weight is entered, a tape is costed with the approximate weight below, if that is on.
            {missing > 0 ? ` ${missing} of ${materials!.length} ${missing === 1 ? 'has' : 'have'} no weight yet.` : ''}
          </>
        }
        flushBody
      >
        {!materials && !error && <LoadingState inline text="Loading the tapes…" className="px-[18px] py-4" />}
        {materials && materials.length === 0 && <p className="eq-muted px-[18px] py-4">No material is used by the m2.</p>}
        {materials && materials.length > 0 && (
          <div data-testid="square-metre-materials">
            <Table minWidth={760} className="mt-3 border-0 shadow-none">
              <THead>
                <tr>
                  <Th>Code</Th>
                  <Th>Description</Th>
                  <Th numeric>Cables</Th>
                  <Th>Weight of one m2</Th>
                </tr>
              </THead>
              <TBody>
                {materials.map((m) => (
                  <tr key={m.code}>
                    <Td className="font-semibold">{m.code}</Td>
                    <Td>{m.description}</Td>
                    <Td numeric>{m.cables}</Td>
                    <Td>
                      <FigureField name={`Weight of one m2 of ${m.code}`} value={m.kgPerM2 === null ? '' : String(m.kgPerM2)} unit="kg" busy={busy} testId={`m2-${m.code}`} onSave={(text) => saveWeight(m, text)} />
                      {m.kgPerM2 === null && <p className="mt-1 text-[12px] text-near">{m.approximateKgPerM2 ? `Approximate now: ${m.approximateKgPerM2} kg` : 'Left out of the cost'}</p>}
                    </Td>
                  </tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
};
