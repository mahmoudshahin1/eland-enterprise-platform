import React, { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { FLOOR_CONCENTRATED_UNITS } from '../../../domain/stackingSafety/safetyTypes';
import { dateOnly, Field, inputClass, Notice, str, TextInput, textOrNull } from './PackingFields';
import { packingMasterApi, type ContainerSafetyList } from './packingMasterApi';
import { SafetyVersionActions } from './SafetyVersionActions';
import { useLoaded } from './usePackingMaster';

/**
 * R13-7A: Master Data > Container Safety Data. One spec per container type (20STD, 40STD, 40HQ, 40OT, each on its own: 40OT
 * never borrows the 40STD values). It starts empty; only a verified version counts, and a missing value makes the check "unknown".
 */

type Version = ContainerSafetyList['containers'][number]['versions'][number];

const NUMBER_FIELDS: Array<[keyof Version & string, string]> = [
  ['payloadKg', 'Payload (kg)'],
  ['internalLengthMm', 'Internal length (mm)'],
  ['internalWidthMm', 'Internal width (mm)'],
  ['internalHeightMm', 'Internal height (mm)'],
  ['doorWidthMm', 'Door width (mm)'],
  ['doorHeightMm', 'Door height (mm)'],
  ['loadingClearanceMm', 'Loading clearance (mm)'],
  ['floorUniformLoadRating', 'Floor uniform load rating (kg per m2)'],
  ['floorConcentratedLoadRating', 'Floor concentrated load rating'],
];
const TEXT_FIELDS: Array<[keyof Version & string, string, string?]> = [
  ['loadTestBasis', 'Test basis the source states'],
  ['concentratedLoadMethodRef', 'Method for the concentrated floor load (reference)'],
  ['sourceRef', 'Source (document and revision)'],
];

type Form = Record<string, string>;
const emptyForm = (): Form => ({ ...Object.fromEntries([...NUMBER_FIELDS, ...TEXT_FIELDS].map(([k]) => [k, ''])), floorConcentratedLoadUnit: '', validFrom: '', validTo: '' });
const formOf = (v: Version): Form => ({ ...Object.fromEntries([...NUMBER_FIELDS, ...TEXT_FIELDS].map(([k]) => [k, str(v[k] as string | number | null)])), floorConcentratedLoadUnit: str(v.floorConcentratedLoadUnit), validFrom: dateOnly(v.validFrom), validTo: dateOnly(v.validTo) });
const bodyOf = (f: Form) => ({
  ...Object.fromEntries(NUMBER_FIELDS.map(([k]) => [k, textOrNull(f[k])])),
  ...Object.fromEntries(TEXT_FIELDS.map(([k]) => [k, f[k]])),
  floorUniformLoadUnit: textOrNull(f.floorUniformLoadRating) ? 'KG_PER_M2' : null,
  floorConcentratedLoadUnit: textOrNull(f.floorConcentratedLoadUnit),
  validFrom: textOrNull(f.validFrom),
  validTo: textOrNull(f.validTo),
});

export const ContainerSafetyPanel: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const { data, error, busy, run } = useLoaded(() => packingMasterApi.containerSafety(token), [token]);
  const [typeCode, setTypeCode] = useState('');
  const [form, setForm] = useState<{ versionNo: number | null; f: Form } | null>(null);
  if (!data) return <Notice tone={error ? 'error' : 'info'}>{error ?? 'Loading the container safety data...'}</Notice>;

  const canEdit = data.access.canEdit;
  const spec = data.containers.find((c) => c.typeCode === typeCode);
  const set = (k: string) => (v: string) => setForm((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));

  const submit = async () => {
    if (!form || !spec) return;
    const body = bodyOf(form.f);
    const ok = await run(() => (form.versionNo === null ? packingMasterApi.addContainerVersion(token, spec.typeCode, body) : packingMasterApi.updateContainerDraft(token, spec.typeCode, form.versionNo as number, body)), 'The safety data was not saved.');
    if (ok) setForm(null);
  };

  return (
    <div className="space-y-3" data-testid="container-safety-panel">
      <Notice>Container ratings come from the container's own specification and start empty. A version counts only after it is verified; a missing value makes the check "unknown".</Notice>
      {!canEdit && <Notice>You can read this data. Technical Office managers (the Section Heads included) and the administrator change it.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Container types">
        {data.containers.map((c) => {
          const verified = c.versions.filter((v) => v.status === 'VERIFIED').length;
          return (
            <button key={c.typeCode} type="button" role="tab" aria-selected={c.typeCode === typeCode} className={`eq-btn2 ${c.typeCode === typeCode ? 'font-bold' : ''}`} onClick={() => { setTypeCode(c.typeCode); setForm(null); }} data-testid="container-safety-type">
              {c.typeCode} <span className="font-normal text-slate-500">{verified ? `${verified} verified` : 'no verified data'}</span>
            </button>
          );
        })}
      </div>
      {!spec ? (
        <Notice>Choose a container type.</Notice>
      ) : (
        <section className="space-y-2 border border-[#ccdcec] bg-white p-3" aria-label={`Container ${spec.typeCode}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-bold text-[#0050a2]">Container {spec.typeCode}</h3>
            {canEdit && !form && <button type="button" className="eq-btn2" onClick={() => setForm({ versionNo: null, f: emptyForm() })} data-testid="container-safety-add">Add a version</button>}
          </div>
          {spec.versions.length === 0 && <Notice>No safety data for this container type yet.</Notice>}
          <ul className="space-y-2" data-testid="container-safety-versions">
            {spec.versions.map((v) => (
              <li key={v.versionNo} className="border border-[#e2ebf5] p-2 text-[12px]" data-testid="container-safety-version">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <strong>Version {v.versionNo}</strong>
                  <SafetyVersionActions label={`container ${spec.typeCode}`} versionNo={v.versionNo} status={v.status} verifiedBy={v.verifiedByName} verifiedAt={v.verifiedAt} canEdit={canEdit} busy={busy}
                    onEdit={() => setForm({ versionNo: v.versionNo, f: formOf(v) })}
                    onVerify={() => void run(() => packingMasterApi.verifyContainer(token, spec.typeCode, v.versionNo), 'The version was not verified.')}
                    onRetire={() => void run(() => packingMasterApi.retireContainer(token, spec.typeCode, v.versionNo), 'The version was not retired.')} />
                </div>
                <p className="text-slate-700">Source: {v.sourceRef ?? 'not entered'} | payload {v.payloadKg ?? 'not entered'} kg | inside {v.internalLengthMm ?? '?'} x {v.internalWidthMm ?? '?'} x {v.internalHeightMm ?? '?'} mm | door {v.doorWidthMm ?? '?'} x {v.doorHeightMm ?? '?'} mm</p>
              </li>
            ))}
          </ul>
          {form && canEdit && (
            <div className="grid grid-cols-1 gap-2 border-t border-[#e2ebf5] pt-2 md:grid-cols-3" data-testid="container-safety-form">
              {NUMBER_FIELDS.map(([k, label]) => (
                <TextInput key={k} label={label} value={form.f[k]} onChange={set(k)} inputMode="decimal" />
              ))}
              <Field label="Unit of the concentrated floor rating">
                <select className={inputClass} aria-label="Unit of the concentrated floor rating" value={form.f.floorConcentratedLoadUnit} onChange={(e) => set('floorConcentratedLoadUnit')(e.target.value)}>
                  <option value="">Not entered</option>
                  {FLOOR_CONCENTRATED_UNITS.map((u) => <option key={u} value={u}>{u === 'KG_PER_CONTACT' ? 'kg per contact patch' : 'kg per metre of contact line'}</option>)}
                </select>
              </Field>
              {TEXT_FIELDS.map(([k, label]) => (
                <TextInput key={k} label={label} value={form.f[k]} onChange={set(k)} />
              ))}
              <TextInput label="Valid from" value={form.f.validFrom} onChange={set('validFrom')} hint="YYYY-MM-DD, optional" />
              <TextInput label="Valid to" value={form.f.validTo} onChange={set('validTo')} hint="YYYY-MM-DD, optional" />
              <div className="flex gap-2 md:col-span-3">
                <button type="button" className="eq-btn2 font-semibold" disabled={busy} onClick={() => void submit()} data-testid="container-safety-save">{form.versionNo === null ? 'Save as a draft version' : 'Save the draft'}</button>
                <button type="button" className="eq-btn2" onClick={() => setForm(null)}>Cancel</button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
