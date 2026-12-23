import React, { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { DRUM_ORIENTATIONS } from '../../../domain/stackingSafety/safetyTypes';
import { dateOnly, Field, inputClass, Notice, str, TextInput, textOrNull } from './PackingFields';
import { packingMasterApi, type DrumSafetyList } from './packingMasterApi';
import { SafetyVersionActions } from './SafetyVersionActions';
import { useLoaded } from './usePackingMaster';

/**
 * R13-7A: Master Data > Drum Safety Data. The manufacturer's stacking data for each drum. It starts empty and nothing is
 * filled in for you: only a version someone has verified against the manufacturer's document counts in the stacking checks.
 */

type DrumRow = DrumSafetyList['drums'][number];
type Version = DrumRow['versions'][number];

const blank = { manufacturer: '', manufacturerModel: '', stackingInstructionRef: '', stackingPermitted: '', maxVerticalLoadKg: '', supportArrangement: '', onSide: false, upright: false, maxTiers: '', canBeStackedOn: '', approvedSecuringMethod: '', validFrom: '', validTo: '' };

function formOf(v: Version): typeof blank {
  return {
    manufacturer: str(v.manufacturer),
    manufacturerModel: str(v.manufacturerModel),
    stackingInstructionRef: str(v.stackingInstructionRef),
    stackingPermitted: v.stackingPermitted === null ? '' : v.stackingPermitted ? 'yes' : 'no',
    maxVerticalLoadKg: str(v.maxVerticalLoadKg),
    supportArrangement: str(v.supportArrangement),
    onSide: Boolean(v.permittedOrientations?.includes('ON_SIDE')),
    upright: Boolean(v.permittedOrientations?.includes('UPRIGHT')),
    maxTiers: str(v.maxTiers),
    canBeStackedOn: (v.canBeStackedOn ?? []).join(', '),
    approvedSecuringMethod: str(v.approvedSecuringMethod),
    validFrom: dateOnly(v.validFrom),
    validTo: dateOnly(v.validTo),
  };
}

function bodyOf(f: typeof blank) {
  const orientations = [f.onSide ? 'ON_SIDE' : null, f.upright ? 'UPRIGHT' : null].filter(Boolean);
  const stackOn = f.canBeStackedOn.split(',').map((s) => s.trim()).filter(Boolean);
  return {
    manufacturer: f.manufacturer,
    manufacturerModel: f.manufacturerModel,
    stackingInstructionRef: f.stackingInstructionRef,
    stackingPermitted: f.stackingPermitted === 'yes' ? true : f.stackingPermitted === 'no' ? false : null,
    maxVerticalLoadKg: textOrNull(f.maxVerticalLoadKg),
    supportArrangement: f.supportArrangement,
    permittedOrientations: orientations.length ? orientations : null,
    maxTiers: textOrNull(f.maxTiers),
    canBeStackedOn: stackOn.length ? stackOn : null,
    approvedSecuringMethod: f.approvedSecuringMethod,
    validFrom: textOrNull(f.validFrom),
    validTo: textOrNull(f.validTo),
  };
}

export const DrumSafetyPanel: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const { data, error, busy, run } = useLoaded(() => packingMasterApi.drumSafety(token), [token]);
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState<{ versionNo: number | null; f: typeof blank } | null>(null);
  if (!data) return <Notice tone={error ? 'error' : 'info'}>{error ?? 'Loading the drum safety data...'}</Notice>;

  const canEdit = data.access.canEdit;
  const drums = data.drums.filter((d) => !filter || `${d.drumCode} ${d.drumType ?? ''}`.toLowerCase().includes(filter.toLowerCase()));
  const drum: DrumRow | undefined = data.drums.find((d) => d.drumCode === code);
  const set = (k: keyof typeof blank) => (v: string | boolean) => setForm((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));

  const submit = async () => {
    if (!form || !drum) return;
    const body = bodyOf(form.f);
    const ok = await run(() => (form.versionNo === null ? packingMasterApi.addDrumVersion(token, drum.drumCode, body) : packingMasterApi.updateDrumDraft(token, drum.drumCode, form.versionNo as number, body)), 'The safety data was not saved.');
    if (ok) setForm(null);
  };

  return (
    <div className="space-y-3" data-testid="drum-safety-panel">
      <Notice>
        Stacking data comes from the manufacturer's document and starts empty. A version counts in the stacking checks only after it is verified; where a value is missing the result is "unknown", never "can stack".
      </Notice>
      {!canEdit && <Notice>You can read this data. Technical Office managers (the Section Heads included) and the administrator change it.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid gap-3 md:grid-cols-[18rem_1fr]">
        <section className="space-y-1 border border-[#ccdcec] bg-white p-2" aria-label="Drums">
          <input className={inputClass} aria-label="Filter the drums" placeholder="Filter drums" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ul className="max-h-80 overflow-auto text-[12px]" data-testid="drum-safety-list">
            {drums.map((d) => {
              const verified = d.versions.filter((v) => v.status === 'VERIFIED').length;
              return (
                <li key={d.drumCode}>
                  <button type="button" className={`w-full px-2 py-1 text-left ${d.drumCode === code ? 'bg-[#e8f1fb] font-bold' : ''}`} onClick={() => { setCode(d.drumCode); setForm(null); }} aria-label={`Drum ${d.drumCode}`}>
                    {d.drumCode} <span className="font-normal text-slate-500">{verified ? `${verified} verified` : 'no verified data'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="space-y-2 border border-[#ccdcec] bg-white p-3" aria-label="Safety versions">
          {!drum ? (
            <Notice>Choose a drum.</Notice>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-bold text-[#0050a2]">Drum {drum.drumCode}{drum.drumType ? ` (${drum.drumType})` : ''}</h3>
                {canEdit && !form && <button type="button" className="eq-btn2" onClick={() => setForm({ versionNo: null, f: blank })} data-testid="drum-safety-add">Add a version</button>}
              </div>
              {drum.versions.length === 0 && <Notice>No safety data for this drum yet.</Notice>}
              <ul className="space-y-2" data-testid="drum-safety-versions">
                {drum.versions.map((v) => (
                  <li key={v.versionNo} className="border border-[#e2ebf5] p-2 text-[12px]" data-testid="drum-safety-version">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <strong>Version {v.versionNo}</strong>
                      <SafetyVersionActions label={`drum ${drum.drumCode}`} versionNo={v.versionNo} status={v.status} verifiedBy={v.verifiedByName} verifiedAt={v.verifiedAt} canEdit={canEdit} busy={busy}
                        onEdit={() => setForm({ versionNo: v.versionNo, f: formOf(v) })}
                        onVerify={() => void run(() => packingMasterApi.verifyDrum(token, drum.drumCode, v.versionNo), 'The version was not verified.')}
                        onRetire={() => void run(() => packingMasterApi.retireDrum(token, drum.drumCode, v.versionNo), 'The version was not retired.')} />
                    </div>
                    <p className="text-slate-700">
                      {v.manufacturer ?? 'manufacturer not entered'} {v.manufacturerModel ?? ''} | document: {v.stackingInstructionRef ?? 'not entered'} | stacking {v.stackingPermitted === null ? 'not entered' : v.stackingPermitted ? 'permitted' : 'not permitted'} | max load {v.maxVerticalLoadKg ?? 'not entered'} kg | max tiers {v.maxTiers ?? 'not entered'} | orientation {v.permittedOrientations?.join(', ') ?? 'not entered'}
                    </p>
                  </li>
                ))}
              </ul>
              {form && canEdit && (
                <div className="grid grid-cols-1 gap-2 border-t border-[#e2ebf5] pt-2 md:grid-cols-3" data-testid="drum-safety-form">
                  <TextInput label="Manufacturer" value={form.f.manufacturer} onChange={set('manufacturer')} />
                  <TextInput label="Model" value={form.f.manufacturerModel} onChange={set('manufacturerModel')} />
                  <TextInput label="Stacking instruction (document and revision)" value={form.f.stackingInstructionRef} onChange={set('stackingInstructionRef')} />
                  <Field label="Stacking permitted">
                    <select className={inputClass} aria-label="Stacking permitted" value={form.f.stackingPermitted} onChange={(e) => set('stackingPermitted')(e.target.value)}>
                      <option value="">Not entered</option><option value="yes">Yes</option><option value="no">No</option>
                    </select>
                  </Field>
                  <TextInput label="Maximum vertical load (kg)" value={form.f.maxVerticalLoadKg} onChange={set('maxVerticalLoadKg')} inputMode="decimal" />
                  <TextInput label="Support arrangement" value={form.f.supportArrangement} onChange={set('supportArrangement')} />
                  <Field label="Permitted orientation" hint="On side: lying on one flange. Upright: standing on the flange edge.">
                    <span className="flex gap-3 text-[12px] font-normal">
                      {DRUM_ORIENTATIONS.map((o) => (
                        <label key={o} className="flex items-center gap-1">
                          <input type="checkbox" checked={o === 'ON_SIDE' ? form.f.onSide : form.f.upright} onChange={(e) => set(o === 'ON_SIDE' ? 'onSide' : 'upright')(e.target.checked)} aria-label={o === 'ON_SIDE' ? 'On side' : 'Upright'} />
                          {o === 'ON_SIDE' ? 'On side' : 'Upright'}
                        </label>
                      ))}
                    </span>
                  </Field>
                  <TextInput label="Maximum tiers" value={form.f.maxTiers} onChange={set('maxTiers')} inputMode="numeric" />
                  <TextInput label="Can be stacked on (drum codes, or * for any)" value={form.f.canBeStackedOn} onChange={set('canBeStackedOn')} />
                  <TextInput label="Approved securing method" value={form.f.approvedSecuringMethod} onChange={set('approvedSecuringMethod')} />
                  <TextInput label="Valid from" value={form.f.validFrom} onChange={set('validFrom')} hint="YYYY-MM-DD, optional" />
                  <TextInput label="Valid to" value={form.f.validTo} onChange={set('validTo')} hint="YYYY-MM-DD, optional" />
                  <div className="flex gap-2 md:col-span-3">
                    <button type="button" className="eq-btn2 font-semibold" disabled={busy} onClick={() => void submit()} data-testid="drum-safety-save">{form.versionNo === null ? 'Save as a draft version' : 'Save the draft'}</button>
                    <button type="button" className="eq-btn2" onClick={() => setForm(null)}>Cancel</button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
