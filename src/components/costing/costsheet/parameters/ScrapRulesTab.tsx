import React, { useState } from 'react';
import type { ScrapKind, ScrapPartRow, ScrapRuleRow } from '../../../../services/costSheetParametersApiService';
import { useCostSheetTable } from './useCostSheetTable';
import { CONTROL, Feedback, fromPercent, GHOST_BTN, isNumber, SAVE_BTN, toPercent } from './ParamCommon';

const KIND_LABEL: Record<ScrapKind, string> = {
  PERCENT: 'Percent of material',
  FIXED_LENGTH_M: 'Fixed length (m)',
  PER_CUT_M: 'Per cut (m)',
  FIXED_MASS_KG: 'Fixed mass (kg)',
};

interface PartDraft {
  kind: ScrapKind;
  value: string;
  group: string;
}

const toPartDraft = (p: ScrapPartRow): PartDraft => ({
  kind: p.kind,
  value: p.kind === 'PERCENT' ? toPercent(p.value) : String(p.value),
  group: p.materialGroup.join(', '),
});

const partBody = (p: PartDraft) => ({
  kind: p.kind,
  value: p.kind === 'PERCENT' ? fromPercent(p.value) : Number(p.value),
  materialGroup: p.kind === 'FIXED_MASS_KG' ? p.group.split(',').map((c) => c.trim()).filter(Boolean) : [],
});

const RuleCard: React.FC<{
  rule: ScrapRuleRow | null;
  saving: boolean;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
}> = ({ rule, saving, onSave }) => {
  const [ruleName, setRuleName] = useState(rule?.ruleName ?? '');
  const [name, setName] = useState(rule?.name ?? '');
  const [active, setActive] = useState(rule?.active ?? true);
  const [parts, setParts] = useState<PartDraft[]>(rule ? rule.parts.map(toPartDraft) : []);
  const setPart = (i: number, patch: Partial<PartDraft>) => setParts(parts.map((p, index) => (index === i ? { ...p, ...patch } : p)));
  const valid = ruleName.trim() !== '' && name.trim() !== '' && parts.every((p) => isNumber(p.value) && Number(p.value) >= 0);

  return (
    <div className="space-y-2 rounded-panel border border-slate-200 bg-white p-3">
      <div className="grid grid-cols-1 items-end gap-x-3 gap-y-2 md:grid-cols-[180px_1fr_auto_auto]">
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-slate-600">Rule name</span>
          <input className={CONTROL} value={ruleName} disabled={Boolean(rule)} placeholder="CONDUCTOR" onChange={(e) => setRuleName(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-slate-600">Description</span>
          <input className={CONTROL} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex h-9 items-center gap-1.5 text-xs text-slate-700">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>
        <button
          type="button"
          className={SAVE_BTN}
          disabled={saving || !valid}
          onClick={async () => {
            const ok = await onSave({ id: rule?.id, ruleName, name, active, parts: parts.map(partBody) });
            if (ok && !rule) {
              setRuleName('');
              setName('');
              setParts([]);
            }
          }}
        >
          {rule ? 'Save rule' : 'Add rule'}
        </button>
      </div>
      <div className="space-y-1.5">
        {parts.map((p, i) => (
          <div key={i} className="grid grid-cols-[170px_110px_1fr_auto] items-center gap-2">
            <select aria-label="Scrap kind" className={CONTROL} value={p.kind} onChange={(e) => setPart(i, { kind: e.target.value as ScrapKind, value: '0' })}>
              {(Object.keys(KIND_LABEL) as ScrapKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <input aria-label={p.kind === 'PERCENT' ? 'Scrap percent' : 'Scrap value'} inputMode="decimal" className={`${CONTROL} text-right`} value={p.value} onChange={(e) => setPart(i, { value: e.target.value })} />
            {p.kind === 'FIXED_MASS_KG' ? (
              <input aria-label="Raw material codes" className={CONTROL} placeholder="Raw material codes, comma separated" value={p.group} onChange={(e) => setPart(i, { group: e.target.value })} />
            ) : (
              <span className="text-[11px] text-slate-500">{p.kind === 'PERCENT' ? '% of the material mass' : p.kind === 'PER_CUT_M' ? 'metres lost at each cut' : 'metres lost per order'}</span>
            )}
            <button type="button" className={GHOST_BTN} onClick={() => setParts(parts.filter((_, index) => index !== i))}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className={GHOST_BTN} onClick={() => setParts([...parts, { kind: 'PERCENT', value: '0', group: '' }])}>
          Add part
        </button>
      </div>
    </div>
  );
};

/** Scrap rules of the CostSheet estimate. Rule scrap is the sum of its parts. */
export const ScrapRulesTab: React.FC<{ token: string | null }> = ({ token }) => {
  const table = useCostSheetTable<ScrapRuleRow[]>(token, 'scrap-rules', []);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        Each BOM material is matched to one rule by its description. Percent parts are a share of the material mass; fixed and per-cut parts are metres of cable lost; fixed mass parts apply to the listed materials together.
      </p>
      <Feedback error={table.error} notice={table.notice} />
      <RuleCard key="new" rule={null} saving={table.saving === 'new'} onSave={(body) => table.save('new', body)} />
      {table.data.map((rule) => (
        <RuleCard
          key={`${rule.id}:${JSON.stringify(rule.parts)}:${rule.name}:${rule.active}`}
          rule={rule}
          saving={table.saving === rule.id}
          onSave={(body) => table.save(rule.id, body)}
        />
      ))}
      {!table.loading && table.data.length === 0 && <p className="text-xs text-slate-500">No scrap rules are configured yet.</p>}
    </div>
  );
};
