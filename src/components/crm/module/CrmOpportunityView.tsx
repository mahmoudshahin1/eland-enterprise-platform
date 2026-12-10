import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, CRM_PIPELINES, CRM_STAGE_LABELS } from '../../../domain/crmModule';
import { crmApi, type CrmStageCode, type OpportunityDetailDto } from '../../../services/crmModuleApiService';
import { Btn, Card, Chip, Empty, ErrorLine, STAGE_COLOR, day, dayTime, field, lbl, money, td, th } from './crmUi';
import type { CrmNav } from './CrmModule';

const STAGES: CrmStageCode[] = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION', 'WON', 'LOST'];
const COMPOSERS = [
  ['NOTE', 'Log note'],
  ['CALL', 'Log call'],
  ['EMAIL', 'Log email'],
  ['MEETING', 'Schedule meeting'],
  ['VISIT', 'Schedule site visit'],
  ['TASK', 'Schedule follow-up'],
] as const;
const CREDIT_COLOR: Record<string, string> = { OK: '#0050a2', NEAR_LIMIT: '#f05335', OVER_LIMIT: '#b93a22', OVERDUE: '#b93a22', UNKNOWN: '#99b9da' };

export function CrmOpportunityView({ nav, id }: { nav: CrmNav; id: string }) {
  const { jwtToken } = useAuth();
  const [d, setD] = useState<OpportunityDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [composer, setComposer] = useState<(typeof COMPOSERS)[number][0]>('NOTE');
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [losing, setLosing] = useState(false);
  const [lost, setLost] = useState({ reason: '', competitor: '', gap: '', note: '' });
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (edit && !projects.length) crmApi.projects(jwtToken).then((r) => setProjects(r.projects)).catch(() => setProjects([]));
  }, [edit, projects.length, jwtToken]);

  const load = useCallback(() => {
    if (!id) return;
    crmApi
      .opportunity(jwtToken, id)
      .then((r) => {
        setD(r);
        setLost((l) => ({ ...l, reason: l.reason || r.settings.lossReasons[0] || '' }));
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the opportunity.'));
  }, [jwtToken, id]);
  useEffect(load, [load]);

  if (!id) return <Empty>Choose an opportunity from the pipeline.</Empty>;
  if (!d) return <><ErrorLine error={error} />{!error ? <Empty>Loading…</Empty> : null}</>;
  const o = d.opportunity;
  const stageIdx = STAGES.indexOf(o.stage);
  const scheduling = ['MEETING', 'VISIT', 'TASK'].includes(composer);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setError(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const setStage = (s: CrmStageCode) => (s === 'LOST' ? setLosing(true) : void act(() => crmApi.updateOpportunity(jwtToken, o.id, { stage: s })));
  const saveActivity = () =>
    act(async () => {
      const first = text.trim().split('\n')[0].slice(0, 200);
      // Logged notes, calls and emails are already done; scheduled items stay open until marked done.
      await crmApi.createActivity(jwtToken, { customerId: o.customerId, opportunityId: o.id, type: composer, subject: first, body: text.trim(), dueAt: scheduling ? due || null : null, completed: !scheduling });
      setText('');
      setDue('');
    });

  const open = o.activities.filter((a) => !a.completedAt && a.dueAt).sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
  const weighted = ((o.estimatedValue ?? 0) * o.effectiveProbability) / 100;

  return (
    <div className="space-y-4">
      <ErrorLine error={error} />
      <Card accent={STAGE_COLOR[o.stage]}>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-xs text-[#3373b5]"><Btn kind="link" onClick={() => nav.go('pipeline')}>Pipeline</Btn> / {o.number}</div>
              <h2 className="text-2xl text-[#0050a2]">{o.name}</h2>
              <div className="text-sm">{o.customer?.name} ({o.customer?.code}) · owner {o.ownerName || 'unassigned'} · {CRM_PIPELINE_LABELS[o.pipeline as keyof typeof CRM_PIPELINE_LABELS] || o.pipeline}</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-[#3373b5]">Value · probability · weighted</div>
              <div className="text-xl text-[#0050a2]">{money(o.estimatedValue, o.currency)} · {o.effectiveProbability}% · {money(weighted, o.currency)}</div>
              <div className="text-xs">Expected close {day(o.expectedCloseDate)}</div>
            </div>
          </div>
          <ol className="grid grid-cols-6 gap-0.5" aria-label="Stage">
            {STAGES.map((s, i) => (
              <li key={s}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setStage(s)}
                  aria-current={i === stageIdx ? 'step' : undefined}
                  className="w-full px-1 py-2 text-xs"
                  style={{ background: i < stageIdx ? '#99b9da' : i === stageIdx ? '#0050a2' : '#eef4fa', color: i === stageIdx ? '#fff' : '#000', fontWeight: i === stageIdx ? 700 : 400 }}
                >
                  {CRM_STAGE_LABELS[s]}
                </button>
              </li>
            ))}
          </ol>
          {o.stage === 'LOST' ? <p className="text-sm">Lost: <strong>{o.lossReason}</strong>{o.competitor ? ` · to ${o.competitor}` : ''}{o.priceGapPct != null ? ` · price gap ${o.priceGapPct}%` : ''}{o.lossNote ? ` · ${o.lossNote}` : ''}</p> : null}
          <div className="flex flex-wrap gap-2">
            {d.inquiry && nav.openInquiry ? <Btn onClick={() => nav.openInquiry!(d.inquiry!.id)}>Open inquiry {d.inquiry.inquiryNumber}</Btn> : null}
            {!d.inquiry && o.stage !== 'LOST' ? (
              <Btn
                disabled={busy}
                onClick={() =>
                  void crmApi
                    .createInquiryFromOpportunity(jwtToken, o.id)
                    .then((r) => (nav.openInquiry ? nav.openInquiry(r.inquiry.id) : load()))
                    .catch((e) => setError(e instanceof Error ? e.message : 'The inquiry could not be created.'))
                }
              >
                Create Inquiry from Opportunity
              </Btn>
            ) : null}
            <Btn kind="secondary" onClick={() => setEdit({ name: o.name, value: o.estimatedValue == null ? '' : String(o.estimatedValue), close: o.expectedCloseDate ? o.expectedCloseDate.slice(0, 10) : '', probability: o.probability == null ? '' : String(o.probability), pipeline: o.pipeline, competitor: o.competitor || '', projectId: o.projectId || '' })}>Edit details</Btn>
            {o.stage !== 'LOST' && o.stage !== 'WON' ? <Btn kind="secondary" onClick={() => setLosing(true)}>Mark lost</Btn> : null}
          </div>
          {edit ? (
            <div className="flex flex-wrap items-end gap-3 border border-[#0050a2] p-3">
              <label className={`${lbl} flex-1 min-w-[200px]`}>Name<input className={field} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className={lbl}>Value ({o.currency})<input className={field} value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} /></label>
              <label className={lbl}>Expected close<input type="date" className={field} value={edit.close} onChange={(e) => setEdit({ ...edit, close: e.target.value })} /></label>
              <label className={lbl}>Probability % (blank = stage default)<input className={`${field} w-24`} value={edit.probability} onChange={(e) => setEdit({ ...edit, probability: e.target.value })} /></label>
              <label className={lbl}>Pipeline<select className={field} value={edit.pipeline} onChange={(e) => setEdit({ ...edit, pipeline: e.target.value })}>{CRM_PIPELINES.map((p) => <option key={p} value={p}>{CRM_PIPELINE_LABELS[p]}</option>)}</select></label>
              <label className={lbl}>Project / tender<select className={field} value={edit.projectId} onChange={(e) => setEdit({ ...edit, projectId: e.target.value })}><option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label className={lbl}>Main competitor<select className={field} value={edit.competitor} onChange={(e) => setEdit({ ...edit, competitor: e.target.value })}><option value="">—</option>{d.settings.competitors.map((c) => <option key={c}>{c}</option>)}</select></label>
              <Btn disabled={busy} onClick={() => void act(async () => { await crmApi.updateOpportunity(jwtToken, o.id, { name: edit.name, estimatedValue: edit.value || null, expectedCloseDate: edit.close || null, probability: edit.probability === '' ? null : Number(edit.probability), pipeline: edit.pipeline, competitor: edit.competitor || null, projectId: edit.projectId || null }); setEdit(null); })}>Save</Btn>
              <Btn kind="secondary" onClick={() => setEdit(null)}>Cancel</Btn>
            </div>
          ) : null}
          {losing ? (
            <div className="flex flex-wrap items-end gap-3 border-2 border-[#b93a22] p-3">
              <label className={lbl}>Lost reason *<select className={field} value={lost.reason} onChange={(e) => setLost({ ...lost, reason: e.target.value })}>{d.settings.lossReasons.map((r) => <option key={r}>{r}</option>)}</select></label>
              <label className={lbl}>Competitor<select className={field} value={lost.competitor} onChange={(e) => setLost({ ...lost, competitor: e.target.value })}><option value="">—</option>{d.settings.competitors.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className={lbl}>Price gap %<input className={`${field} w-24`} value={lost.gap} onChange={(e) => setLost({ ...lost, gap: e.target.value })} /></label>
              <label className={`${lbl} flex-1 min-w-[200px]`}>Note<input className={field} value={lost.note} onChange={(e) => setLost({ ...lost, note: e.target.value })} /></label>
              <Btn disabled={busy} onClick={() => void act(async () => { await crmApi.updateOpportunity(jwtToken, o.id, { stage: 'LOST', lossReason: lost.reason, lossNote: lost.note || undefined, competitor: lost.competitor || null, priceGapPct: lost.gap || null }); setLosing(false); })}>Confirm lost</Btn>
              <Btn kind="secondary" onClick={() => setLosing(false)}>Cancel</Btn>
            </div>
          ) : null}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="space-y-4 xl:col-span-3 min-w-0">
          <Card title="Quotations">
            {d.quotations.length === 0 ? (
              <Empty>{d.inquiry ? 'No quotation yet for this inquiry.' : 'Link an inquiry to see its quotations.'}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead><tr><th className={th}>Quotation</th><th className={th}>Revision</th><th className={th}>Date</th><th className={th}>Value</th><th className={th}>Status</th></tr></thead>
                  <tbody>{d.quotations.map((q) => <tr key={q.id}><td className={td}>{q.quotationNumber}</td><td className={td}>Rev {q.versionNo}</td><td className={td}>{day(q.createdAt)}</td><td className={td}>{money(q.sellingPrice, q.currency)}</td><td className={td}><Chip>{q.status}</Chip></td></tr>)}</tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Log or schedule">
            <div className="space-y-2 p-4">
              <div role="tablist" className="flex flex-wrap gap-1">
                {COMPOSERS.map(([k, label]) => (
                  <Btn key={k} role="tab" aria-selected={composer === k} kind={composer === k ? 'primary' : 'secondary'} onClick={() => setComposer(k)}>{label}</Btn>
                ))}
              </div>
              <textarea className={`${field} w-full`} rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Text" placeholder={composer === 'NOTE' ? 'Internal note for the sales team' : scheduling ? 'What needs to happen?' : 'What was discussed? Outcome?'} />
              <div className="flex flex-wrap items-end gap-2">
                {scheduling ? <label className={lbl}>Due<input type="datetime-local" className={field} value={due} onChange={(e) => setDue(e.target.value)} /></label> : null}
                <Btn className="ms-auto" disabled={busy || !text.trim() || (scheduling && !due)} onClick={() => void saveActivity()}>{scheduling ? 'Schedule' : 'Save'}</Btn>
              </div>
              <p className="text-xs text-slate-600">Emails are logged here by hand until Microsoft 365 is connected.</p>
            </div>
          </Card>

          <Card title="Timeline">
            {o.activities.length === 0 ? <Empty>No activity yet.</Empty> : (
              <ol className="divide-y divide-[#eef4fa] px-4">
                {o.activities.map((a) => (
                  <li key={a.id} className="grid grid-cols-[90px_1fr] gap-3 py-2 text-sm">
                    <Chip bg={a.type === 'NOTE' ? '#fcddd7' : '#eef4fa'} fg="#000">{a.type}</Chip>
                    <span>
                      <strong>{a.subject}</strong> <span className="text-xs text-slate-500">· {a.ownerName || a.createdBy} · {dayTime(a.createdAt)}{a.dueAt ? ` · due ${dayTime(a.dueAt)}` : ''}{a.completedAt ? ' · done' : ''}</span>
                      {a.body && a.body !== a.subject ? <span className="block whitespace-pre-line">{a.body}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <aside className="space-y-4 xl:col-span-2 min-w-0">
          <Card title="Next activities" accent="#f05335">
            <div className="space-y-2 p-4 text-sm">
              {open.length === 0 ? <p className="text-slate-600">Nothing scheduled. Plan the next step.</p> : null}
              {open.map((a) => (
                <div key={a.id} className="flex items-start justify-between gap-2 border-t border-[#eef4fa] pt-2">
                  <span><strong>{a.type}</strong> · {a.subject}<span className="block text-xs text-slate-600">{dayTime(a.dueAt)}</span></span>
                  <Btn kind="secondary" disabled={busy} onClick={() => void act(() => crmApi.completeActivity(jwtToken, a.id))}>Done</Btn>
                </div>
              ))}
            </div>
          </Card>
          <Card title="Details">
            <dl className="grid grid-cols-[130px_1fr] gap-2 p-4 text-sm">
              <dt className="text-[#3373b5]">Inquiry</dt><dd>{d.inquiry ? `${d.inquiry.inquiryNumber} · ${d.inquiry.status}` : '—'}</dd>
              <dt className="text-[#3373b5]">Quotation</dt><dd>{o.quotationNumber || '—'}</dd>
              <dt className="text-[#3373b5]">Project</dt><dd>{o.project ? <Btn kind="link" onClick={() => nav.go('projects')}>{o.project.name}</Btn> : '—'}</dd>
              <dt className="text-[#3373b5]">Source</dt><dd>{o.source || '—'}</dd>
              <dt className="text-[#3373b5]">Competitor</dt><dd>{o.competitor || '—'}</dd>
              <dt className="text-[#3373b5]">Created</dt><dd>{day(o.createdAt)}</dd>
            </dl>
          </Card>
          <Card title="Credit (Finance)">
            <div className="p-4 text-sm">
              {d.finance ? (
                <>
                  <p style={{ color: CREDIT_COLOR[d.finance.credit.status] }} className="font-semibold">{d.finance.credit.label}</p>
                  <p>Limit {money(d.finance.creditLimit, d.finance.currency)} · used {money(d.finance.creditUsed, d.finance.currency)} · overdue {money(d.finance.overdueAmount, d.finance.currency)}</p>
                  <p className="text-xs text-slate-600">As of {day(d.finance.asOfDate)} · source {d.finance.source === 'EXCEL' ? 'Excel upload' : d.finance.source === 'MANUAL' ? 'entered by Finance' : 'D365'}</p>
                </>
              ) : (
                <p className="text-slate-600">No credit figures on file. Finance can add them under Finance data.</p>
              )}
            </div>
          </Card>
          <Card title="Contacts">
            <div className="space-y-1 p-4 text-sm">
              {(o.customer?.contacts || []).length === 0 ? <p className="text-slate-600">No contacts on the account.</p> : null}
              {(o.customer?.contacts || []).map((c) => (
                <div key={c.id} className="border-t border-[#eef4fa] pt-1">
                  <strong>{c.name}</strong>{c.isPrimary ? ' · primary' : ''}{c.crmRole ? ` · ${c.crmRole}` : ''}
                  <span className="block text-xs text-slate-600">{[c.jobTitle, c.email, c.phone].filter(Boolean).join(' · ')}</span>
                </div>
              ))}
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
