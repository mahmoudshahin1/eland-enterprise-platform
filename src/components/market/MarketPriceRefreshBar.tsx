import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../ui/Button';
import { failureLine, lastUpdatedLine, scheduleLine, type MarketPriceKind } from '../../domain/market/marketPriceStatus';
import { useMarketPriceStatus, type MarketRefreshOutcome } from './useMarketPriceStatus';

export interface MarketPriceRefreshBarProps {
  kind: MarketPriceKind;
  token: string | null;
  /** Called after a refresh made a new draft, so the screen reloads its list. */
  onRefreshed?: () => void | Promise<void>;
}

const OUTCOME_TONE: Record<MarketRefreshOutcome['outcome'], string> = {
  CREATED: 'text-emerald-700',
  UNCHANGED: 'text-slate-600',
  FAILED: 'text-red-700',
  BUSY: 'text-amber-700',
};

/**
 * The market source of a price screen: the date and source of the last fetched prices, a failed fetch said plainly
 * (nothing is changed; fetched prices are drafts until approved), when the prices are fetched on their own, and "Refresh from market" for the people
 * who may manage these prices (the server checks it too).
 */
export const MarketPriceRefreshBar: React.FC<MarketPriceRefreshBarProps> = ({ kind, token, onRefreshed }) => {
  const { view, error, refreshing, outcome, refresh } = useMarketPriceStatus(kind, token, onRefreshed);
  if (!view) {
    return error ? (
      <p className="text-xs text-slate-500" data-testid={`market-price-${kind}-unavailable`}>
        {error}
      </p>
    ) : null;
  }
  const failure = failureLine(kind, view.status);
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border border-slate-200 bg-slate-50 px-3 py-2 text-xs" data-testid={`market-price-${kind}`}>
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold text-slate-800" data-testid={`market-price-${kind}-last-updated`}>
          {lastUpdatedLine(kind, view.status)}
        </p>
        {failure && (
          <p className="text-red-700" role="alert" data-testid={`market-price-${kind}-failure`}>
            {failure}
          </p>
        )}
        <p className="text-slate-500">{scheduleLine(kind, view.schedule)}</p>
        {outcome && (
          <p className={OUTCOME_TONE[outcome.outcome]} role="status" data-testid={`market-price-${kind}-outcome`}>
            {outcome.message}
          </p>
        )}
      </div>
      {view.canRefresh && (
        <Button variant="secondary" size="sm" leadingIcon={RefreshCw} disabled={refreshing} onClick={() => void refresh()} data-testid={`market-price-${kind}-refresh`}>
          {refreshing ? 'Fetching…' : 'Refresh from market'}
        </Button>
      )}
    </div>
  );
};
