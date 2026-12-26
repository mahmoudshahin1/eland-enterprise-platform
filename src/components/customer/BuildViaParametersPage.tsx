import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { CustomerPageHero } from './CustomerPageHero';
import { useCableConfigurator } from '../cable-configurator/v2/hooks/useCableConfigurator';
import { sendToTechnicalOffice } from '../../api/cableConfiguratorApi';
import { autoFillTotal, evaluateLengthPlan, lengthPlanToLine, type LengthPlan } from '../../domain/orderLengthPlan';
import { NoticeDialog } from '../ui/NoticeDialog';
import { Button, Card } from '../ui';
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
import { LineQtyEditor, type DesignPick, type LineQty, type ReleasedPick } from './BuildLineQuantity';
import { BuildParameterSections } from './BuildParameterFields';
import { BuildResultPanel } from './BuildResultPanel';
import { SendToTechnicalOfficeSheet } from './BuildSendSheet';
import { buildResultStatus } from './buildViaParametersModel';

/**
 * Customer "Build via parameters" (canvas VipParams + VipSendTcr, rc7) — replaces the embedded legacy configurator.
 * Pick the approved parameters; each list shows how many released cables still match. A released match is selected
 * onto an inquiry; a valid new design is added to ONE Technical Office request that holds all new lines (one TCR each).
 * `?inquiry=<id>` (opened from an inquiry's "Add cable line") puts everything on that inquiry and returns to it.
 */

/** A line whose drums × cutting does not equal its total, waiting for the customer's choice. */
interface QtyConflict {
  key: string;
  label: string;
  plan: LengthPlan;
}

const EDITABLE = new Set(['DRAFT', 'UNDER_REVIEW']);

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

  const targetLabel =
    presetInquiry && target === presetInquiry.id ? presetInquiry.inquiryNumber : inquiries.find((i) => i.id === target)?.inquiryNumber || null;

  return (
    <div className="flex flex-col gap-[18px]" data-testid="build-via-parameters-page">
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
            <Button onClick={preview}>Open in Cable Studio (3D)</Button>
            <Button variant="secondary" onClick={state.reset}>
              Reset parameters
            </Button>
          </>
        }
      />
      {error ? (
        <div role="alert" className="rounded-field border border-error-500 bg-error-50 px-3 py-2 text-[14px] text-error-600">
          {error}
        </div>
      ) : null}

      <div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-[18px]">
          <BuildParameterSections state={state} />

          <BuildResultPanel
            state={state}
            result={result}
            matches={matches}
            released={released}
            onSelectMatch={selectMatch}
            onAddDesign={addDesign}
          />
        </div>

        <aside className="min-w-0 space-y-[18px] xl:sticky xl:top-24 xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto" aria-label="My selection" data-testid="my-selection">
          <Card title="My selection">
            <div className="mb-4" data-testid="build-3d-preview">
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
          </Card>

          <Card title={`1 · Released cables (${released.length})`} subtitle="Added to the inquiry now">
            {released.length === 0 ? (
              <p className="eq-muted">Pick “Select” on a released match in the Result box.</p>
            ) : (
              <ul className="space-y-2">
                {released.map((c) => (
                  <li key={c.materialNumber} className="border-b border-line pb-2 text-[13px]">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-words">
                        <b className="tabular-nums">{c.materialNumber}</b> · {c.description}
                      </span>
                      <button type="button" className="shrink-0 text-[13px] font-semibold text-error-600 hover:underline" onClick={() => setReleased((p) => p.filter((x) => x !== c))}>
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
            <Button
              block
              className="mt-3"
              title={released.length === 0 ? 'Pick a released cable first' : undefined}
              disabled={busy || released.length === 0}
              onClick={() => void addReleased()}
              data-testid="add-released"
            >
              {released.length === 0
                ? 'Add released cables'
                : target === 'new'
                  ? `Add ${released.length} to a new inquiry`
                  : `Add ${released.length} to ${targetLabel || 'inquiry'}`}
            </Button>
            {released.length === 0 && designs.length > 0 && (
              <p className="mt-2 rounded-field bg-warning-50 px-3 py-2 text-[13px] text-warning-700" data-testid="add-why">
                Your cable is a <b>new design</b>, so it has no material number yet and cannot be priced directly. Send it to the Technical
                Office below — it joins your inquiry as a line right away and is priced once released.
              </p>
            )}
          </Card>

          <Card title={`2 · New designs (${designs.length})`} subtitle="One Technical Office request">
            {designs.length === 0 ? (
              <p className="eq-muted">A valid combination without a released match goes here.</p>
            ) : (
              <ul className="space-y-2">
                {designs.map((d, i) => (
                  <li key={d.id} className="border-b border-line pb-2 text-[13px]">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-words">
                        <b>L{i + 1}</b> · {d.construction}
                      </span>
                      <button type="button" className="shrink-0 text-[13px] font-semibold text-error-600 hover:underline" onClick={() => setDesigns((p) => p.filter((x) => x !== d))}>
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
            <Button
              block
              className="mt-3"
              variant={released.length === 0 ? 'primary' : 'secondary'}
              title={designs.length === 0 ? 'Add a new design first' : undefined}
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
            </Button>
            <p className="eq-muted mt-2">
              One ticket holds all lines. The Technical Office reviews, designs and releases each line; released cables come back to your inquiry.
            </p>
          </Card>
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
              <li key={c.key} className="rounded-field bg-warning-50 px-3 py-2">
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

export default BuildViaParametersPage;
