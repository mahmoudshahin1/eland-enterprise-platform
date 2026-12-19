import { useCallback, useEffect, useState } from 'react';
import type { MarketKindStatus, MarketPriceKind, MarketRunOutcome } from '../../domain/market/marketPriceStatus';

/** What GET /api/market-prices/status answers (marketPriceRoutes.ts). */
export interface MarketPriceStatusView {
  kind: MarketPriceKind;
  source: string;
  status: MarketKindStatus;
  canRefresh: boolean;
  schedule: { enabled: boolean; fxHour: number; lmeHour: number; fxUntilHour?: number };
}

/** What POST /api/market-prices/refresh answers. */
export interface MarketRefreshOutcome {
  outcome: MarketRunOutcome | 'BUSY';
  message: string;
}

async function call(token: string | null, path: string, init?: RequestInit): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { error: text };
  }
  return { ok: res.ok, body };
}

/** The market fetch status of one kind, and "Refresh from market" (one data hook for the bar). */
export function useMarketPriceStatus(kind: MarketPriceKind, token: string | null, onRefreshed?: () => void | Promise<void>) {
  const [view, setView] = useState<MarketPriceStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [outcome, setOutcome] = useState<MarketRefreshOutcome | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const r = await call(token, `/api/market-prices/status?kind=${kind}`).catch(() => null);
    if (!r) {
      setError('The market price status could not be loaded.');
      return;
    }
    if (!r.ok) {
      setError(String(r.body.error || 'The market price status could not be loaded.'));
      return;
    }
    setError(null);
    setView(r.body as unknown as MarketPriceStatusView);
  }, [kind, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    if (!token || refreshing) return;
    setRefreshing(true);
    setOutcome(null);
    try {
      const r = await call(token, '/api/market-prices/refresh', { method: 'POST', body: JSON.stringify({ kind }) });
      if (r.body.outcome) setOutcome({ outcome: r.body.outcome as MarketRefreshOutcome['outcome'], message: String(r.body.message || '') });
      else setOutcome({ outcome: 'FAILED', message: String(r.body.error || 'Refresh from market failed.') });
      await load();
      if (r.body.outcome === 'CREATED') await onRefreshed?.();
    } catch {
      setOutcome({ outcome: 'FAILED', message: 'Refresh from market failed: the server could not be reached.' });
    } finally {
      setRefreshing(false);
    }
  }, [kind, token, refreshing, load, onRefreshed]);

  return { view, error, refreshing, outcome, refresh };
}
