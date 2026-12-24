import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  completeCrmActivity,
  createCrmActivity,
  createCrmOpportunity,
  getCrmAccount,
  getCrmMeta,
  listCrmAccounts,
  updateCrmOpportunity,
  type CrmAccountDetail,
  type CrmAccountRow,
  type CrmOpportunityDto,
} from '../../services/crmApiService';

/** Energya Quotation — lean CRM: account list and account 360. Internal users only. */

const BLUE = '#0050a2';
const STAGES: CrmOpportunityDto['stage'][] = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION', 'WON', 'LOST'];
const STAGE_LINE: Record<string, string> = { QUALIFYING: '#99b9da', TECHNICAL_REVIEW: '#3373b5', QUOTING: '#0050a2', NEGOTIATION: '#3373b5', WON: '#f05335', LOST: '#000000' };
const TABS = ['Opportunities', 'Activities', 'Contacts', 'Win / loss', 'Requests'] as const;

const money = (m: Record<string, number>) =>
  Object.keys(m).length === 0 ? '—' : Object.entries(m).map(([c, v]) => `${c} ${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`).join(' · ');
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : '—');

const fieldCls = 'border border-[#99b9da] rounded-none px-3 py-2 text-sm bg-white text-black';
const btnPrimary = 'rounded-none px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';
const btnGhost = 'rounded-none border px-3 py-2 text-sm';

interface Props {
  onOpenInquiry?: (inquiryId: string) => void;
}

export const CrmWorkspace: React.FC<Props> = ({ onOpenInquiry }) => {
  const { jwtToken } = useAuth();
  const [q, setQ] = useState('');
  const [accounts, setAccounts] = useState<CrmAccountRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CrmAccountDetail | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Opportunities');
  const [lossReasons, setLossReasons] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newOpp, setNewOpp] = useState<{ name: string; value: string; close: string } | null>(null);
  const [newAct, setNewAct] = useState<{ type: string; subject: string; due: string } | null>(null);
  const [losing, setLosing] = useState<{ id: string; reason: string; note: string } | null>(null);

  useEffect(() => {
    getCrmMeta(jwtToken).then((m) => setLossReasons(m.lossReasons)).catch(() => setLossReasons([]));
  }, [jwtToken]);

  useEffect(() => {
    const t = setTimeout(() => {
      listCrmAccounts(jwtToken, q)
        .then((rows) => {
          setAccounts(rows);
          setSelectedId((cur) => cur ?? rows[0]?.id ?? null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not load customers.'));
    }, 250);
    return () => clearTimeout(t);
  }, [q, jwtToken]);

  const reload = useCallback(() => {
    if (!selectedId) return;
    getCrmAccount(jwtToken, selectedId)
      .then((d) => {
        setDetail(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the account.'));
  }, [selectedId, jwtToken]);

  useEffect(reload, [reload]);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
    }
  };

  const changeStage = (o: CrmOpportunityDto, stage: string) => {
    if (stage === 'LOST') {
      setLosing({ id: o.id, reason: lossReasons[0] || '', note: '' });
      return;
    }
    void run(() => updateCrmOpportunity(jwtToken, o.id, { stage }));
  };

  const s = detail?.summary;

  return (
    <div className="flex flex-wrap gap-5 items-start text-black" style={{ fontFamily: '"Segoe UI", Arial, sans-serif' }}>
      <aside className="flex flex-col gap-2" style={{ flex: '1 1 260px', maxWidth: 320 }}>
        <h1 className="m-0 text-2xl font-normal tracking-wide" style={{ color: BLUE }}>CUSTOMERS</h1>
        <input aria-label="Search customers" placeholder="Search name or code" className={fieldCls} value={q} onChange={(e) => setQ(e.target.value)} />
        <ul className="m-0 p-0 list-none border border-[#ccdcec] max-h-[70vh] overflow-auto">
          {accounts.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => { setSelectedId(a.id); setTab('Opportunities'); }}
                className={`w-full text-left px-3 py-2.5 border-t border-[#ccdcec] text-sm ${a.id === selectedId ? 'bg-[#ccdcec]' : 'hover:bg-[#f4f7fb]'}`}
              >
                <div className="font-semibold">{a.name}</div>
                <div className="text-xs text-[#3373b5]">{a.code}{a.workflow === 'VIP' ? ' · VIP' : ''} · {a.openOpportunities} open · {money(a.openByCurrency)}</div>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex flex-col gap-4 min-w-0" style={{ flex: '999 1 640px' }}>
        {error && <div role="alert" className="border border-[#f05335] bg-[#fcddd7] px-4 py-3 text-sm">{error}</div>}
        {!detail ? (
          <p className="text-sm">Choose a customer.</p>
        ) : (
          <>
            <header className="flex flex-wrap gap-4 items-start">
              <div className="w-14 h-14 flex items-center justify-center text-white text-xl" style={{ background: BLUE }} aria-hidden="true">
                {detail.account.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
              </div>
              <div style={{ flex: '1 1 320px' }}>
                <h2 className="m-0 text-2xl font-normal uppercase" style={{ color: BLUE }}>{detail.account.name}</h2>
                <div className="text-sm mt-1">
                  Customer {detail.account.code} · {detail.account.workflow === 'VIP' ? 'VIP self-service for its own inquiries; sales-created inquiries run the Standard workflow' : 'Standard workflow (sales-led)'}
                  {detail.account.paymentTerms ? ` · ${detail.account.paymentTerms}` : ''}{detail.account.currency ? ` · ${detail.account.currency}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnGhost} style={{ borderColor: BLUE, color: BLUE }} onClick={() => { setTab('Activities'); setNewAct({ type: 'CALL', subject: '', due: '' }); }}>Log activity</button>
                <button type="button" className={btnPrimary} style={{ background: BLUE }} onClick={() => { setTab('Opportunities'); setNewOpp({ name: '', value: '', close: '' }); }}>+ New opportunity</button>
              </div>
            </header>

            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' }}>
              {[
                ['OPEN PIPELINE', money(s!.openByCurrency), `${s!.openCount} opportunities`],
                ['WON, 12 MONTHS', money(s!.wonByCurrency12m), `${s!.wonCount12m} won`],
                ['WIN RATE', s!.winRate12m == null ? '—' : `${s!.winRate12m}%`, `${s!.lostCount12m} lost`],
                ['REQUESTS', String(detail.inquiries.length), 'latest 10 shown'],
              ].map(([k, v, sub]) => (
                <div key={k} className="border border-[#ccdcec] p-3.5">
                  <div className="text-xs tracking-wide text-[#3373b5]">{k}</div>
                  <div className="text-xl mt-1" style={{ color: BLUE }}>{v}</div>
                  <div className="text-xs">{sub}</div>
                </div>
              ))}
            </div>

            <div role="tablist" className="flex flex-wrap border-b border-[#ccdcec]">
              {TABS.map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)}
                  className="px-3.5 py-2.5 text-sm border-b-[3px]"
                  style={{ borderBottomColor: tab === t ? BLUE : 'transparent', color: tab === t ? BLUE : '#000', fontWeight: tab === t ? 600 : 400 }}>
                  {t}
                </button>
              ))}
            </div>

            {tab === 'Opportunities' && (
              <div className="flex flex-col gap-3">
                {newOpp && (
                  <form className="flex flex-wrap gap-2 items-end border border-[#ccdcec] p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await createCrmOpportunity(jwtToken, { customerId: detail.account.id, name: newOpp.name, estimatedValue: newOpp.value || null, expectedCloseDate: newOpp.close || null, currency: detail.account.currency || 'USD' });
                        setNewOpp(null);
                      });
                    }}>
                    <label className="flex flex-col gap-1 text-xs text-[#0050a2]" style={{ flex: '2 1 240px' }}>NAME<input required className={fieldCls} value={newOpp.name} onChange={(e) => setNewOpp({ ...newOpp, name: e.target.value })} /></label>
                    <label className="flex flex-col gap-1 text-xs text-[#0050a2]">ESTIMATED VALUE<input inputMode="decimal" className={fieldCls} value={newOpp.value} onChange={(e) => setNewOpp({ ...newOpp, value: e.target.value })} /></label>
                    <label className="flex flex-col gap-1 text-xs text-[#0050a2]">EXPECTED CLOSE<input type="date" className={fieldCls} value={newOpp.close} onChange={(e) => setNewOpp({ ...newOpp, close: e.target.value })} /></label>
                    <button type="submit" className={btnPrimary} style={{ background: BLUE }}>Save</button>
                    <button type="button" className={btnGhost} onClick={() => setNewOpp(null)}>Cancel</button>
                  </form>
                )}
                {losing && (
                  <form className="flex flex-wrap gap-2 items-end border border-[#f05335] p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await updateCrmOpportunity(jwtToken, losing.id, { stage: 'LOST', lossReason: losing.reason, lossNote: losing.note });
                        setLosing(null);
                      });
                    }}>
                    <label className="flex flex-col gap-1 text-xs">WHY WAS IT LOST?
                      <select className={fieldCls} value={losing.reason} onChange={(e) => setLosing({ ...losing, reason: e.target.value })}>
                        {lossReasons.map((r) => <option key={r}>{r}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs" style={{ flex: '2 1 260px' }}>NOTE (WHO WON, AT WHAT PRICE)<input className={fieldCls} value={losing.note} onChange={(e) => setLosing({ ...losing, note: e.target.value })} /></label>
                    <button type="submit" className={btnPrimary} style={{ background: BLUE }}>Close as lost</button>
                    <button type="button" className={btnGhost} onClick={() => setLosing(null)}>Cancel</button>
                  </form>
                )}
                <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }}>
                  {detail.opportunities.length === 0 && <p className="text-sm">No opportunities yet.</p>}
                  {detail.opportunities.map((o) => (
                    <article key={o.id} className="border border-[#ccdcec] p-3.5 flex flex-col gap-1.5" style={{ borderTop: `4px solid ${STAGE_LINE[o.stage]}` }}>
                      <label className="text-xs text-[#3373b5] flex items-center gap-2">
                        <span className="sr-only">Stage for {o.name}</span>
                        <select className="border border-[#99b9da] px-1 py-0.5 text-xs" value={o.stage} onChange={(e) => changeStage(o, e.target.value)}>
                          {STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                        </select>
                        <span>{o.number}</span>
                      </label>
                      <div className="font-semibold">{o.name}</div>
                      <div className="text-sm">{o.estimatedValue != null ? `${o.currency} ${o.estimatedValue.toLocaleString()}` : 'No value yet'} · close {day(o.expectedCloseDate)}</div>
                      {o.stage === 'LOST' && <div className="text-xs">Lost: {o.lossReason}{o.lossNote ? ` — ${o.lossNote}` : ''}</div>}
                      {o.inquiryId && onOpenInquiry && (
                        <button type="button" className="self-start text-sm font-semibold" style={{ color: BLUE }} onClick={() => onOpenInquiry(o.inquiryId!)}>Open request →</button>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            )}

            {tab === 'Activities' && (
              <div className="flex flex-col gap-2">
                {newAct && (
                  <form className="flex flex-wrap gap-2 items-end border border-[#ccdcec] p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await createCrmActivity(jwtToken, { customerId: detail.account.id, type: newAct.type, subject: newAct.subject, dueAt: newAct.due || null });
                        setNewAct(null);
                      });
                    }}>
                    <label className="flex flex-col gap-1 text-xs text-[#0050a2]">TYPE
                      <select className={fieldCls} value={newAct.type} onChange={(e) => setNewAct({ ...newAct, type: e.target.value })}>
                        {['CALL', 'EMAIL', 'MEETING', 'VISIT', 'TASK', 'NOTE'].map((t) => <option key={t}>{t}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-[#0050a2]" style={{ flex: '2 1 280px' }}>WHAT HAPPENED / TO DO<input required className={fieldCls} value={newAct.subject} onChange={(e) => setNewAct({ ...newAct, subject: e.target.value })} /></label>
                    <label className="flex flex-col gap-1 text-xs text-[#0050a2]">DUE<input type="date" className={fieldCls} value={newAct.due} onChange={(e) => setNewAct({ ...newAct, due: e.target.value })} /></label>
                    <button type="submit" className={btnPrimary} style={{ background: BLUE }}>Save</button>
                    <button type="button" className={btnGhost} onClick={() => setNewAct(null)}>Cancel</button>
                  </form>
                )}
                {detail.activities.length === 0 && <p className="text-sm">No activities yet.</p>}
                {detail.activities.map((a) => (
                  <div key={a.id} className="flex flex-wrap gap-3.5 py-3 border-t border-[#ccdcec] text-sm items-center">
                    <span className="min-w-[90px] text-[#3373b5]">{day(a.createdAt)}</span>
                    <span className="min-w-[80px] font-semibold">{a.type}</span>
                    <span className="flex-1">{a.subject}{a.dueAt ? ` · due ${day(a.dueAt)}` : ''}</span>
                    {a.type === 'TASK' && !a.completedAt && (
                      <button type="button" className={btnGhost} onClick={() => void run(() => completeCrmActivity(jwtToken, a.id))}>Mark done</button>
                    )}
                    {a.completedAt && <span className="text-xs">Done {day(a.completedAt)}</span>}
                  </div>
                ))}
              </div>
            )}

            {tab === 'Contacts' && (
              <div className="overflow-x-auto border border-[#ccdcec]">
                <table className="w-full border-collapse text-sm" style={{ minWidth: 560 }}>
                  <thead><tr className="bg-[#ccdcec] text-left"><th className="p-2.5">Name</th><th className="p-2.5">Email</th><th className="p-2.5">Phone</th><th className="p-2.5">Primary</th></tr></thead>
                  <tbody>
                    {detail.contacts.map((c) => (
                      <tr key={c.id} className="border-t border-[#ccdcec]"><td className="p-2.5">{c.name}</td><td className="p-2.5">{c.email || '—'}</td><td className="p-2.5">{c.phone || '—'}</td><td className="p-2.5">{c.isPrimary ? 'Yes' : ''}</td></tr>
                    ))}
                  </tbody>
                </table>
                <p className="m-0 p-2.5 text-xs">Contacts come from Customer Master; edit them in Administration › Customers.</p>
              </div>
            )}

            {tab === 'Win / loss' && (
              <div className="flex flex-col gap-2.5 max-w-xl">
                {Object.keys(s!.lossReasons12m).length === 0 && <p className="text-sm">No lost opportunities in the last 12 months.</p>}
                {(Object.entries(s!.lossReasons12m) as Array<[string, number]>).map(([r, n]) => {
                  const max = Math.max(...(Object.values(s!.lossReasons12m) as number[]));
                  return (
                    <div key={r} className="flex items-center gap-3 text-sm">
                      <span className="min-w-[150px]">{r}</span>
                      <div className="flex-1 h-3 bg-[#ccdcec]"><div className="h-3 bg-[#f05335]" style={{ width: `${(100 * n) / max}%` }} /></div>
                      <span className="min-w-[30px]">{n}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {tab === 'Requests' && (
              <div className="flex flex-col">
                {detail.inquiries.length === 0 && <p className="text-sm">No requests yet.</p>}
                {detail.inquiries.map((i) => (
                  <div key={i.id} className="flex flex-wrap gap-3.5 py-3 border-t border-[#ccdcec] text-sm items-center">
                    <span className="font-semibold min-w-[160px]">{i.inquiryNumber}</span>
                    <span className="min-w-[140px]">{i.status}</span>
                    <span className="flex-1">{i.projectName || '—'}</span>
                    <span className="text-[#3373b5]">{day(i.createdAt)}</span>
                    {onOpenInquiry && <button type="button" className="font-semibold" style={{ color: BLUE }} onClick={() => onOpenInquiry(i.id)}>Open →</button>}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
