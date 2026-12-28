import React, { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { Plus } from 'lucide-react';
import { activeSafetyVersion, DRUM_ORIENTATIONS, type DrumOrientation } from '../../../domain/stackingSafety/safetyTypes';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState } from '../../ui';
import { FieldGroup, FormDialog, Note, SearchInput } from '../masterData/MasterParts';
import { CheckInput, dateOnly, SelectInput, str, TextInput, textOrNull } from './PackingFields';
import { packingMasterApi, type DrumSafetyList } from './packingMasterApi';
import { SafetyVersionCard, VersionsSummary } from './SafetyVersionCard';
import { useLoaded } from './usePackingMaster';

/**
 * R13-7A: Master Data > Drum Safety Data. The manufacturer's stacking data for each drum. It starts empty and nothing is
 * filled in for you: only a version someone has verified against the manufacturer's document counts in the stacking checks.
 */

type DrumRow = DrumSafetyList['drums'][number];
type Version = DrumRow['versions'][number];

const ORIENTATION: Record<DrumOrientation, string> = { ON_SIDE: 'On side', UPRIGHT: 'Upright' };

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
  const { data, error, busy, run, setError } = useLoaded(() => packingMasterApi.drumSafety(token), [token]);
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState<{ versionNo: number | null; start: typeof blank; f: typeof blank } | null>(null);
  if (!data) return error ? <ErrorState title="The drum safety data did not load" message={error} /> : <LoadingState text="Loading the drum safety data..." />;

  const canEdit = data.access.canEdit;
  const drums = data.drums.filter((d) => !filter || `${d.drumCode} ${d.drumType ?? ''}`.toLowerCase().includes(filter.toLowerCase()));
  const drum: DrumRow | undefined = data.drums.find((d) => d.drumCode === code);
  const set = (k: keyof typeof blank) => (v: string | boolean) => setForm((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));
  const show = (versionNo: number | null, start: typeof blank) => {
    setError(null);
    setForm({ versionNo, start, f: start });
  };
  const close = () => {
    setError(null);
    setForm(null);
  };

  const submit = async () => {
    if (!form || !drum) return;
    const body = bodyOf(form.f);
    const ok = await run(() => (form.versionNo === null ? packingMasterApi.addDrumVersion(token, drum.drumCode, body) : packingMasterApi.updateDrumDraft(token, drum.drumCode, form.versionNo as number, body)), 'The safety data was not saved.');
    if (ok) setForm(null);
  };

  return (
    <div className="space-y-4" data-testid="drum-safety-panel">
      <Note>
        Stacking data comes from the manufacturer&apos;s document and starts empty. A version counts in the stacking checks only after it is verified; where a value is missing the result is &quot;unknown&quot;, never &quot;can stack&quot;.
      </Note>
      {!canEdit && <Note>You can read this data. Technical Office managers (the Section Heads included) and the administrator change it.</Note>}
      {error && !form && <Note tone="error">{error}</Note>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <Card role="region" aria-label="Drums" title="Drums">
          <SearchInput label="Filter the drums" placeholder="Filter drums" value={filter} onChange={setFilter} />
          <ul className="mt-3 max-h-80 space-y-1 overflow-auto lg:max-h-[32rem]" data-testid="drum-safety-list">
            {drums.map((d) => {
              const verified = d.versions.filter((v) => v.status === 'VERIFIED').length;
              const on = d.drumCode === code;
              return (
                <li key={d.drumCode}>
                  <button
                    type="button"
                    className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-field px-3 py-1.5 text-start text-[14px] font-semibold ${on ? 'bg-tint text-brand-500' : 'text-ink hover:bg-brand-50'}`}
                    onClick={() => {
                      setCode(d.drumCode);
                      setForm(null);
                    }}
                    aria-label={`Drum ${d.drumCode}`}
                    aria-current={on || undefined}
                  >
                    {d.drumCode} <Badge tone={verified ? 'success' : 'neutral'}>{verified ? `${verified} verified` : 'no verified data'}</Badge>
                  </button>
                </li>
              );
            })}
          </ul>
          {drums.length === 0 && <p className="eq-muted">No drum matches the filter.</p>}
        </Card>
        <section className="min-w-0 space-y-4" aria-label="Safety versions">
          {!drum ? (
            <EmptyState title="Choose a drum." hint="Its safety versions show here." />
          ) : (
            <>
              <Card
                title={`Drum ${drum.drumCode}${drum.drumType ? ` (${drum.drumType})` : ''}`}
                action={canEdit ? <Button variant="secondary" leadingIcon={Plus} onClick={() => show(null, blank)} data-testid="drum-safety-add">Add a version</Button> : undefined}
              >
                {drum.versions.length === 0 ? <p className="eq-muted">No safety data for this drum yet.</p> : <VersionsSummary count={drum.versions.length} active={activeSafetyVersion(drum.versions, new Date())} checks="stacking checks" />}
              </Card>
              <ul className="space-y-4" data-testid="drum-safety-versions">
                {drum.versions.map((v) => (
                  <SafetyVersionCard
                    key={v.versionNo}
                    testId="drum-safety-version"
                    label={`drum ${drum.drumCode}`}
                    versionNo={v.versionNo}
                    status={v.status}
                    verifiedBy={v.verifiedByName}
                    verifiedAt={v.verifiedAt}
                    canEdit={canEdit}
                    busy={busy}
                    facts={[
                      ['manufacturer', [v.manufacturer ?? 'not entered', v.manufacturerModel].filter(Boolean).join(' ')],
                      ['document', v.stackingInstructionRef ?? 'not entered'],
                      ['stacking', v.stackingPermitted == null ? 'not entered' : v.stackingPermitted ? 'permitted' : 'not permitted'],
                      ['max load', v.maxVerticalLoadKg == null ? 'not entered' : `${v.maxVerticalLoadKg} kg`],
                      ['max tiers', v.maxTiers ?? 'not entered'],
                      ['orientation', v.permittedOrientations?.map((o) => ORIENTATION[o] ?? o).join(', ') ?? 'not entered'],
                    ]}
                    onEdit={() => show(v.versionNo, formOf(v))}
                    onVerify={() => void run(() => packingMasterApi.verifyDrum(token, drum.drumCode, v.versionNo), 'The version was not verified.')}
                    onRetire={() => void run(() => packingMasterApi.retireDrum(token, drum.drumCode, v.versionNo), 'The version was not retired.')}
                  />
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
      {drum && form && canEdit && (
        <FormDialog
          wide
          title={form.versionNo === null ? `Drum ${drum.drumCode}: add a version` : `Edit draft version ${form.versionNo} of drum ${drum.drumCode}`}
          testId="drum-safety-form"
          dirty={JSON.stringify(form.f) !== JSON.stringify(form.start)}
          error={error}
          onClose={close}
          footer={
            <>
              <Button disabled={busy} onClick={() => void submit()} data-testid="drum-safety-save">{form.versionNo === null ? 'Save as a draft version' : 'Save the draft'}</Button>
              <Button variant="secondary" onClick={close}>Cancel</Button>
            </>
          }
        >
          <FieldGroup title="Document">
            <TextInput label="Manufacturer" value={form.f.manufacturer} onChange={set('manufacturer')} hint="Needed to verify the version" />
            <TextInput label="Model" value={form.f.manufacturerModel} onChange={set('manufacturerModel')} />
            <TextInput label="Stacking instruction (document and revision)" value={form.f.stackingInstructionRef} onChange={set('stackingInstructionRef')} hint="Needed to verify the version" />
          </FieldGroup>
          <FieldGroup title="Stacking">
            <SelectInput label="Stacking permitted" value={form.f.stackingPermitted} onChange={set('stackingPermitted')}>
              <option value="">Not entered</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </SelectInput>
            <TextInput label="Maximum vertical load (kg)" value={form.f.maxVerticalLoadKg} onChange={set('maxVerticalLoadKg')} inputMode="decimal" />
            <TextInput label="Maximum tiers" value={form.f.maxTiers} onChange={set('maxTiers')} inputMode="numeric" />
            <TextInput label="Support arrangement" value={form.f.supportArrangement} onChange={set('supportArrangement')} />
            <TextInput label="Can be stacked on (drum codes, or * for any)" value={form.f.canBeStackedOn} onChange={set('canBeStackedOn')} />
            <TextInput label="Approved securing method" value={form.f.approvedSecuringMethod} onChange={set('approvedSecuringMethod')} />
            <fieldset className="sm:col-span-2">
              <legend className="text-[13px] font-semibold text-ink">Permitted orientation</legend>
              <div className="space-y-2">
                {DRUM_ORIENTATIONS.map((o) => (
                  <div key={o} className="rounded-field border border-line px-3 py-1">
                    <CheckInput label={ORIENTATION[o]} checked={o === 'ON_SIDE' ? form.f.onSide : form.f.upright} onChange={set(o === 'ON_SIDE' ? 'onSide' : 'upright')} />
                  </div>
                ))}
              </div>
              <p className="eq-muted">On side: lying on one flange. Upright: standing on the flange edge.</p>
            </fieldset>
          </FieldGroup>
          <FieldGroup title="Validity">
            <TextInput label="Valid from" value={form.f.validFrom} onChange={set('validFrom')} hint="YYYY-MM-DD, optional" />
            <TextInput label="Valid to" value={form.f.validTo} onChange={set('validTo')} hint="YYYY-MM-DD, optional" />
          </FieldGroup>
        </FormDialog>
      )}
    </div>
  );
};
