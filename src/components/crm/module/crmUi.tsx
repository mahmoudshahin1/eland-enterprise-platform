import React from 'react';
import type { CrmStage } from '../../../domain/crmDomain';
import type { BadgeTone } from '../../ui';

/** What only the CRM has: money in thousands, its dates, the words and tones of its states, and bars that carry money. */
export const money = (v: number | null | undefined, currency = 'USD') =>
  v == null ? '—' : `${currency} ${Math.round(v).toLocaleString()}`;
export const moneyK = (v: number | null | undefined) => (v == null ? '—' : `USD ${Math.round(v / 1000).toLocaleString()}k`);
export const day = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const dayTime = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** A stored state in plain words: "TENDER_OPEN" reads "Tender open". */
export const words = (code: string) => {
  const s = code.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const STAGES: CrmStage[] = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION', 'WON', 'LOST'];

export const STAGE_TONE: Record<string, BadgeTone> = {
  QUALIFYING: 'neutral',
  TECHNICAL_REVIEW: 'info',
  QUOTING: 'info',
  NEGOTIATION: 'warning',
  WON: 'success',
  LOST: 'neutral',
};

/** The customer's credit (the status Finance's figures give): red past the limit or past due, amber close to it. */
export const CREDIT_TONE: Record<string, BadgeTone> = {
  OK: 'success',
  NEAR_LIMIT: 'near',
  OVER_LIMIT: 'late',
  OVERDUE: 'late',
  UNKNOWN: 'neutral',
};

/** Red past its date, amber on the day itself, nothing for a date still ahead. */
export function dueTone(dueAt: string | null | undefined, now = new Date()): BadgeTone | null {
  if (!dueAt) return null;
  const due = new Date(dueAt);
  // The day first, as the server counts "Overdue": an activity logged with a date only stands at midnight.
  if (due.toDateString() === now.toDateString()) return 'near';
  return due.getTime() < now.getTime() ? 'late' : null;
}

/** A table that stands inside a card: the card already draws the frame. */
export const TABLE_IN_CARD = 'mt-3 !border-0 !shadow-none';
/** Key facts in a narrow card: two columns at most, whatever the screen is. */
export const NARROW_FACTS = '[&>dl]:!grid-cols-1 min-[420px]:[&>dl]:!grid-cols-2';

const BAR_COLOUR = { brand: 'bg-brand-500', won: 'bg-success-500' } as const;

/** A thin bar that shows a share; the figure always stands beside it in words. */
export function Bar({ pct, colour = 'brand' }: { pct: number; colour?: keyof typeof BAR_COLOUR }) {
  return (
    <span className="block h-2 w-full overflow-hidden rounded-[5px] bg-brand-50" aria-hidden>
      <span className={`block h-2 rounded-[5px] ${BAR_COLOUR[colour]}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  );
}

export interface MoneyBarRow {
  key: string;
  label: React.ReactNode;
  value: number;
  /** What stands at the end of the line; the value in thousands when it is left out. */
  text?: React.ReactNode;
  onPick?: () => void;
}

/** The shape of the shared BarList, for amounts of money: the shared one writes plain counts. */
export function MoneyBars({ rows }: { rows: MoneyBarRow[] }) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => {
        const body = (
          <>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 font-medium text-ink">{r.label}</span>
              <span className="font-semibold tabular-nums text-ink">{r.text ?? moneyK(r.value)}</span>
            </span>
            <span className="mt-1.5 block">
              <Bar pct={(100 * r.value) / top} />
            </span>
          </>
        );
        return (
          <li key={r.key} className="text-[14px]">
            {r.onPick ? (
              <button type="button" onClick={r.onPick} className="block w-full rounded-field text-start hover:text-brand-500">
                {body}
              </button>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}
