import React, { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { Plus } from 'lucide-react';
import { activeSafetyVersion, FLOOR_CONCENTRATED_UNITS } from '../../../domain/stackingSafety/safetyTypes';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState } from '../../ui';
import { FieldGroup, FormDialog, Note } from '../masterData/MasterParts';
import { dateOnly, SelectInput, str, TextInput, textOrNull } from './PackingFields';
import { packingMasterApi, type ContainerSafetyList } from './packingMasterApi';
import { SafetyVersionCard, VersionsSummary } from './SafetyVersionCard';
import { useLoaded } from './usePackingMaster';

/**
 * R13-7A: Master Data > Container Safety Data. One spec per container type (20STD, 40STD, 40HQ, 40OT, each on its own: 40OT
 * never borrows the 40STD values). It starts empty; only a verified version counts, and a missing value makes the check "unknown".
 */

type Version = ContainerSafetyList['containers'][number]['versions'][number];

type FieldKey = keyof Version & string;
/** The fields as the form groups them. */
const GROUPS: Array<{ title: string; fields: Array<{ key: FieldKey; label: string; number?: boolean; hint?: string }> }> = [
  {
    title: 'Inside',
    fields: [
      { key: 'payloadKg', label: 'Payload (kg)', number: true },
      { key: 'internalLengthMm', label: 'Internal length (mm)', number: true },
      { key: 'internalWidthMm', label: 'Internal width (mm)', number: true },
      { key: 'internalHeightMm', label: 'Internal height (mm)', number: true },
      { key: 'loadingClearanceMm', label: 'Loading clearance (mm)', number: true },
    ],
  },
  {
    title: 'Door',
    fields: [
      { key: 'doorWidthMm', label: 'Door width (mm)', number: true },
      { key: 'doorHeightMm', label: 'Door height (mm)', number: true },
    ],
  },
  {
    title: 'Floor',
    fields: [
      { key: 'floorUniformLoadRating', label: 'Floor uniform load rating (kg per m2)', number: true },
      { key: 'floorConcentratedLoadRating', label: 'Floor concentrated load rating', number: true },
      { key: 'floorConcentratedLoadUnit', label: 'Unit of the concentrated floor rating' },
      { key: 'concentratedLoadMethodRef', label: 'Method for the concentrated floor load (reference)' },
    ],
  },
  {
    title: 'Source',
    fields: [
      { key: 'loadTestBasis', label: 'Test basis the source states' },
      { key: 'sourceRef', label: 'Source (document and revision)', hint: 'Needed to verify the version' },
    ],
  },
];
const FIELDS = GROUPS.flatMap((g) => g.fields).filter((f) => f.key !== 'floorConcentratedLoadUnit');

type Form = Record<string, string>;
const emptyForm = (): Form => ({ ...Object.fromEntries(FIELDS.map((x) => [x.key, ''])), floorConcentratedLoadUnit: '', validFrom: '', validTo: '' });
const formOf = (v: Version): Form => ({ ...Object.fromEntries(FIELDS.map((x) => [x.key, str(v[x.key] as string | number | null)])), floorConcentratedLoadUnit: str(v.floorConcentratedLoadUnit), validFrom: dateOnly(v.validFrom), validTo: dateOnly(v.validTo) });
const bodyOf = (f: Form) => ({
  ...Object.fromEntries(FIELDS.map((x) => [x.key, x.number ? textOrNull(f[x.key]) : f[x.key]])),
  floorUniformLoadUnit: textOrNull(f.floorUniformLoadRating) ? 'KG_PER_M2' : null,
  floorConcentratedLoadUnit: textOrNull(f.floorConcentratedLoadUnit),
  validFrom: textOrNull(f.validFrom),
  validTo: textOrNull(f.validTo),
});

export const ContainerSafetyPanel: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const { data, error, busy, run, setError } = useLoaded(() => packingMasterApi.containerSafety(token), [token]);
  const [typeCode, setTypeCode] = useState('');
  const [form, setForm] = useState<{ versionNo: number | null; start: Form; f: Form } | null>(null);
  if (!data) return error ? <ErrorState title="The container safety data did not load" message={error} /> : <LoadingState text="Loading the container safety data..." />;

  const canEdit = data.access.canEdit;
  const spec = data.containers.find((c) => c.typeCode === typeCode);
  const set = (k: string) => (v: string) => setForm((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));
  const show = (versionNo: number | null, start: Form) => {
    setError(null);
    setForm({ versionNo, start, f: start });
  };
  const close = () => {
    setError(null);
    setForm(null);
  };

  const submit = async () => {
    if (!form || !spec) return;
    const body = bodyOf(form.f);
    const ok = await run(() => (form.versionNo === null ? packingMasterApi.addContainerVersion(token, spec.typeCode, body) : packingMasterApi.updateContainerDraft(token, spec.typeCode, form.versionNo as number, body)), 'The safety data was not saved.');
    if (ok) setForm(null);
  };

  return (
    <div className="space-y-4" data-testid="container-safety-panel">
      <Note>Container ratings come from the container&apos;s own specification and start empty. A version counts only after it is verified; a missing value makes the check &quot;unknown&quot;.</Note>
      {!canEdit && <Note>You can read this data. Technical Office managers (the Section Heads included) and the administrator change it.</Note>}
      {error && !form && <Note tone="error">{error}</Note>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" role="tablist" aria-label="Container types">
        {data.containers.map((c) => {
          const verified = c.versions.filter((v) => v.status === 'VERIFIED').length;
          const on = c.typeCode === typeCode;
          return (
            <button
              key={c.typeCode}
              type="button"
              role="tab"
              aria-selected={on}
              className={`flex min-h-[52px] items-center justify-between gap-2 rounded-panel border px-4 py-2.5 text-start text-[15px] font-semibold ${on ? 'border-brand-500 bg-tint text-brand-500' : 'border-line bg-white text-ink hover:border-brand-500'}`}
              onClick={() => {
                setTypeCode(c.typeCode);
                setForm(null);
              }}
              data-testid="container-safety-type"
            >
              {c.typeCode} <Badge tone={verified ? 'success' : 'neutral'}>{verified ? `${verified} verified` : 'no verified data'}</Badge>
            </button>
          );
        })}
      </div>
      {!spec ? (
        <EmptyState title="Choose a container type." hint="Its safety versions show here." />
      ) : (
        <section className="space-y-4" aria-label={`Container ${spec.typeCode}`}>
          <Card
            title={`Container ${spec.typeCode}`}
            action={canEdit ? <Button variant="secondary" leadingIcon={Plus} onClick={() => show(null, emptyForm())} data-testid="container-safety-add">Add a version</Button> : undefined}
          >
            {spec.versions.length === 0 ? <p className="eq-muted">No safety data for this container type yet.</p> : <VersionsSummary count={spec.versions.length} active={activeSafetyVersion(spec.versions, new Date())} checks="load checks" />}
          </Card>
          <ul className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2" data-testid="container-safety-versions">
            {spec.versions.map((v) => (
              <SafetyVersionCard
                key={v.versionNo}
                testId="container-safety-version"
                columns={2}
                label={`container ${spec.typeCode}`}
                versionNo={v.versionNo}
                status={v.status}
                verifiedBy={v.verifiedByName}
                verifiedAt={v.verifiedAt}
                canEdit={canEdit}
                busy={busy}
                facts={[
                  ['source', v.sourceRef ?? 'not entered'],
                  ['payload', v.payloadKg == null ? 'not entered' : `${v.payloadKg} kg`],
                  ['inside', `${v.internalLengthMm ?? '?'} x ${v.internalWidthMm ?? '?'} x ${v.internalHeightMm ?? '?'} mm`],
                  ['door', `${v.doorWidthMm ?? '?'} x ${v.doorHeightMm ?? '?'} mm`],
                ]}
                onEdit={() => show(v.versionNo, formOf(v))}
                onVerify={() => void run(() => packingMasterApi.verifyContainer(token, spec.typeCode, v.versionNo), 'The version was not verified.')}
                onRetire={() => void run(() => packingMasterApi.retireContainer(token, spec.typeCode, v.versionNo), 'The version was not retired.')}
              />
            ))}
          </ul>
          {form && canEdit && (
            <FormDialog
              wide
              title={form.versionNo === null ? `Container ${spec.typeCode}: add a version` : `Edit draft version ${form.versionNo} of container ${spec.typeCode}`}
              testId="container-safety-form"
              dirty={JSON.stringify(form.f) !== JSON.stringify(form.start)}
              error={error}
              onClose={close}
              footer={
                <>
                  <Button variant="secondary" onClick={close}>Cancel</Button>
                  <Button disabled={busy} onClick={() => void submit()} data-testid="container-safety-save">{form.versionNo === null ? 'Save as a draft version' : 'Save the draft'}</Button>
                </>
              }
            >
              {GROUPS.map((group) => (
                <FieldGroup key={group.title} title={group.title}>
                  {group.fields.map((x) =>
                    x.key === 'floorConcentratedLoadUnit' ? (
                      <SelectInput key={x.key} label={x.label} value={form.f.floorConcentratedLoadUnit} onChange={set('floorConcentratedLoadUnit')}>
                        <option value="">Not entered</option>
                        {FLOOR_CONCENTRATED_UNITS.map((u) => <option key={u} value={u}>{u === 'KG_PER_CONTACT' ? 'kg per contact patch' : 'kg per metre of contact line'}</option>)}
                      </SelectInput>
                    ) : (
                      <TextInput key={x.key} label={x.label} value={form.f[x.key]} onChange={set(x.key)} inputMode={x.number ? 'decimal' : undefined} hint={x.hint} />
                    )
                  )}
                </FieldGroup>
              ))}
              <FieldGroup title="Validity">
                <TextInput label="Valid from" value={form.f.validFrom} onChange={set('validFrom')} hint="YYYY-MM-DD, optional" />
                <TextInput label="Valid to" value={form.f.validTo} onChange={set('validTo')} hint="YYYY-MM-DD, optional" />
              </FieldGroup>
            </FormDialog>
          )}
        </section>
      )}
    </div>
  );
};
