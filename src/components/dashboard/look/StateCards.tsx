import React from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { DASHBOARD_STATES, DASHBOARD_STATE_LABEL, type DashboardState } from '../../../domain/dashboardStates';
import type { StateCounts } from '../../../services/dashboardStatesApiService';

const ICON: Record<DashboardState, React.ComponentType<{ className?: string }>> = { finished: CheckCircle2, pending: Clock, late: AlertTriangle };

/**
 * Finished, Pending and Late (R13-15). Each has its colour, its word and its icon, so the three stay apart without colour. The numbers
 * are the server's; a card opens the list of exactly what it counts. Before the server answers a card shows a dash, never a number.
 */
export const StateCards: React.FC<{
  counts: StateCounts | null;
  /** How each is counted, in a few words. */
  how: Record<DashboardState, string>;
  onOpen: (state: DashboardState) => void;
}> = ({ counts, how, onOpen }) => (
  <div className="grid gap-3 sm:grid-cols-3" data-testid="state-cards">
    {DASHBOARD_STATES.map((state) => {
      const Icon = ICON[state];
      const count = counts ? counts[state] : null;
      return (
        <button
          key={state}
          type="button"
          className={`dl-state dl-${state}`}
          onClick={() => onOpen(state)}
          aria-label={`${DASHBOARD_STATE_LABEL[state]}: ${count ?? 'not loaded'}. ${how[state]}. Show the list`}
          data-testid={`state-card-${state}`}
        >
          <span className="dl-state-word">
            <Icon className="h-4 w-4" aria-hidden /> {DASHBOARD_STATE_LABEL[state]}
          </span>
          <span className="dl-state-count block" data-testid={`state-count-${state}`}>{count ?? '—'}</span>
          <span className="dl-state-how block">{how[state]}</span>
        </button>
      );
    })}
  </div>
);
