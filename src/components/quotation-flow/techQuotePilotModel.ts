import { REGION_LABEL, type QuotationMarketRegion } from '../../domain/quotationFlow';
import type { FlowAction, FlowToStatus, QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { TECH_QUOTE_ACTIONS, groupDecisions, type DecisionGroups } from './TechQuoteHelpers';

/**
 * R13-11: the pure rules of the pilot Technical Office quotation screen. Nothing here decides what a user may do:
 * the server's availableActions say that (and the server refuses the rest); this only orders and names what it allowed.
 */

export type PilotTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical';

/** The five pilot tabs, in order. */
export const PILOT_TABS = ['cables', 'files', 'container', 'chat', 'history'] as const;
export type PilotTab = (typeof PILOT_TABS)[number];
export const isPilotTab = (id: string): id is PilotTab => (PILOT_TABS as readonly string[]).includes(id);

/**
 * One action bar: the next allowed step is the primary button (Take, then Resume, then Release); when none of those
 * is open to the user, the first other allowed step in the Technical Office's own order is promoted instead, so a
 * screen with anything open to the user always has one clear next step. The other allowed steps are secondary,
 * Reject stays on its own, and a step the server did not list is not here at all.
 */
export function pilotActionGroups(available: FlowAction[]): DecisionGroups {
  const grouped = groupDecisions(available);
  if (grouped.primary || grouped.secondary.length === 0) return grouped;
  const [next, ...rest] = TECH_QUOTE_ACTIONS.filter((a) => grouped.secondary.includes(a));
  return { primary: next ?? null, secondary: rest, reject: grouped.reject };
}

/** Grey in the box, blue in progress, amber on hold or returned, green released, red rejected. */
export function pilotStatusTone(toStatus: FlowToStatus | string): PilotTone {
  if (toStatus === 'RELEASED') return 'success';
  if (toStatus === 'REJECTED') return 'critical';
  if (toStatus === 'RETURNED_TO_SALES' || toStatus === 'ON_HOLD') return 'warning';
  if (toStatus === 'IN_PROGRESS') return 'info';
  return 'neutral';
}

/** Local / Export Europe / Export Africa, as the server's classification names it; "Not classified" when there is none. */
export function classificationLabel(detail: Pick<QuotationFlowDetail, 'marketRegion' | 'marketRegionLabel'>): string {
  if (detail.marketRegionLabel) return detail.marketRegionLabel;
  if (detail.marketRegion) return REGION_LABEL[detail.marketRegion as QuotationMarketRegion] ?? 'Not classified';
  return 'Not classified';
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long the quotation has been in its current stage: "just now", "12 min", "5 h 20 min", "2 days 4 h". "—" without a start time. */
export function timeInStageText(stageEnteredAt: string | null | undefined, now: Date): string {
  if (!stageEnteredAt) return '—';
  const start = new Date(stageEnteredAt).getTime();
  if (!Number.isFinite(start)) return '—';
  const ms = Math.max(0, now.getTime() - start);
  if (ms < MINUTE) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) {
    const h = Math.floor(ms / HOUR);
    const m = Math.floor((ms % HOUR) / MINUTE);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / HOUR);
  return `${d} ${d === 1 ? 'day' : 'days'}${h ? ` ${h} h` : ''}`;
}
