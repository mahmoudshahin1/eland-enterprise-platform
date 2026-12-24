import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { CustomerPageHero } from './CustomerPageHero';
import { useCableConfigurator } from '../cable-configurator/v2/hooks/useCableConfigurator';
import { sendToTechnicalOffice } from '../../api/cableConfiguratorApi';
import {
  CONFIGURATOR_FIELD_BY_KEY,
  CONFIGURATOR_FIELDS,
  CONFIGURATOR_SECTIONS,
  CORE_COLOURS,
  type ConfiguratorFieldKey,
  type ConfiguratorSelections,
} from '../../domain/cableConfigurator/cableConfiguratorFields';
import { fieldApplicability, visibleOptionsFor } from '../../domain/cableConfigurator/cableConfiguratorEngine';
import { configuratorFieldLabel } from '../cable-configurator/v2/hooks/useCableConfigurator';
import { autoFillTotal, evaluateLengthPlan, lengthPlanToLine, type LengthPlan } from '../../domain/orderLengthPlan';
import { NoticeDialog } from '../ui/NoticeDialog';
import { CableModel3D } from '../cable3d/CableModel3D';
import {
  addCommercialInquiryLine,
  createCommercialInquiry,
  fetchCommercialInquiries,
  fetchCommercialInquiry,
  uploadInquiryAttachment,
  type CommercialInquiryDto,
} from '../../services/commercialInquiryApiService';
import { CUSTOMER_HOME_PATH, customerInquiryDetailPath } from '../../app/shellRoutes';
import { BUILD_SEED_KEY, STUDIO_STORAGE_KEY, readSession, selectionsFromStorage, writeSession, type BuildSeed } from './cableStudioStorage';
import { buildResultStatus, parameterSetCount } from './buildViaParametersModel';

/**
 * Customer "Build via parameters" (canvas VipParams + VipSendTcr, rc7) — replaces the embedded legacy configurator.
 * Pick the approved parameters; each list shows how many released cables still match. A released match is selected
 * onto an inquiry; a valid new design is added to ONE Technical Office request that holds all new lines (one TCR each).
 * `?inquiry=<id>` (opened from an inquiry's "Add cable line") puts everything on that inquiry and returns to it.
 */

/** Quantity of one line as typed: total metres, and optionally drums × cutting length (rc8). */
interface LineQty {
  totalM: string;
  drums: string;
  cutM: string;
}
interface ReleasedPick extends LineQty {
  materialNumber: string;
  description: string;
}
interface DesignPick extends LineQty {
  id: string;
  selections: ConfiguratorSelections;
  construction: string;
  requestAnyway: boolean;
}
/** A line whose drums × cutting does not equal its total, waiting for the customer's choice. */
interface QtyConflict {
  key: string;
  label: string;
  plan: LengthPlan;
}

const EDITABLE = new Set(['DRAFT', 'UNDER_REVIEW']);
const TOTAL_FIELDS = CONFIGURATOR_FIELDS.length;

export function BuildViaParametersPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const presetInquiryId = params.get('inquiry');
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken || '';
  // A design handed over from Cable Studio (selections and, optionally, the released cable picked there).
  const [seed] = useState<BuildSeed | null>(() => {
    const value = readSession<BuildSeed>(BUILD_SEED_KEY);
    try {
      sessionStorage.removeItem(BUILD_SEED_KEY);
    } catch {
      /* ignore */
    }
    return value;
  });
  const state = useCableConfigurator(jwtToken, { withFacets: true, initial: () => selectionsFromStorage(seed?.selections) });
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(['fv', 'cd', 'ci']));
  const [released, setReleased] = useState<ReleasedPick[]>(() =>
    seed?.pick ? [{ materialNumber: seed.pick.materialNumber, description: seed.pick.description, totalM: '1000', drums: '', cutM: '' }] : []
  );
  const [designs, setDesigns] = useState<DesignPick[]>([]);
  const [inquiries, setInquiries] = useState<CommercialInquiryDto[]>([]);
  const [presetInquiry, setPresetInquiry] = useState<CommercialInquiryDto | null>(null);
  const [target, setTarget] = useState<string>(presetInquiryId || 'new');
  const [qtyDefault, setQtyDefault] = useState<LineQty>({ totalM: '1000', drums: '', cutM: '' });
  const [conflicts, setConflicts] = useState<{ items: QtyConflict[]; then: 'released' | 'designs' } | null>(null);
  const [conflictChoice, setConflictChoice] = useState<'total' | 'clear'>('total');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetchCommercialInquiries(token, { pageSize: 100 } as never)
      .then((r) => setInquiries((r.inquiries || []).filter((i) => EDITABLE.has(String(i.status).toUpperCase()))))
      .catch(() => setInquiries([]));
    if (presetInquiryId) {
      fetchCommercialInquiry(token, presetInquiryId)
        .then((inq) => setPresetInquiry(inq))
        .catch(() => setPresetInquiry(null));
    }
  }, [token, presetInquiryId]);

  const sel = state.selections;
  const facets = state.evaluation?.facets || {};
  const setCount = parameterSetCount(sel);
  const result = buildResultStatus({
    verdict: state.verdict,
    pending: state.catalogPending || state.evaluating,
    matchTotal: state.evaluation?.matchTotal ?? 0,
    partialMatchTotal: state.evaluation?.partialMatchTotal ?? null,
  });
  const matches = state.evaluation?.matches || [];

  const targetInquiry = async (): Promise<{ id: string; inquiryNumber: string }> => {
    if (target !== 'new') {
      const found = inquiries.find((i) => i.id === target) || (presetInquiry && presetInquiry.id === target ? presetInquiry : null);
      if (found) return found;
      if (presetInquiryId && target === presetInquiryId) return { id: presetInquiryId, inquiryNumber: presetInquiry?.inquiryNumber || '' };
    }
    const created = await createCommercialInquiry(token, {
      customerName: currentUser?.companyName || currentUser?.fullName || undefined,
      contactPerson: currentUser?.fullName || undefined,
      projectName: 'Cables built via parameters',
      currency: 'USD',
      notes: 'Created from Build via parameters.',
    });
    setTarget(created.id);
    return created;
  };

  const selectMatch = (materialNumber: string, description: string) =>
    setReleased((prev) => (prev.some((p) => p.materialNumber === materialNumber) ? prev : [...prev, { materialNumber, description, ...qtyDefault }]));

  const addDesign = (requestAnyway: boolean) =>
    setDesigns((prev) => [
      ...prev,
      { id: `d-${Date.now()}-${prev.length}`, selections: sel, construction: state.construction, requestAnyway, ...qtyDefault },
    ]);

  const patchQty = <T extends LineQty>(row: T, key: keyof LineQty, value: string): T => autoFillTotal({ ...row, [key]: value }, key);

  /** Lines whose drums × cutting differs from the total (or that are half filled) — asked about before saving. */
  const qtyIssues = (rows: Array<LineQty & { label: string; key: string }>): QtyConflict[] =>
    rows
      .map((r) => ({ key: r.key, label: r.label, plan: evaluateLengthPlan(r) }))
      .filter((c) => c.plan.status === 'MISMATCH' || c.plan.status === 'INCOMPLETE' || c.plan.status === 'EMPTY');

  const resolveConflicts = () => {
    if (!conflicts) return;
    const keys = new Set(conflicts.items.map((c) => c.key));
    const fix = <T extends LineQty>(row: T, key: string): T => {
      if (!keys.has(key)) return row;
      const plan = evaluateLengthPlan(row);
      if (conflictChoice === 'total' && plan.scheduledM != null) return { ...row, totalM: String(Math.round(plan.scheduledM)) };
      return { ...row, drums: '', cutM: '', totalM: row.totalM || (plan.scheduledM != null ? String(Math.round(plan.scheduledM)) : '1000') };
    };
    setReleased((prev) => prev.map((r) => fix(r, `r-${r.materialNumber}`)));
    setDesigns((prev) => prev.map((d) => fix(d, d.id)));
    setConflicts(null);
  };

  const addReleased = async () => {
    const issues = qtyIssues(released.map((r) => ({ ...r, key: `r-${r.materialNumber}`, label: r.materialNumber })));
    if (issues.length) {
      setConflictChoice(issues.some((i) => i.plan.scheduledM != null) ? 'total' : 'clear');
      setConflicts({ items: issues, then: 'released' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const inquiry = await targetInquiry();
      for (const c of released) {
        const qty = lengthPlanToLine(evaluateLengthPlan(c));
        await addCommercialInquiryLine(token, inquiry.id, {
          materialNumber: c.materialNumber,
          cableDescription: c.description,
          ...qty,
        });
      }
      setReleased([]);
      navigate(customerInquiryDetailPath(inquiry.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const preview = () => {
    writeSession(STUDIO_STORAGE_KEY, designs[designs.length - 1]?.selections || sel);
    navigate('/customer/cable-studio');
  };

  const toggleSection = (id: string) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const targetLabel =
    presetInquiry && target === presetInquiry.id ? presetInquiry.inquiryNumber : inquiries.find((i) => i.id === target)?.inquiryNumber || null;

  return (
    <div className="flex flex-col gap-4" data-testid="build-via-parameters-page">
      <CustomerPageHero
        breadcrumbs={[
          { label: 'Home', to: CUSTOMER_HOME_PATH },
          presetInquiryId && presetInquiry
            ? { label: presetInquiry.inquiryNumber, to: customerInquiryDetailPath(presetInquiryId) }
            : { label: 'Product catalog', to: '/customer/products' },
          { label: 'Build via parameters' },
        ]}
        title="Build via parameters"
        subtitle="Pick the approved cable parameters. If a released cable matches, select it. If none matches, add the design to one request for the Technical Office."
        actions={
          <>
            <button type="button" className="eq-btn2" onClick={state.reset}>
              Reset parameters
            </button>
            <button type="button" className="eq-btn" onClick={preview}>
              Open in Cable Studio (3D)
            </button>
          </>
        }
      />
      {error ? (
        <div role="alert" className="border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-[14px]">
          {error}
        </div>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="eq-card" aria-label="Cable parameters">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ccdcec] px-4 py-3">
              <h2 className="eq-h2">Cable parameters</h2>
              <span className="text-[12px] text-[#3373b5]" data-testid="parameters-set-count">
                {setCount} of {TOTAL_FIELDS} set · lists show only values that still match
                {state.evaluation?.catalogTotal != null ? ` · ${state.evaluation.catalogTotal} released cables` : ''}
              </span>
            </header>
            {state.cleared.length > 0 && (
              <p className="border-b border-[#ccdcec] bg-[#fff7e6] px-4 py-2 text-[13px] text-[#8a5a00]" data-testid="cleared-notice">
                Cleared because it no longer fits your other choices: <b>{state.cleared.map(configuratorFieldLabel).join(', ')}</b>.
              </p>
            )}
            {/* Each parameter group is its own light bordered block with a little space between,
                so one group is clearly separated from the next. */}
            <div className="flex flex-col gap-2.5 bg-[#f5f8fc] p-3" data-testid="parameter-sections">
            {CONFIGURATOR_SECTIONS.map((section, i) => {
              const done = section.fields.filter((k) => Boolean(sel[k])).length;
              const status = state.sections.find((x) => x.section === section.id);
              const showSectionError = Boolean(status?.hasError && (state.showAllErrors || section.fields.some((k) => state.isTouched(k))));
              const open = openSections.has(section.id) || showSectionError;
              return (
                <div
                  key={section.id}
                  data-testid={`parameter-section-${section.id}`}
                  className={`rounded-none border bg-white transition-colors ${
                    showSectionError ? 'border-[#f6b6a8]' : open ? 'border-[#99b9da]' : 'border-[#ccdcec]'
                  }`}
                  style={{ borderLeft: `3px solid ${showSectionError ? '#f05335' : open ? '#0050a2' : '#ccdcec'}` }}
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggleSection(section.id)}
                    className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-[#eef4fa] ${
                      open ? 'border-b border-[#e5eef7] bg-[#fafcfe]' : ''
                    }`}
                  >
                    <span className="text-[14px] font-semibold text-[#003d7c]">
                      {i + 1}. {section.title.replace(/^\d+\.\s*/, '')}
                    </span>
                    <span className="flex items-center gap-2 text-[12px] text-[#3373b5]">
                      {status?.complete ? (
                        <span className="eq-chip" style={{ background: '#e6f4ea', color: '#0f5a24' }} data-testid={`section-status-${section.id}`}>
                          ✓ Complete
                        </span>
                      ) : showSectionError ? (
                        <span className="eq-chip" style={{ background: '#fcddd7', color: '#b93a22' }} data-testid={`section-status-${section.id}`}>
                          ! Needs attention
                        </span>
                      ) : null}
                      <span className={done === section.fields.length ? 'font-semibold text-[#0050a2]' : ''}>
                        {done} / {section.fields.length}
                      </span>
                      <span aria-hidden>{open ? '−' : '+'}</span>
                    </span>
                  </button>
                  {open && (
                    <div className="grid grid-cols-1 gap-x-4 gap-y-3 px-4 pb-4 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                      {section.fields.map((key) => (
                        <ParamSelect key={key} fieldKey={key} state={state} counts={facets[key]} />
                      ))}
                      {section.id === 'ci' && (sel.coreColors?.length || 0) > 0 && (
                        <div className="col-span-full grid grid-cols-2 gap-2 border-t border-[#ccdcec] pt-2 sm:grid-cols-4 lg:grid-cols-8">
                          {(sel.coreColors || []).map((c, idx) => (
                            <label key={idx} className="eq-label">
                              Core {idx + 1} colour *
                              <select
                                className="eq-input"
                                value={c}
                                onChange={(e) => state.setCoreColour(idx, e.target.value)}
                                style={{ borderColor: c ? '#0050a2' : '#99b9da' }}
                              >
                                <option value="">Any</option>
                                {CORE_COLOURS.map((x) => (
                                  <option key={x} value={x}>
                                    {x}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </section>

          <ResultPanel
            state={state}
            result={result}
            matches={matches}
            released={released}
            onSelectMatch={selectMatch}
            onAddDesign={addDesign}
          />
        </div>

        <aside className="eq-card flex flex-col gap-4 p-4 xl:sticky xl:top-[84px]" aria-label="My selection" data-testid="my-selection">
          <h2 className="eq-h2">My selection</h2>
          <div className="border border-[#ccdcec] bg-[#0b1220]" data-testid="build-3d-preview">
            <CableModel3D selections={sel} height={190} compact />
          </div>
          <label className="eq-label">
            Inquiry for these cables
            <select className="eq-input" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="new">A new inquiry</option>
              {presetInquiry && !inquiries.some((i) => i.id === presetInquiry.id) && (
                <option value={presetInquiry.id}>{presetInquiry.inquiryNumber}</option>
              )}
              {inquiries.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.inquiryNumber}
                  {i.projectName ? ` · ${i.projectName}` : ''}
                </option>
              ))}
            </select>
          </label>

          <div>
            <h3 className="mb-1 text-[13px] font-semibold text-[#003d7c]">1 · Released cables ({released.length}) → added to the inquiry now</h3>
            {released.length === 0 ? (
              <p className="eq-muted">Pick “Select” on a released match in the Result box.</p>
            ) : (
              <ul className="space-y-2">
                {released.map((c) => (
                  <li key={c.materialNumber} className="border-b border-[#ccdcec] pb-2 text-[13px]">
                    <div className="flex items-start justify-between gap-2">
                      <span>
                        <b className="tabular-nums">{c.materialNumber}</b> · {c.description}
                      </span>
                      <button type="button" className="text-[12px] text-[#f05335] underline" onClick={() => setReleased((p) => p.filter((x) => x !== c))}>
                        Remove
                      </button>
                    </div>
                    <LineQtyEditor
                      value={c}
                      label={c.materialNumber}
                      onChange={(key, v) => {
                        setReleased((p) => p.map((x) => (x === c ? patchQty(x, key, v) : x)));
                        setQtyDefault((d) => ({ ...d, [key]: v }));
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="eq-btn mt-2 w-full"
              disabled={busy || released.length === 0}
              onClick={() => void addReleased()}
              data-testid="add-released"
            >
              {released.length === 0
                ? 'Add released cables'
                : target === 'new'
                  ? `Add ${released.length} to a new inquiry`
                  : `Add ${released.length} to ${targetLabel || 'inquiry'}`}
            </button>
            {released.length === 0 && designs.length > 0 && (
              <p className="mt-1.5 border-l-4 border-[#f05335] bg-[#fff4f1] px-2.5 py-1.5 text-[12px] text-[#7a2a17]" data-testid="add-why">
                Your cable is a <b>new design</b>, so it has no material number yet and cannot be priced directly. Send it to the Technical
                Office below — it joins your inquiry as a line right away and is priced once released.
              </p>
            )}
          </div>

          <div className="border-t border-[#ccdcec] pt-3">
            <h3 className="mb-1 text-[13px] font-semibold text-[#003d7c]">2 · New designs ({designs.length}) → one Technical Office request</h3>
            {designs.length === 0 ? (
              <p className="eq-muted">A valid combination without a released match goes here.</p>
            ) : (
              <ul className="space-y-2">
                {designs.map((d, i) => (
                  <li key={d.id} className="border-b border-[#ccdcec] pb-2 text-[13px]">
                    <div className="flex items-start justify-between gap-2">
                      <span>
                        <b>L{i + 1}</b> · {d.construction}
                      </span>
                      <button type="button" className="text-[12px] text-[#f05335] underline" onClick={() => setDesigns((p) => p.filter((x) => x !== d))}>
                        Remove
                      </button>
                    </div>
                    <LineQtyEditor
                      value={d}
                      label={`L${i + 1}`}
                      onChange={(key, v) => {
                        setDesigns((p) => p.map((x) => (x.id === d.id ? patchQty(x, key, v) : x)));
                        setQtyDefault((q) => ({ ...q, [key]: v }));
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="eq-btn3 mt-2 w-full"
              disabled={designs.length === 0}
              onClick={() => {
                const issues = qtyIssues(designs.map((d, i) => ({ ...d, key: d.id, label: `L${i + 1}` })));
                if (issues.length) {
                  setConflictChoice(issues.some((x) => x.plan.scheduledM != null) ? 'total' : 'clear');
                  setConflicts({ items: issues, then: 'designs' });
                  return;
                }
                setSendOpen(true);
              }}
              data-testid="send-designs"
            >
              Send {designs.length} design{designs.length === 1 ? '' : 's'} in one request
            </button>
            <p className="eq-muted mt-2">
              One ticket holds all lines. The Technical Office reviews, designs and releases each line; released cables come back to your inquiry.
            </p>
          </div>
        </aside>
      </div>

      {conflicts && (
        <NoticeDialog
          open
          tone="warning"
          testId="qty-conflict"
          title={
            conflicts.items.length === 1
              ? `Check the quantity of ${conflicts.items[0].label}`
              : `Check the quantity of ${conflicts.items.length} cables`
          }
          message="The drums you entered do not add up to the total length. Choose how to fix it:"
          choices={[
            ...(conflicts.items.some((c) => c.plan.scheduledM != null)
              ? [
                  {
                    id: 'total',
                    label: 'Change the total length to drums × cutting',
                    hint: 'Your drum plan is kept; the order total follows it.',
                  },
                ]
              : []),
            {
              id: 'clear',
              label: 'Keep the total, let Energya plan the drums',
              hint: 'Drums and cutting length are cleared; the Technical Office distributes the total length.',
            },
          ]}
          selectedChoice={conflictChoice}
          onChoiceChange={(id) => setConflictChoice(id as 'total' | 'clear')}
          actions={[
            { id: 'back', label: 'Let me edit', variant: 'secondary' },
            { id: 'ok', label: 'OK, fix it', variant: 'primary' },
          ]}
          onAction={(id) => (id === 'ok' ? resolveConflicts() : setConflicts(null))}
          onClose={() => setConflicts(null)}
        >
          <ul className="space-y-1">
            {conflicts.items.map((c) => (
              <li key={c.key} className="border-l-4 border-amber-400 bg-amber-50 px-2.5 py-1.5">
                <b>{c.label}</b> — {c.plan.message}
              </li>
            ))}
          </ul>
        </NoticeDialog>
      )}

      {sendOpen && (
        <SendToTechnicalOfficeSheet
          designs={designs}
          setDesigns={setDesigns}
          targetLabel={targetLabel}
          onClose={() => setSendOpen(false)}
          onSend={async (form) => {
            const inquiry = await targetInquiry();
            const sent: string[] = [];
            const failed: DesignPick[] = [];
            for (const d of designs) {
              try {
                const qty = lengthPlanToLine(evaluateLengthPlan(d));
                const req = await sendToTechnicalOffice(
                  inquiry.id,
                  {
                    selections: d.selections,
                    requesterName: form.name,
                    requesterEmail: form.email,
                    company: form.company,
                    notes: [form.notes, form.requiredBy ? `Required by ${form.requiredBy}.` : '', designs.length > 1 ? `One request with ${designs.length} cables.` : '']
                      .filter(Boolean)
                      .join(' '),
                    totalLengthMeters: qty.requestedLengthMeters,
                    drums: qty.cuttingLengthMeters ? qty.requestedQuantity : undefined,
                    cuttingLengthMeters: qty.cuttingLengthMeters,
                    requestAnyway: d.requestAnyway,
                  },
                  token
                );
                sent.push(req.requestNumber);
              } catch (e) {
                failed.push(d);
                setError(`${d.construction}: ${(e as Error).message}`);
              }
            }
            if (form.file && sent.length) await uploadInquiryAttachment(token, inquiry.id, form.file).catch(() => undefined);
            setDesigns(failed);
            return { inquiryId: inquiry.id, inquiryNumber: inquiry.inquiryNumber, sent };
          }}
          defaults={{
            name: currentUser?.fullName || currentUser?.userName || '',
            email: currentUser?.email || '',
            company: currentUser?.companyName || '',
          }}
        />
      )}
    </div>
  );
}

function ParamSelect({
  fieldKey,
  state,
  counts,
}: {
  fieldKey: ConfiguratorFieldKey;
  state: ReturnType<typeof useCableConfigurator>;
  counts?: Record<string, number>;
}) {
  const field = CONFIGURATOR_FIELD_BY_KEY[fieldKey];
  const sel = state.selections;
  const value = sel[fieldKey] ?? '';
  const notApplicable = fieldApplicability(fieldKey, sel) === 'not_applicable';
  const voltageLocked = fieldKey === 'voltage' && !sel.voltageClass;
  const options = visibleOptionsFor(fieldKey, sel);
  const matching = counts ? options.filter((o) => (counts[o] ?? 0) > 0) : options;
  const others = counts ? options.filter((o) => !((counts[o] ?? 0) > 0)) : [];
  const error = state.visibleError(fieldKey);
  return (
    <label className="eq-label min-w-0" title={field.label}>
      <span className="truncate">
        {field.label}
        {field.required ? ' *' : ''}
      </span>
      <select
        className="eq-input"
        value={value}
        disabled={notApplicable || voltageLocked}
        aria-invalid={Boolean(error)}
        data-field={fieldKey}
        onChange={(e) => state.update(fieldKey, e.target.value)}
        style={{ borderColor: error ? '#f05335' : value ? '#0050a2' : '#99b9da', borderWidth: value ? 2 : 1 }}
      >
        <option value="">{voltageLocked ? 'Choose the class first' : notApplicable ? 'Not applicable' : 'Any'}</option>
        {counts ? (
          <>
            {matching.length > 0 && (
              <optgroup label="Released cables match">
                {matching.map((o) => (
                  <option key={o} value={o}>
                    {o} ({counts[o]})
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="New design (no released cable)">
                {others.map((o) => (
                  <option key={o} value={o}>
                    {o} (new)
                  </option>
                ))}
              </optgroup>
            )}
          </>
        ) : (
          options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))
        )}
      </select>
      {error && <span className="text-[11px] text-[#b93a22]">{error}</span>}
      {!error && state.warnings?.[fieldKey] && <span className="text-[11px] text-[#8a5a00]">{String(state.warnings[fieldKey])}</span>}
    </label>
  );
}

interface SendForm {
  name: string;
  email: string;
  company: string;
  requiredBy: string;
  notes: string;
  file: File | null;
}

function SendToTechnicalOfficeSheet({
  designs,
  setDesigns,
  targetLabel,
  defaults,
  onClose,
  onSend,
}: {
  designs: DesignPick[];
  setDesigns: React.Dispatch<React.SetStateAction<DesignPick[]>>;
  targetLabel: string | null;
  defaults: { name: string; email: string; company: string };
  onClose: () => void;
  onSend: (form: SendForm) => Promise<{ inquiryId: string; inquiryNumber: string; sent: string[] }>;
}) {
  const [form, setForm] = useState<SendForm>({ ...defaults, requiredBy: '', notes: '', file: null });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ inquiryId: string; inquiryNumber: string; sent: string[] } | null>(null);
  const valid = useMemo(() => Boolean(form.name.trim() && form.email.trim() && form.company.trim() && designs.length > 0), [form, designs.length]);
  const plans = designs.map((d) => evaluateLengthPlan(d));
  const qtyBlocked = plans.some((p) => p.status !== 'TOTAL_ONLY' && p.status !== 'PLANNED');

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="send-to-to-title">
      <section className="eq-card mt-8 w-full max-w-4xl" data-testid="send-to-technical-office">
        <header className="flex items-start justify-between gap-3 border-b border-[#ccdcec] px-5 py-4">
          <div>
            <h1 id="send-to-to-title" className="eq-h1 text-[24px]">
              Send to Technical Office
            </h1>
            <p className="mt-1 text-[14px]">
              Send all the cables that have no released match together. Each cable becomes its own request (TCR) under your inquiry, so each one is tracked and priced on its own.
            </p>
          </div>
          <button type="button" aria-label="Close" className="text-[22px] leading-none text-[#0050a2]" onClick={onClose} disabled={busy}>
            ×
          </button>
        </header>

        {!done ? (
          <div className="space-y-4 px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <strong className="text-[14px]">Requested cables ({designs.length})</strong>
              <span className="text-[13px] text-[#3373b5]">
                For inquiry <strong className="text-black">{targetLabel || 'a new inquiry'}</strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="eq-table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Requested cable (from parameters)</th>
                    <th>Total length (m)</th>
                    <th>Drums</th>
                    <th>Cutting (m)</th>
                    <th>Drum plan</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {designs.map((d, i) => (
                    <tr key={d.id}>
                      <td>
                        <strong>L{i + 1}</strong>
                      </td>
                      <td>{d.construction}</td>
                      {(['totalM', 'drums', 'cutM'] as const).map((k) => (
                        <td key={k}>
                          <input
                            className="eq-input w-24 tabular-nums"
                            inputMode={k === 'drums' ? 'numeric' : 'decimal'}
                            value={d[k]}
                            placeholder={k === 'totalM' ? '' : 'optional'}
                            aria-label={`${k === 'totalM' ? 'Total length' : k === 'drums' ? 'Drums' : 'Cutting length'} L${i + 1}`}
                            onChange={(e) => setDesigns((prev) => prev.map((x) => (x.id === d.id ? autoFillTotal({ ...x, [k]: e.target.value }, k) : x)))}
                          />
                        </td>
                      ))}
                      <td className="min-w-[12rem]">
                        <QtyPlanText value={d} />
                      </td>
                      <td>
                        <button type="button" className="text-[12px] text-[#f05335] underline" onClick={() => setDesigns((p) => p.filter((x) => x.id !== d.id))}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" className="text-[13px] text-[#0050a2] underline" onClick={onClose}>
              + Add another cable via parameters
            </button>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="eq-label">
                Requester name *
                <input className="eq-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="eq-label">
                Requester email *
                <input className="eq-input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
              <label className="eq-label">
                Client / company name *
                <input className="eq-input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              </label>
              <label className="eq-label">
                Required by
                <input className="eq-input" type="date" value={form.requiredBy} onChange={(e) => setForm({ ...form, requiredBy: e.target.value })} />
              </label>
            </div>
            <label className="eq-label">
              Project &amp; engineering notes
              <textarea
                className="eq-input"
                rows={4}
                placeholder="Installation (duct, direct buried, tray), required tests and standards, drum lengths…"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </label>
            <label className="eq-label">
              Attach specification (optional)
              <input type="file" className="eq-input" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] || null })} />
            </label>
            <p className="border-l-4 border-[#0050a2] bg-[#eef4fa] px-3 py-2 text-[13px]">
              Each line becomes one request: Technical Office → Costing → Sales / Quotation → Sales order. A line is priced as soon as its cable is released, without waiting for the others.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
                Back to parameters
              </button>
              <button
                type="button"
                className="eq-btn3"
                disabled={!valid || busy || qtyBlocked}
                title={qtyBlocked ? 'Fix the drum plan of the highlighted lines first.' : undefined}
                onClick={async () => {
                  setBusy(true);
                  try {
                    setDone(await onSend(form));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? 'Sending…' : `Send request with ${designs.length} cable${designs.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 px-5 py-6" data-testid="send-to-technical-office-done">
            <p className="text-[18px] font-semibold text-[#0050a2]">
              {done.sent.length} request{done.sent.length === 1 ? '' : 's'} sent under {done.inquiryNumber}
            </p>
            <p className="text-[14px]">
              {done.sent.join(', ') || 'No request could be sent.'} Follow them under <strong>Custom cable requests</strong>; you are notified when an engineer is assigned, if we need more
              information, and when the cable is ready.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link to="/customer/cable-requests" className="eq-btn">
                Track my request
              </Link>
              <Link to={customerInquiryDetailPath(done.inquiryId)} className="eq-btn2">
                Back to my inquiry
              </Link>
              <button type="button" className="eq-btn2" onClick={onClose}>
                Build more cables
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/** Total length + optional drums × cutting for one line, with a live check (rc8). */
function LineQtyEditor({
  value,
  label,
  onChange,
}: {
  value: LineQty;
  label: string;
  onChange: (key: keyof LineQty, v: string) => void;
}) {
  return (
    <div className="mt-1.5">
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1fr)] gap-1.5">
        {(
          [
            ['totalM', 'Total (m)'],
            ['drums', 'Drums'],
            ['cutM', 'Cutting (m)'],
          ] as const
        ).map(([k, l]) => (
          <label key={k} className="flex min-w-0 flex-col text-[11px] text-[#3373b5]">
            {l}
            <input
              style={{ minWidth: 0, width: '100%' }}
              className="eq-input h-8 px-1.5 text-[13px] tabular-nums"
              inputMode={k === 'drums' ? 'numeric' : 'decimal'}
              value={value[k]}
              placeholder={k === 'totalM' ? '' : 'optional'}
              aria-label={`${l} ${label}`}
              onChange={(e) => onChange(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <QtyPlanText value={value} />
    </div>
  );
}

function QtyPlanText({ value }: { value: LineQty }) {
  const plan = evaluateLengthPlan(value);
  const tone =
    plan.status === 'PLANNED'
      ? 'text-[#0f5a24]'
      : plan.status === 'TOTAL_ONLY'
        ? 'text-[#3373b5]'
        : 'text-[#b93a22] font-semibold';
  return (
    <p className={`mt-1 text-[11.5px] leading-snug ${tone}`} data-testid="qty-plan">
      {plan.status === 'PLANNED' ? '✓ ' : plan.status === 'TOTAL_ONLY' ? '' : '⚠ '}
      {plan.message}
    </p>
  );
}

/**
 * Result of the configuration (port of the legacy builder result block, rc8): not valid yet → every issue and
 * "Validate all fields"; checking; released matches (weight, Ø) with "Request a new design anyway"; valid new design
 * with construction, warnings and the summary.
 */
function ResultPanel({
  state,
  result,
  matches,
  released,
  onSelectMatch,
  onAddDesign,
}: {
  state: ReturnType<typeof useCableConfigurator>;
  result: ReturnType<typeof buildResultStatus>;
  matches: Array<{ materialNumber: string; description: string; weightKgKm?: number | null; outerDiameterMm?: number | null }>;
  released: ReleasedPick[];
  onSelectMatch: (materialNumber: string, description: string) => void;
  onAddDesign: (requestAnyway: boolean) => void;
}) {
  const sel = state.selections;
  const issues = Object.entries(state.errors);
  const warnings = Object.entries(state.warnings || {});
  const notValid = state.verdict === 'INCOMPLETE' || state.verdict === 'INVALID';
  const fmt = (v: number | null | undefined, d = 0) =>
    v == null || !Number.isFinite(Number(v)) || Number(v) <= 0 ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d });
  const validateAll = () => {
    state.validateAll();
    window.setTimeout(() => {
      const el = document.querySelector('[data-testid="build-via-parameters-page"] [aria-invalid="true"]') as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    }, 80);
  };
  const focusField = (key: string) => {
    state.validateAll();
    window.setTimeout(() => {
      const el = document.querySelector(`[data-field="${key.startsWith('coreColors') ? 'cores' : key}"]`) as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    }, 80);
  };

  return (
    <section className="eq-card p-4" aria-label="Result" data-testid="build-result" style={{ borderLeft: `4px solid ${notValid && state.showAllErrors ? '#f05335' : result.color}` }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="eq-h2">Result</h2>
          <span className="eq-chip" style={{ background: result.bg, color: result.fg }}>
            {result.label}
          </span>
        </div>
        {notValid && (
          <button type="button" className="eq-btn2" onClick={validateAll} data-testid="validate-all">
            Validate all fields
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[14px]">{result.text}</p>

      {notValid && issues.length > 0 && (
        <div className="mt-3 border border-[#f6b6a8] bg-[#fff4f1] p-3" data-testid="build-issues">
          <p className="text-[13px] font-semibold text-[#9e2e19]">
            Configuration not valid yet — {state.verdict === 'INCOMPLETE' ? 'required parameters are missing' : 'engineering rules are violated'} ({issues.length} issue
            {issues.length === 1 ? '' : 's'})
          </p>
          <ul className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-0.5 text-[12.5px] text-[#9e2e19] lg:grid-cols-2">
            {issues.slice(0, 14).map(([key, message]) => (
              <li key={key}>
                <button type="button" className="text-left hover:underline" onClick={() => focusField(key)}>
                  • {message}
                </button>
              </li>
            ))}
          </ul>
          {issues.length > 14 && <p className="mt-1 text-[11px] text-slate-500">and {issues.length - 14} more</p>}
        </div>
      )}

      {state.evaluateError && !notValid && (
        <p className="mt-2 text-[13px] text-[#b93a22]">Catalog check failed: {state.evaluateError}</p>
      )}

      {matches.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="eq-table">
            <thead>
              <tr>
                <th>Material no.</th>
                <th>Description</th>
                <th className="text-right">Weight kg/km</th>
                <th className="text-right">Ø mm</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => {
                const picked = released.some((r) => r.materialNumber === m.materialNumber);
                return (
                  <tr key={m.materialNumber}>
                    <td className="font-mono">{m.materialNumber}</td>
                    <td>{m.description}</td>
                    <td className="text-right tabular-nums">{fmt(m.weightKgKm)}</td>
                    <td className="text-right tabular-nums">{fmt(m.outerDiameterMm, 1)}</td>
                    <td className="text-right">
                      <button type="button" className={picked ? 'eq-btn2' : 'eq-btn'} disabled={picked} onClick={() => onSelectMatch(m.materialNumber, m.description)}>
                        {picked ? 'Selected' : 'Select'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {(state.evaluation?.matchTotal ?? 0) > matches.length && (
            <p className="eq-muted mt-1">
              Showing {matches.length} of {state.evaluation?.matchTotal}. Set more parameters to narrow the list.
            </p>
          )}
        </div>
      )}

      {(result.status === 'NEW' || result.status === 'EXISTING') && (
        <div className="mt-3 space-y-3 border-t border-[#ccdcec] pt-3">
          <div>
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#3373b5]">Generated engineering construction</p>
            <p className="border border-[#ccdcec] bg-[#f5f8fc] p-2.5 font-mono text-[13px]">{state.construction || '—'}</p>
          </div>
          {warnings.length > 0 && (
            <ul className="border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-[12.5px] text-[#7a4b00]" data-testid="build-warnings">
              {warnings.map(([k, w]) => (
                <li key={k}>
                  <b>{configuratorFieldLabel(k)}:</b> {String(w)}
                </li>
              ))}
            </ul>
          )}
          <dl className="grid grid-cols-2 gap-2 text-[12px] lg:grid-cols-4">
            {[
              ['Family & voltage', [sel.family, sel.voltage].filter(Boolean).join(' · ')],
              ['Conductor', [sel.conductorMaterial, sel.conductorSize && `${sel.conductorSize} mm²`, sel.cores && `${sel.cores} cores`].filter(Boolean).join(' · ')],
              ['Screen & armour', `${sel.screenType || 'None'} / ${sel.armour || 'None'}`],
              ['Sheath & CPR', `${sel.sheathing || '—'}${sel.sheathingColor ? ` (${sel.sheathingColor})` : ''} · ${sel.cprClass || 'N/A'}`],
            ].map(([label, value]) => (
              <div key={label} className="border border-[#ccdcec] bg-[#f5f8fc] p-2.5">
                <dt className="text-[11px] text-[#3373b5]">{label}</dt>
                <dd className="font-semibold text-black">{value || '—'}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {result.status === 'EXISTING' && <span className="text-[12px] text-[#3373b5]">None of the released cables is what you need?</span>}
            <button
              type="button"
              className={result.status === 'NEW' ? 'eq-btn3' : 'eq-btn2'}
              onClick={() => onAddDesign(result.status === 'EXISTING')}
              data-testid="add-design"
            >
              {result.status === 'NEW' ? 'Add to new-design request' : 'Request custom cable anyway'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default BuildViaParametersPage;
