/**
 * Market prices on the screens: the last fetch (date, source, failure) and "Refresh from market".
 *   GET  /api/market-prices/status?kind=FX|LME   who may view the exchange rates (FX) or the LME imports (LME)
 *   POST /api/market-prices/refresh {kind}       who may already manage them: FX = manage exchange rates,
 *                                                LME = manage costing configuration (the LME import screen's rule)
 * The refresh saves drafts only (marketPriceService.ts); approving them stays with the usual approvers.
 */
import { Router, type Request, type Response } from 'express';
import { DomainError } from '../../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from '../auth';
import {
  assertCanManageCostingConfiguration,
  assertCanManageExchangeRates,
  assertCanViewCostingFormulas,
  assertCanViewMasterDataCatalog,
} from '../rbac';
import { MARKET_SOURCE_NAMES, type MarketKindStatus, type MarketPriceKind, type MarketPriceStatus } from '../../domain/market/marketPriceStatus';
import { marketScheduleSettings, type MarketScheduleSettings } from './marketPriceJobs';
import { refreshMarketPrices, type MarketRefreshResult } from './marketPriceService';
import { prismaMarketPriceStore } from './marketPriceStore';

export interface MarketPriceRouteDeps {
  resolveActor: (authorization?: string) => Promise<RequestActor>;
  readStatus: () => Promise<MarketPriceStatus>;
  refresh: (kind: MarketPriceKind, actor: RequestActor) => Promise<MarketRefreshResult>;
  settings: () => MarketScheduleSettings;
}

export interface MarketPriceStatusView {
  kind: MarketPriceKind;
  source: string;
  status: MarketKindStatus;
  canRefresh: boolean;
  schedule: MarketScheduleSettings;
}

const parseKind = (v: unknown): MarketPriceKind | null => (v === 'FX' || v === 'LME' ? v : null);

/** Who may see the market status of a kind: the people who may view those prices (never a customer). */
export function assertCanViewMarketPrices(kind: MarketPriceKind, actor: RequestActor): void {
  if (actor.userType === 'customer') throw new DomainError('UNAUTHORIZED', 'Customer users cannot view market price fetches.');
  if (kind === 'FX') assertCanViewCostingFormulas(actor);
  else assertCanViewMasterDataCatalog(actor);
}

/** Who may refresh a kind from the market: the people who already manage those prices. */
export function assertCanRefreshMarketPrices(kind: MarketPriceKind, actor: RequestActor): void {
  if (actor.userType === 'customer') throw new DomainError('UNAUTHORIZED', 'Customer users cannot refresh market prices.');
  if (kind === 'FX') assertCanManageExchangeRates(actor);
  else assertCanManageCostingConfiguration(actor);
}

const KINDS: MarketPriceKind[] = ['FX', 'LME'];

/**
 * The rights check that runs before the request's kind is read: the caller must pass `check` for at least one kind,
 * so a caller without the rights is refused (401/403) whatever kind they send, and only an allowed caller learns
 * that the kind is wrong (400).
 */
function assertForSomeKind(check: (kind: MarketPriceKind, actor: RequestActor) => void, actor: RequestActor): void {
  let last: unknown;
  for (const kind of KINDS) {
    try {
      check(kind, actor);
      return;
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

function canRefresh(kind: MarketPriceKind, actor: RequestActor): boolean {
  try {
    assertCanRefreshMarketPrices(kind, actor);
    return true;
  } catch {
    return false;
  }
}

function signedIn(actor: RequestActor): boolean {
  return Boolean(actor.id || actor.email || actor.name);
}

function fail(res: Response, actor: RequestActor | null, err: unknown) {
  if (err instanceof DomainError) {
    const status = actor && signedIn(actor) ? 403 : 401;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: err instanceof Error ? err.message : 'Request failed.', code: 'INTERNAL' });
}

const defaultDeps: MarketPriceRouteDeps = {
  resolveActor: resolveRequestActor,
  readStatus: () => prismaMarketPriceStore.readStatus(),
  refresh: (kind, actor) => refreshMarketPrices(kind, { by: 'user', actor }, { now: () => new Date(), store: prismaMarketPriceStore }),
  settings: () => marketScheduleSettings(),
};

export function createMarketPriceRouter(deps: MarketPriceRouteDeps = defaultDeps): Router {
  const router = Router();

  router.get('/status', async (req: Request, res: Response) => {
    let actor: RequestActor | null = null;
    try {
      actor = await deps.resolveActor(req.headers.authorization);
      const kind = parseKind(req.query.kind);
      // Rights first: a caller without them is refused whatever kind they send.
      if (kind) assertCanViewMarketPrices(kind, actor);
      else assertForSomeKind(assertCanViewMarketPrices, actor);
      if (!kind) return res.status(400).json({ error: 'kind must be FX or LME.', code: 'VALIDATION_FAILED' });
      const status = (await deps.readStatus())[kind];
      const view: MarketPriceStatusView = { kind, source: MARKET_SOURCE_NAMES[kind], status, canRefresh: canRefresh(kind, actor), schedule: deps.settings() };
      return res.json(view);
    } catch (err) {
      return fail(res, actor, err);
    }
  });

  router.post('/refresh', async (req: Request, res: Response) => {
    let actor: RequestActor | null = null;
    try {
      actor = await deps.resolveActor(req.headers.authorization);
      const kind = parseKind((req.body as { kind?: unknown } | undefined)?.kind);
      // Rights first: a caller without them is refused whatever kind they send.
      if (kind) assertCanRefreshMarketPrices(kind, actor);
      else assertForSomeKind(assertCanRefreshMarketPrices, actor);
      if (!kind) return res.status(400).json({ error: 'kind must be FX or LME.', code: 'VALIDATION_FAILED' });
      const result = await deps.refresh(kind, actor);
      // A fetch that failed is still an answer (the screen shows why); a run already going on is a conflict.
      return res.status(result.outcome === 'BUSY' ? 409 : 200).json(result);
    } catch (err) {
      return fail(res, actor, err);
    }
  });

  return router;
}

export const marketPriceRouter = createMarketPriceRouter();
