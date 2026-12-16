import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { createCommercialInquiry, uploadInquiryAttachment, type CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import {
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  type FlowActionInput,
  type MarketRegion,
  type QuotationPriority,
} from '../../services/quotationFlowApiService';
import { flowActorRoles } from '../../domain/quotationFlow';
import {
  commitIntake,
  fileToBase64,
  previewIntake,
  searchIntakeCustomers,
  type IntakeCustomerOption,
  type IntakePreviewDto,
  type IntakeProposalDto,
} from '../../services/rfqIntakeApiService';
import type { IntakeOutcome } from '../../domain/rfqIntakeAgent';

/**
 * Energya Quotation — New Quotation: Sales makes a quotation for a customer (Standard path) with the RFQ
 * intake agent, then saves it as a draft or sends it to the Technical Office or to Costing.
 * Internal users only. The VIP self-service flow in the customer portal is not changed by this screen.
 */

const BLUE = '#0050a2';
const ENERGY = '#f05335';

const OUTCOME_STYLE: Record<IntakeOutcome, { label: string; className: string }> = {
  EXISTS: { label: 'EXISTS', className: 'bg-[#0050a2] text-white' },
  CLOSE: { label: 'CLOSE', className: 'bg-[#ccdcec] text-black' },
  NEW_DESIGN: { label: 'NEW DESIGN', className: 'bg-[#f05335] text-white font-bold' },
  NEEDS_INFO: { label: 'NEEDS INFO', className: 'bg-[#fcddd7] text-black' },
};

interface LineChoice {
  use: boolean;
  quantity: string;
  uom: 'KM' | 'M';
  materialNumber: string | null;
  requestDesign: boolean;
}

/** What the New Quotation buttons do after the quotation is created. */
export type IntakeSubmitMode = 'draft' | 'technical_office' | 'costing';

interface Props {
  onCancel: () => void;
  /**
   * Called once the quotation and its lines exist. `mode` is the button Sales pressed and `sent` whether
   * the send went through. `notice` is set when something did not save or the send failed, so the page
   * can tell Sales.
   */
  onCreated: (inquiry: CommercialInquiryDto, result: { mode: IntakeSubmitMode; sent: boolean; notice?: string }) => void;
}

/** Why a send button cannot run yet, or null. The server checks the same rules again. */
export function intakeSendBlocker(mode: IntakeSubmitMode, input: { marketRegion: MarketRegion | ''; question: string }): string | null {
  if (mode === 'technical_office' && !input.marketRegion) return 'Choose the region before sending to the Technical Office.';
  if (mode === 'costing' && !input.question.trim()) return 'Write the question for Costing.';
  return null;
}

/**
 * After the quotation exists: send it on. If the send fails the quotation stays with Sales as a draft,
 * and the sentence returned says why, so Sales can send it from the Technical Office path tab.
 */
export async function sendCreatedQuotation(
  deps: { runAction: (inquiryId: string, input: FlowActionInput) => Promise<unknown> },
  inquiryId: string,
  mode: IntakeSubmitMode,
  input: { marketRegion: MarketRegion | ''; priority: QuotationPriority; question: string }
): Promise<{ sent: boolean; notice?: string }> {
  if (mode === 'draft') return { sent: false };
  const action: FlowActionInput =
    mode === 'technical_office'
      ? { action: 'send_to_technical_office', ...(input.marketRegion ? { marketRegion: input.marketRegion } : {}), priority: input.priority }
      : { action: 'send_to_costing', comment: input.question.trim() };
  try {
    await deps.runAction(inquiryId, action);
    return { sent: true };
  } catch (e) {
    const where = mode === 'technical_office' ? 'the Technical Office' : 'Costing';
    return { sent: false, notice: `Saved as a draft, not sent to ${where}: ${flowErrorMessage(e, 'unknown error')}` };
  }
}

/**
 * After the inquiry exists: save the region/priority for the Technical Office path and keep every attached
 * file on the quotation so the Technical Office can read it. Returns a plain sentence for what did not save.
 */
export async function saveIntakeExtras(
  deps: {
    setRouting: (inquiryId: string, input: { marketRegion?: MarketRegion; priority?: QuotationPriority }) => Promise<unknown>;
    upload: (inquiryId: string, file: File) => Promise<unknown>;
  },
  inquiryId: string,
  input: { marketRegion: MarketRegion | ''; priority: QuotationPriority; files: File[] }
): Promise<string | undefined> {
  const problems: string[] = [];
  if (input.marketRegion || input.priority === 'URGENT') {
    try {
      await deps.setRouting(inquiryId, {
        ...(input.marketRegion ? { marketRegion: input.marketRegion } : {}),
        priority: input.priority,
      });
    } catch (e) {
      problems.push(`The region and priority were not saved (${flowErrorMessage(e, 'unknown error')}). Set them in the Technical Office path tab before sending.`);
    }
  }
  const failed: string[] = [];
  for (const file of input.files) {
    try {
      await deps.upload(inquiryId, file);
    } catch (e) {
      failed.push(`${file.name} (${flowErrorMessage(e, 'upload failed')})`);
    }
  }
  if (failed.length) {
    problems.push(`${failed.length === 1 ? 'This file was' : 'These files were'} not saved on the quotation: ${failed.join('; ')}. Attach ${failed.length === 1 ? 'it' : 'them'} again in Inquiries & Quotes.`);
  }
  return problems.length ? `The quotation was created, but: ${problems.join(' ')}` : undefined;
}

export const RfqIntakeWorkspace: React.FC<Props> = ({ onCancel, onCreated }) => {
  const { jwtToken, currentUser } = useAuth();
  const canSend = currentUser ? flowActorRoles(currentUser).sales : false;
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<IntakeCustomerOption[]>([]);
  const [customer, setCustomer] = useState<IntakeCustomerOption | null>(null);
  const [contact, setContact] = useState('');
  const [enquiryRef, setEnquiryRef] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [project, setProject] = useState('');
  const [notes, setNotes] = useState('');
  const [marketRegion, setMarketRegion] = useState<MarketRegion | ''>('');
  const [priority, setPriority] = useState<QuotationPriority>('NORMAL');
  const [files, setFiles] = useState<File[]>([]);
  const [pasted, setPasted] = useState('');
  const [preview, setPreview] = useState<IntakePreviewDto | null>(null);
  const [choices, setChoices] = useState<Record<number, LineChoice>>({});
  const [busy, setBusy] = useState<'none' | 'reading' | IntakeSubmitMode>('none');
  const [askCosting, setAskCosting] = useState(false);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (customer) return;
    const t = setTimeout(() => {
      searchIntakeCustomers(jwtToken, q)
        .then(setOptions)
        .catch(() => setOptions([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, customer, jwtToken]);

  const pickCustomer = (c: IntakeCustomerOption) => {
    setCustomer(c);
    setContact(c.contacts.find((p) => p.isPrimary)?.name || c.contacts[0]?.name || '');
  };

  const readWithAgent = async () => {
    setError(null);
    setBusy('reading');
    try {
      const payload = await Promise.all(files.map(async (f) => ({ name: f.name, contentBase64: await fileToBase64(f) })));
      const result = await previewIntake(jwtToken, { files: payload, text: pasted });
      setPreview(result);
      const next: Record<number, LineChoice> = {};
      for (const p of result.proposals) {
        next[p.lineNo] = {
          use: p.outcome !== 'NEEDS_INFO',
          quantity: p.quantity != null ? String(p.quantity) : '',
          uom: p.uom === 'M' ? 'M' : 'KM',
          materialNumber: p.outcome === 'EXISTS' || p.outcome === 'CLOSE' ? p.best?.materialNumber ?? null : null,
          requestDesign: p.outcome === 'NEW_DESIGN',
        };
      }
      setChoices(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The agent could not read the files.');
    } finally {
      setBusy('none');
    }
  };

  const setChoice = (lineNo: number, patch: Partial<LineChoice>) =>
    setChoices((c) => ({ ...c, [lineNo]: { ...c[lineNo], ...patch } }));

  const chosen = useMemo(
    () => (preview?.proposals || []).filter((p) => choices[p.lineNo]?.use),
    [preview, choices]
  );
  const chosenMissingQty = chosen.filter((p) => !(Number(choices[p.lineNo]?.quantity) > 0));

  const checks = [
    { ok: !!customer, text: 'Customer chosen from Customer Master' },
    { ok: !!neededBy, text: 'Needed-by date set' },
    { ok: chosen.length > 0, text: `At least one line chosen (${chosen.length})` },
    { ok: chosen.length > 0 && chosenMissingQty.length === 0, text: 'Every chosen line has a confirmed quantity' },
  ];
  const ready = checks.every((c) => c.ok);
  const stillNeeded = ready ? undefined : `Still needed: ${checks.filter((c) => !c.ok).map((c) => c.text).join('; ')}`;
  // Item 15: an inquiry created here by sales always runs the Standard path, whatever the customer.
  const isVip = customer?.defaultInquiryProcessCode === 'VIP_FAST_TRACK';

  const submit = async (mode: IntakeSubmitMode) => {
    if (!customer || !ready || !jwtToken) return;
    const blocked = intakeSendBlocker(mode, { marketRegion, question });
    if (blocked) {
      setError(blocked);
      return;
    }
    setError(null);
    setBusy(mode);
    try {
      const inquiry = await createCommercialInquiry(jwtToken, {
        customerMasterId: customer.id,
        contactPerson: contact || undefined,
        customerReference: enquiryRef || undefined,
        requestedDeliveryDate: neededBy || undefined,
        projectName: project || undefined,
        notes: notes || undefined,
      });
      await commitIntake(
        jwtToken,
        inquiry.id,
        chosen.map((p) => {
          const c = choices[p.lineNo];
          return {
            lineNo: p.lineNo,
            text: p.text,
            quantity: Number(c.quantity),
            uom: c.uom,
            outcome: p.outcome,
            materialNumber: c.materialNumber,
            requestDesign: p.outcome === 'NEW_DESIGN' && c.requestDesign,
            parsed: p.parsed,
            source: p.source,
          };
        })
      );
      const token = jwtToken;
      const extrasNotice = await saveIntakeExtras(
        {
          setRouting: (inquiryId, input) => quotationFlowApi.setRouting(token, inquiryId, input),
          upload: (inquiryId, file) => uploadInquiryAttachment(token, inquiryId, file),
        },
        inquiry.id,
        { marketRegion, priority, files }
      );
      const sent = await sendCreatedQuotation(
        { runAction: (inquiryId, input) => quotationFlowApi.runAction(token, inquiryId, input) },
        inquiry.id,
        mode,
        { marketRegion, priority, question }
      );
      const notice = [extrasNotice, sent.notice].filter(Boolean).join(' ') || undefined;
      onCreated(inquiry, { mode, sent: sent.sent, notice });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The quotation could not be created.');
    } finally {
      setBusy('none');
    }
  };

  const questions = preview?.questions || [];
  const copyQuestions = async () => {
    try {
      await navigator.clipboard.writeText(questions.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const fieldCls = 'border border-[#99b9da] rounded-none px-3 py-2 text-sm bg-white text-black w-full';
  const labelCls = 'flex flex-col gap-1.5 text-xs tracking-wide text-[#0050a2]';

  return (
    <div className="flex flex-col gap-5 text-black" style={{ fontFamily: '"Segoe UI", Arial, sans-serif' }}>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onCancel} className="text-sm text-[#0050a2] hover:underline">
          ← Back to quotes
        </button>
        <div className="flex-1" />
        <span className="text-xs text-[#3373b5]">{chosen.length} line{chosen.length === 1 ? '' : 's'} chosen</span>
        <button
          type="button"
          className="eq-btn2"
          disabled={!ready || busy !== 'none'}
          onClick={() => void submit('draft')}
          title={stillNeeded}
          data-testid="intake-save-draft"
        >
          {busy === 'draft' ? 'Saving…' : 'Save draft'}
        </button>
        <button
          type="button"
          className="eq-btn2"
          disabled={!ready || !canSend || busy !== 'none'}
          onClick={() => {
            setError(null);
            setAskCosting((v) => !v);
          }}
          title={!canSend ? 'Only Sales sends quotations.' : stillNeeded}
          aria-expanded={askCosting}
          data-testid="intake-send-costing"
        >
          Send to Costing
        </button>
        <button
          type="button"
          className="eq-btn"
          disabled={!ready || !canSend || !marketRegion || busy !== 'none'}
          onClick={() => void submit('technical_office')}
          title={!canSend ? 'Only Sales sends quotations.' : stillNeeded ?? (!marketRegion ? 'Choose the region first.' : undefined)}
          data-testid="intake-send-technical-office"
        >
          {busy === 'technical_office' ? 'Sending…' : 'Send to Technical Office'}
        </button>
      </div>

      {askCosting && (
        <section className="flex flex-col gap-2 border border-[#ccdcec] bg-[#f4f8fc] p-4" data-testid="intake-costing-question">
          <label className={labelCls}>
            QUESTION FOR COSTING *
            <textarea
              rows={3}
              className={fieldCls}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="What do you need Costing to answer?"
            />
          </label>
          <p className="m-0 text-xs">Costing answers you. The quotation still goes to the Technical Office before pricing.</p>
          <div className="flex gap-2">
            <button type="button" className="eq-btn" disabled={!ready || !question.trim() || busy !== 'none'} onClick={() => void submit('costing')}>
              {busy === 'costing' ? 'Sending…' : 'Create and send to Costing'}
            </button>
            <button type="button" className="eq-btn2" disabled={busy !== 'none'} onClick={() => setAskCosting(false)}>
              Cancel
            </button>
          </div>
        </section>
      )}

      <div>
        <h1 className="m-0 text-3xl font-normal tracking-wide" style={{ color: BLUE }}>NEW QUOTATION</h1>
        <p className="mt-1 text-sm">
          Record what the customer asked for. The Conductor agent reads the BOQ and proposes every line; nothing is added until you confirm it.
          Save it as a draft, or send it to the Technical Office (region needed) or to Costing with a question.
        </p>
      </div>

      {error && <div role="alert" className="border border-[#f05335] bg-[#fcddd7] px-4 py-3 text-sm">{error}</div>}

      <section className="grid gap-4 border border-[#ccdcec] p-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))' }}>
        <div className={labelCls + ' relative'}>
          <span>CUSTOMER *</span>
          {customer ? (
            <div className="flex items-center gap-2 border border-[#0050a2] px-3 py-2 text-sm text-black">
              <span className="flex-1">{customer.name} · {customer.code}</span>
              <button type="button" className="text-[#0050a2] text-xs" onClick={() => { setCustomer(null); setQ(''); }}>Change</button>
            </div>
          ) : (
            <>
              <input aria-label="Search customer" className={fieldCls} placeholder="Search name or code" value={q} onChange={(e) => setQ(e.target.value)} />
              {options.length > 0 && (
                <ul className="absolute top-full left-0 right-0 z-10 max-h-64 overflow-auto border border-[#99b9da] bg-white text-black">
                  {options.map((o) => (
                    <li key={o.id}>
                      <button type="button" onClick={() => pickCustomer(o)} className="w-full text-left px-3 py-2 text-sm hover:bg-[#ccdcec]">
                        {o.name} <span className="text-[#3373b5]">· {o.code}{o.defaultInquiryProcessCode === 'VIP_FAST_TRACK' ? ' · VIP' : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
        <label className={labelCls}>CONTACT<input className={fieldCls} value={contact} onChange={(e) => setContact(e.target.value)} /></label>
        <label className={labelCls}>CUSTOMER ENQUIRY REF<input className={fieldCls} value={enquiryRef} onChange={(e) => setEnquiryRef(e.target.value)} /></label>
        <label className={labelCls}>NEEDED BY *<input type="date" className={fieldCls} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} /></label>
        <label className={labelCls}>PROJECT<input className={fieldCls} value={project} onChange={(e) => setProject(e.target.value)} /></label>
        <label className={labelCls}>
          REGION (needed to send to the Technical Office)
          <select aria-label="Region" className={fieldCls} value={marketRegion} onChange={(e) => setMarketRegion(e.target.value as MarketRegion | '')}>
            <option value="">Choose later…</option>
            {MARKET_REGIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
        <label className={labelCls}>
          PRIORITY
          <select
            aria-label="Priority"
            className={fieldCls + (priority === 'URGENT' ? ' border-[#f05335] font-semibold text-[#f05335]' : '')}
            value={priority}
            onChange={(e) => setPriority(e.target.value === 'URGENT' ? 'URGENT' : 'NORMAL')}
          >
            <option value="NORMAL">Normal</option>
            <option value="URGENT">Urgent</option>
          </select>
        </label>
        <label className={labelCls + ' col-span-full'}>NOTES FOR THE TEAM<input className={fieldCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {customer && (
          <p className="col-span-full m-0 text-sm">
            Workflow: <strong>Standard sales-led workflow</strong>
            {isVip ? ' (this customer uses VIP fast track only for inquiries it creates itself)' : ''}
            {customer.paymentTerms ? ` · ${customer.paymentTerms}` : ''}{customer.defaultCurrency ? ` · ${customer.defaultCurrency}` : ''}
          </p>
        )}
      </section>

      <div className="flex flex-wrap gap-5 items-start">
        <section className="flex flex-col gap-3 min-w-0" style={{ flex: '999 1 620px' }}>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-white" style={{ background: BLUE }}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.6"><path d="M2 22 Q12 12 22 2" /><path d="M2 22 Q10 14 18 4" /><path d="M2 22 Q8 16 14 6" /><path d="M2 22 Q14 10 22 8" /></svg>
            <span className="text-sm" style={{ flex: '1 1 280px' }}>
              {preview
                ? <><strong>Conductor agent</strong> read {preview.summary.total} lines: {preview.summary.exists} exist, {preview.summary.close} close, {preview.summary.newDesign} new design, {preview.summary.needsInfo} need information.</>
                : <><strong>Conductor agent</strong> — attach the BOQ (Excel or CSV) or paste the cable lines, then read.</>}
            </span>
            <button
              type="button"
              disabled={busy !== 'none' || (files.length === 0 && !pasted.trim())}
              onClick={() => void readWithAgent()}
              className="rounded-none bg-white px-4 py-2 text-sm font-semibold disabled:opacity-60"
              style={{ color: BLUE }}
            >
              {busy === 'reading' ? 'Reading…' : preview ? 'Read again' : 'Read with agent'}
            </button>
          </div>

          <div className="flex flex-wrap gap-2 text-sm items-center">
            {files.map((f) => (
              <span key={f.name} className="border border-[#99b9da] px-2.5 py-1.5 flex gap-2 items-center">
                {f.name}
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((fs) => fs.filter((x) => x !== f))} className="text-[#0050a2]">×</button>
              </span>
            ))}
            <label className="border border-dashed border-[#0050a2] px-2.5 py-1.5 text-[#0050a2] cursor-pointer">
              + Attach BOQ, spec or drawing (kept on the quotation)
              <input type="file" multiple className="sr-only" accept=".xlsx,.xls,.csv,.txt,.pdf,.docx"
                onChange={(e) => setFiles((fs) => [...fs, ...Array.from(e.target.files || [])].slice(0, 5))} />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-xs tracking-wide text-[#0050a2]">
            OR PASTE CABLE LINES (one per line, e.g. "4x240 Cu XLPE SWA PVC 0.6/1kV - 2 km")
            <textarea rows={3} className={fieldCls} value={pasted} onChange={(e) => setPasted(e.target.value)} />
          </label>

          {preview?.warnings.length ? (
            <ul className="m-0 pl-5 text-sm text-[#3373b5]">{preview.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          ) : null}

          {preview && preview.proposals.length > 0 && (
            <div className="overflow-x-auto border border-[#ccdcec]">
              <table className="w-full border-collapse text-sm" style={{ minWidth: 820 }}>
                <thead>
                  <tr className="bg-[#ccdcec] text-left">
                    <th className="p-2.5">Use</th><th className="p-2.5">What the customer asked for</th><th className="p-2.5">Quantity</th>
                    <th className="p-2.5">Agent's match</th><th className="p-2.5">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.proposals.map((p: IntakeProposalDto) => {
                    const c = choices[p.lineNo];
                    const style = OUTCOME_STYLE[p.outcome];
                    const pickList = [p.best, ...p.alternatives].filter(Boolean) as NonNullable<IntakeProposalDto['best']>[];
                    return (
                      <tr key={p.lineNo} className="border-t border-[#ccdcec] align-top">
                        <td className="p-2.5">
                          <input type="checkbox" aria-label={`Use line ${p.lineNo}`} className="h-5 w-5" checked={!!c?.use}
                            onChange={(e) => setChoice(p.lineNo, { use: e.target.checked })} />
                        </td>
                        <td className="p-2.5">
                          <div className="font-semibold">{p.lineNo}. {p.text}</div>
                          {p.source && <div className="text-xs text-[#3373b5] mt-0.5">{p.source}</div>}
                        </td>
                        <td className={`p-2.5 ${!(Number(c?.quantity) > 0) ? 'bg-[#fcddd7]' : ''}`}>
                          <div className="flex gap-1">
                            <input aria-label={`Quantity line ${p.lineNo}`} className="border border-[#99b9da] px-2 py-1 w-20" value={c?.quantity ?? ''}
                              placeholder="confirm" onChange={(e) => setChoice(p.lineNo, { quantity: e.target.value })} />
                            <select aria-label={`Unit line ${p.lineNo}`} className="border border-[#99b9da] px-1" value={c?.uom ?? 'KM'}
                              onChange={(e) => setChoice(p.lineNo, { uom: e.target.value === 'M' ? 'M' : 'KM' })}>
                              <option value="KM">km</option><option value="M">m</option>
                            </select>
                          </div>
                        </td>
                        <td className="p-2.5">
                          <span className={`text-xs px-2 py-0.5 ${style.className}`}>{style.label}</span>
                          {(p.outcome === 'EXISTS' || p.outcome === 'CLOSE') && pickList.length > 0 ? (
                            <select aria-label={`Cable for line ${p.lineNo}`} className="mt-1.5 block border border-[#99b9da] px-2 py-1 max-w-full"
                              value={c?.materialNumber ?? ''} onChange={(e) => setChoice(p.lineNo, { materialNumber: e.target.value || null })}>
                              {pickList.map((m) => <option key={m.materialNumber} value={m.materialNumber}>{m.materialNumber} · {m.description}</option>)}
                            </select>
                          ) : null}
                          {p.outcome === 'NEW_DESIGN' && (
                            <label className="mt-1.5 flex items-center gap-2">
                              <input type="checkbox" checked={!!c?.requestDesign} onChange={(e) => setChoice(p.lineNo, { requestDesign: e.target.checked })} />
                              Request design from Technical Office
                            </label>
                          )}
                          <div className="text-xs text-[#3373b5] mt-1">{p.reason}</div>
                        </td>
                        <td className="p-2.5" style={{ minWidth: 110 }}>
                          <div className="h-1.5 bg-[#ccdcec]"><div className="h-1.5" style={{ width: `${p.confidence}%`, background: BLUE }} /></div>
                          <div className="text-xs mt-1">{p.confidence}%</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-3.5" style={{ flex: '1 1 280px' }}>
          <section className="border border-[#ccdcec] p-4 flex flex-col gap-2.5">
            <h2 className="m-0 text-sm tracking-widest" style={{ color: BLUE }}>READY TO SAVE</h2>
            {checks.map((c) => (
              <div key={c.text} className="flex gap-2 text-sm items-start">
                <span aria-hidden="true" className="w-[18px] h-[18px] flex-none text-white text-xs flex items-center justify-center" style={{ background: c.ok ? BLUE : ENERGY }}>{c.ok ? '✓' : '!'}</span>
                <span>{c.text}</span>
              </div>
            ))}
          </section>
          {questions.length > 0 && (
            <section className="border p-4 flex flex-col gap-2" style={{ borderColor: ENERGY }}>
              <h2 className="m-0 text-sm tracking-widest">ASK THE CUSTOMER</h2>
              {questions.map((qq) => <p key={qq} className="m-0 text-sm">{qq}</p>)}
              <button type="button" onClick={() => void copyQuestions()} className="self-start border border-black px-2.5 py-1.5 text-xs">
                {copied ? 'Copied' : 'Copy questions'}
              </button>
            </section>
          )}
          <section className="border border-[#ccdcec] p-4 text-xs leading-relaxed">
            <h2 className="m-0 mb-1.5 text-sm tracking-widest" style={{ color: BLUE }}>HOW THE AGENT DECIDES</h2>
            Exists = a released catalogue cable matches every parameter stated. Close = conductor, cores, size and voltage match but another parameter differs; you pick. New design = no released cable matches; a design request goes to the Technical Office. Missing quantities are never guessed.
          </section>
        </aside>
      </div>
    </div>
  );
};
