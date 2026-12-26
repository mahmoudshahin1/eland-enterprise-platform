/**
 * Administration, Platform settings: the business rules the owner may still change, and the weight of one m2 of each tape. Every save goes
 * to the server, which checks it, uses it from the next action on and keeps it in the audit trail (26 Dec 2026).
 */
import React, { useCallback, useEffect, useState } from 'react';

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
    <span className="inline-flex items-center gap-2 text-[13px]">
      <input type="text" inputMode="decimal" className="eq-input h-9 w-28 py-0 text-right tabular-nums" aria-label={name} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid={testId} />
      <span className="text-slate-600">{unit}</span>
      <button type="button" className="eq-btn2 h-9 min-h-0 px-3 py-0 text-[13px]" disabled={busy || draft.trim() === value} onClick={() => onSave(draft.trim())} data-testid={`${testId}-save`}>
        Save
      </button>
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
    <section className="eq-panel space-y-4 p-4" aria-label="Business rules" data-testid="business-rules">
      <div>
        <h2 className="eq-h2">Business rules</h2>
        <p className="mt-1 text-[13px] text-slate-600">A change works from the next action on. Quotations already costed keep their cost.</p>
      </div>
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert" data-testid="business-rules-error">{error}</p>}
      {notice && <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#0050a2]" role="status" data-testid="business-rules-notice">{notice}</p>}
      <ul className="divide-y divide-[#ccdcec] border border-[#ccdcec]">
        {rules.map((r) => (
          <li key={r.key} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
            <div className="min-w-[260px] flex-1">
              <p className="text-[14px] font-semibold text-[#002f60]">{r.rule!.label}</p>
              <p className="text-[13px] text-slate-600">{r.rule!.help}</p>
            </div>
            {typeof r.valueJson === 'boolean' ? (
              <label className="inline-flex items-center gap-2 text-[13px] font-semibold">
                <input type="checkbox" className="h-4 w-4" aria-label={r.rule!.label} checked={r.valueJson} disabled={busy} onChange={(e) => saveRule(r, e.target.checked)} data-testid={`rule-${r.key}`} />
                {r.valueJson ? 'On' : 'Off'}
              </label>
            ) : (
              <FigureField name={r.rule!.label} value={String(r.valueJson)} unit={r.rule!.unit ?? ''} busy={busy} testId={`rule-${r.key}`} onSave={(text) => saveFigure(r, text)} />
            )}
          </li>
        ))}
      </ul>

      <div className="space-y-2">
        <h3 className="font-bold text-[#002f60]">Weight of one m2 of each tape</h3>
        <p className="text-[13px] text-slate-600">
          Tapes are used by the m2 and priced by the kg. Until its real weight is entered, a tape is costed with the approximate weight below, if that is on.
          {missing > 0 ? ` ${missing} of ${materials!.length} ${missing === 1 ? 'has' : 'have'} no weight yet.` : ''}
        </p>
        {materials && materials.length === 0 && <p className="text-[13px] text-slate-600">No material is used by the m2.</p>}
        {materials && materials.length > 0 && (
          <div className="overflow-x-auto border border-[#ccdcec]">
            <table className="eq-table" data-testid="square-metre-materials">
              <thead>
                <tr><th>Code</th><th>Description</th><th className="eq-num">Cables</th><th>Weight of one m2</th></tr>
              </thead>
              <tbody>
                {materials.map((m) => (
                  <tr key={m.code}>
                    <td className="font-semibold">{m.code}</td>
                    <td>{m.description}</td>
                    <td className="eq-num">{m.cables}</td>
                    <td>
                      <FigureField name={`Weight of one m2 of ${m.code}`} value={m.kgPerM2 === null ? '' : String(m.kgPerM2)} unit="kg" busy={busy} testId={`m2-${m.code}`} onSave={(text) => saveWeight(m, text)} />
                      {m.kgPerM2 === null && <div className="mt-1 text-[12px] text-[#9a3412]">{m.approximateKgPerM2 ? `Approximate now: ${m.approximateKgPerM2} kg` : 'Left out of the cost'}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
