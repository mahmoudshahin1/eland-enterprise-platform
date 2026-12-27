import React from 'react';
import { AlertTriangle, Check, Clock } from 'lucide-react';
import { DASHBOARD_STATES, DASHBOARD_STATE_LABEL, type DashboardState } from '../../../domain/dashboardStates';
import type { StateCounts } from '../../../services/dashboardStatesApiService';
import { Picture, type PictureName } from '../../ui/Picture';

const PICTURE: Record<DashboardState, PictureName> = { finished: 'done', pending: 'wait', late: 'late' };
/** The engineer's cards carry a small tinted tile in place of the picture, as their design draws them. */
const TILE: Record<DashboardState, typeof Check> = { finished: Check, pending: Clock, late: AlertTriangle };
const TONE: Record<DashboardState, string> = { finished: 'done', pending: 'info', late: 'late' };

/** One figure as a card that is a button: its picture, its word, its number and a line on how it is counted. */
export const FigureCard: React.FC<{
  picture?: PictureName;
  tile?: React.ReactNode;
  label: string;
  value: React.ReactNode;
  note: string;
  onOpen: () => void;
  tone?: string;
  className?: string;
  ariaLabel?: string;
  testId?: string;
  valueTestId?: string;
}> = ({ picture, tile, label, value, note, onOpen, tone = 'info', className = '', ariaLabel, testId, valueTestId }) => (
  <button type="button" className={`eq-panel eq-lift eq-stat ${className}`.trim()} data-tone={tone} onClick={onOpen} aria-label={ariaLabel} data-testid={testId}>
    <span className="row-span-2">
      {picture ? <Picture name={picture} size={46} /> : tile}
    </span>
    <span className="eq-stat-label">{label}</span>{' '}
    <span className="eq-stat-value" data-testid={valueTestId}>{value}</span>{' '}
    <span className="eq-stat-note">{note}</span>
  </button>
);

/**
 * Finished, Pending and Late (R13-15). Each has its colour, its word and its picture, so the three stay apart without colour. The numbers
 * are the server's; a card opens the list of exactly what it counts. Before the server answers a card shows a dash, never a number.
 */
export const StateCards: React.FC<{
  counts: StateCounts | null;
  /** How each is counted, in a few words. */
  how: Record<DashboardState, string>;
  onOpen: (state: DashboardState) => void;
  /** A figure of the page itself, before the three. */
  lead?: React.ReactNode;
  order?: readonly DashboardState[];
  /** Line icons on tinted tiles instead of the pictures. */
  tiles?: boolean;
}> = ({ counts, how, onOpen, lead, order = DASHBOARD_STATES, tiles }) => (
  <div className={`grid gap-5 ${lead ? 'sm:grid-cols-2 xl:grid-cols-4' : `sm:grid-cols-3 ${tiles ? 'max-sm:grid-cols-2' : ''}`}`} data-testid="state-cards">
    {lead}
    {order.map((state) => {
      const count = counts ? counts[state] : null;
      const Tile = TILE[state];
      return (
        <FigureCard
          key={state}
          picture={tiles ? undefined : PICTURE[state]}
          tile={tiles ? <span className="eq-icotile" data-tone={TONE[state]}><Tile className="h-5 w-5" aria-hidden /></span> : undefined}
          tone={TONE[state]}
          className={`dl-${state}`}
          label={DASHBOARD_STATE_LABEL[state]}
          value={count ?? '—'}
          note={how[state]}
          onOpen={() => onOpen(state)}
          ariaLabel={`${DASHBOARD_STATE_LABEL[state]}: ${count ?? 'not loaded'}. ${how[state]}. Show the list`}
          testId={`state-card-${state}`}
          valueTestId={`state-count-${state}`}
        />
      );
    })}
  </div>
);
