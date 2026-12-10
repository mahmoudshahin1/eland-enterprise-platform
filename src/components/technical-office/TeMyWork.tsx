import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { listCustomCableWorkbench, type CustomCableRequestDto } from '../../services/customCableRequestApiService';
import type { CustomCableState } from '../../domain/customCableWorkflow';

export type TeTarget = 'design' | 'release' | 'custom_cables';

const STATE_LABEL: Partial<Record<CustomCableState, string>> = {
  SUBMITTED_TO_TO: 'Submitted',
  TO_IN_REVIEW: 'Technical design',
  RETURNED_TO_TO: 'Returned',
  CABLE_CREATED: 'Pending approval',
  COSTING_IN_PROGRESS: 'Released to costing',
};
const DAY = 24 * 3600 * 1000;

function age(iso: string, now: number): { text: string; hours: number } {
  const ms = Math.max(0, now - new Date(iso).getTime());
  const h = Math.floor(ms / 3600000);
  const d = Math.floor(h / 24);
  return { text: d ? `${d} d ${String(h % 24).padStart(2, '0')} h` : `${String(h).padStart(2, '0')}:${String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}`, hours: h };
}

/** What the engineer does next, and which tool opens. */
function nextStep(r: CustomCableRequestDto, me: string | undefined): { text: string; action: string; target: TeTarget } {
  if (r.state === 'CABLE_CREATED') return { text: 'next: Technical Office manager approves', action: 'View approval', target: 'release' };
  if (r.state === 'SUBMITTED_TO_TO' || r.state === 'RETURNED_TO_TO')
    return { text: r.state === 'RETURNED_TO_TO' ? `next: rework — ${r.lastReason || 'see comments'}` : 'next: take it or let the manager assign', action: 'Open ticket', target: 'custom_cables' };
  if (r.holderUserId === me) return { text: r.createdMaterialNumber ? 'next: finish BOM, send for approval' : 'next: build the design and BOM', action: 'Open design', target: 'design' };
  return { text: `with ${r.holderName || 'an engineer'}`, action: 'Open ticket', target: 'custom_cables' };
}

/** Technical Office · My work: the engineer's own tickets, oldest first, with KPIs and today's to-dos. */
export function TeMyWork({ onOpen, isSupervisor }: { onOpen: (target: TeTarget, requestId?: string) => void; isSupervisor: boolean }) {
  const { jwtToken, currentUser } = useAuth();
  const me = currentUser?.id;
  const [rows, setRows] = useState<CustomCableRequestDto[] | null>(null);
  const [released, setReleased] = useState<CustomCableRequestDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setError(null);
    try {
      const res = await listCustomCableWorkbench(jwtToken, 'technical_office');
      setRows(res.requests);
    } catch (e) {
      setError((e as Error).message);
      setRows([]);
    }
    try {
      const all = await listCustomCableWorkbench(jwtToken, 'all');
      setReleased(all.requests.filter((r) => r.approvedAt));
    } catch {
      setReleased([]);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const mine = useMemo(
    () =>
      (rows || [])
        .filter((r) => (isSupervisor ? true : r.holderUserId === me || r.state === 'SUBMITTED_TO_TO'))
        .filter((r) => ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'RETURNED_TO_TO', 'CABLE_CREATED'].includes(r.state))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
    [rows, me, isSupervisor]
  );
  const assigned = mine.filter((r) => r.holderUserId === me && r.state === 'TO_IN_REVIEW');
  const overDay = mine.filter((r) => now - new Date(r.updatedAt).getTime() > DAY);
  const waiting = mine.filter((r) => r.state === 'CABLE_CREATED');
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const releasedMonth = released.filter((r) => new Date(r.approvedAt!).getTime() >= monthStart);
  const recent = [...released].sort((a, b) => (b.approvedAt || '').localeCompare(a.approvedAt || '')).slice(0, 4);
  const lastDesign = assigned[0];

  const kpis = [
    { label: 'Assigned to me', value: assigned.length, bar: '#0050a2' },
    { label: 'Over 1 day in stage', value: overDay.length, bar: '#c62828' },
    { label: 'Waiting for approval', value: waiting.length, bar: '#f05335' },
    { label: 'Released this month', value: releasedMonth.length, bar: '#99b9da' },
  ];

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-white border border-[#ccdcec] px-[22px] py-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] tracking-[0.12em] text-[#3373b5]">TECHNICAL OFFICE · {(currentUser?.fullName || '').toUpperCase()}</p>
          <h2 className="eq-h1">My work</h2>
          <p className="text-[14px]">Your tickets, oldest first. Pick one and the right tool opens.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="eq-btn2" onClick={() => onOpen('custom_cables')}>Team board</button>
          <button type="button" className="eq-btn" disabled={!lastDesign} onClick={() => lastDesign && onOpen('design', lastDesign.id)}>Continue last design</button>
        </div>
      </section>
      {error ? <div role="alert" className="border border-[#f05335] bg-[#fdeeea] px-3 py-2 text-[14px]">{error}</div> : null}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white border border-[#ccdcec] px-4 py-3" style={{ borderTop: `3px solid ${k.bar}` }}>
            <div className="text-[13px] text-[#3373b5]">{k.label}</div>
            <div className="text-[28px] tabular-nums text-[#002f60]">{rows ? k.value : '—'}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
        <section className="eq-card p-0">
          <header className="flex items-center justify-between px-4 py-3 border-b border-[#ccdcec]">
            <h3 className="eq-h2">My queue</h3>
            <span className="flex items-center gap-2 text-[13px] text-[#3373b5]">
              Sorted by age
              <button type="button" className="eq-btn3" onClick={() => void load()} aria-label="Refresh"><RefreshCw size={14} /></button>
            </span>
          </header>
          {rows === null ? (
            <p className="eq-muted p-4">Loading…</p>
          ) : mine.length === 0 ? (
            <p className="eq-muted p-4">Nothing waiting for you. New tickets appear here when the manager assigns them.</p>
          ) : (
            <ul>
              {mine.map((r) => {
                const a = age(r.updatedAt, now);
                const step = nextStep(r, me);
                const late = a.hours >= 24;
                return (
                  <li key={r.id} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#ccdcec] ${late ? 'bg-[#fdeeea]' : ''}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{r.requestNumber}</span>
                        <span className="eq-chip bg-[#eef4fa] text-[#002f60]">{r.inquiryNumber ? 'Inquiry line' : 'Direct'}</span>
                        <span className="eq-chip bg-[#eef4fa] text-[#0050a2]">{STATE_LABEL[r.state] || r.state}</span>
                        <span className={`tabular-nums text-[13px] ${late ? 'text-[#c62828]' : 'text-[#3373b5]'}`}>{a.text}</span>
                      </div>
                      <div className="text-[14px]">{r.description}</div>
                      <div className="text-[13px] text-[#3373b5]">{r.customerName || 'Customer'} · {step.text}</div>
                    </div>
                    <button type="button" className={step.target === 'design' ? 'eq-btn' : 'eq-btn2'} onClick={() => onOpen(step.target, r.id)}>{step.action}</button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside className="flex flex-col gap-3">
          <section className="eq-card p-4">
            <h3 className="eq-h2 mb-2">Today</h3>
            <ul className="text-[14px] flex flex-col gap-1">
              <li>{assigned.filter((r) => r.createdMaterialNumber).length} design(s) to send for approval</li>
              <li>{mine.filter((r) => r.state === 'RETURNED_TO_TO').length} returned ticket(s) to rework</li>
              <li>{mine.filter((r) => r.state === 'SUBMITTED_TO_TO').length} new ticket(s) not yet taken</li>
            </ul>
          </section>
          <section className="eq-card p-4">
            <h3 className="eq-h2 mb-2">Recently released</h3>
            {recent.length === 0 ? (
              <p className="eq-muted">No released cables yet.</p>
            ) : (
              <ul className="flex flex-col">
                {recent.map((r) => (
                  <li key={r.id} className="py-1.5 border-b border-[#ccdcec] last:border-0">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold tabular-nums">{r.createdMaterialNumber || '—'}</span>
                      <span className="text-[13px] text-[#3373b5]">{r.approvedAt ? new Date(r.approvedAt).toLocaleDateString() : ''}</span>
                    </div>
                    <div className="text-[13px] text-[#3373b5] truncate">{r.description} · {r.requestNumber}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="eq-card p-4">
            <h3 className="eq-h2 mb-2">Tools</h3>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="eq-btn2" onClick={() => onOpen('design', lastDesign?.id)}>Design workbench</button>
              <button type="button" className="eq-btn2" onClick={() => onOpen('release')}>Approval &amp; release</button>
              <button type="button" className="eq-btn2 col-span-2" onClick={() => onOpen('custom_cables')}>All custom cables</button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
