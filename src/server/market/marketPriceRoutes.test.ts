/**
 * Market price routes, on a local Express app with the real role checks (rbac.ts) and an injected status and refresh:
 * who may see the last fetch, who may press "Refresh from market" (only who already manages those prices), and what
 * the answers are. No database and no network.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createMarketPriceRouter } from './marketPriceRoutes';
import type { RequestActor } from '../auth';
import { emptyKindStatus, type MarketPriceKind } from '../../domain/market/marketPriceStatus';
import type { MarketRefreshResult } from './marketPriceService';

const VIEW = ['COSTING:FORMULA:VIEW', 'COSTING:CONFIGURATION:VIEW'];
const ACTORS: Record<string, RequestActor> = {
  costing: {
    id: 'u-cost',
    name: 'Cara Costing',
    role: 'COSTING_USER',
    roles: ['COSTING_USER'],
    permissionCodes: [...VIEW, 'COSTING:EXCHANGE_RATE:CREATE', 'COSTING:CONFIGURATION:CREATE', 'CABLE:CABLE_MASTER:VIEW'],
  },
  // Views costing prices, may not manage them.
  viewer: { id: 'u-view', name: 'Vera Viewer', role: 'COSTING_USER', roles: ['COSTING_USER'], permissionCodes: [...VIEW, 'CABLE:CABLE_MASTER:VIEW'] },
  // Manages exchange rates only.
  fxOnly: { id: 'u-fx', name: 'Fay Finance', role: 'COSTING_USER', roles: ['COSTING_USER'], permissionCodes: [...VIEW, 'COSTING:EXCHANGE_RATE:UPDATE', 'CABLE:CABLE_MASTER:VIEW'] },
  sales: { id: 'u-sales', name: 'Sam Sales', role: 'SALES_REPRESENTATIVE', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotation: true } },
  customer: { id: 'u-cust', name: 'Cust', userType: 'customer', role: 'CUSTOMER', roles: ['CUSTOMER'] },
  anonymous: {},
};

const refreshed: Array<{ kind: MarketPriceKind; actor: string }> = [];
let server: Server;
let base = '';

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/market-prices',
    createMarketPriceRouter({
      resolveActor: async (authorization) => ACTORS[String(authorization || '').replace(/^Bearer /, '')] ?? {},
      readStatus: async () => ({
        FX: { ...emptyKindStatus(), lastOutcome: 'UNCHANGED', lastGood: { date: '2026-12-20', values: { USD: 49.6 }, fetchedAt: '2026-12-20T07:00:00Z' } },
        LME: emptyKindStatus(),
      }),
      refresh: async (kind, actor): Promise<MarketRefreshResult> => {
        refreshed.push({ kind, actor: actor.name || '' });
        return { kind, outcome: kind === 'FX' ? 'CREATED' : 'BUSY', message: 'done', date: '2026-12-20', created: [], status: emptyKindStatus() };
      },
      settings: () => ({ enabled: true, fxHour: 9, fxUntilHour: 16, lmeHour: 15 }),
    })
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/market-prices`;
});

after(() => {
  server.close();
});

const get = (who: string, kind: string) => fetch(`${base}/status?kind=${kind}`, { headers: { Authorization: `Bearer ${who}` } });
const post = (who: string, body: unknown) =>
  fetch(`${base}/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${who}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('market price routes', () => {
  it('Costing sees the last fetch and may refresh both kinds', async () => {
    const fx = await get('costing', 'FX');
    assert.equal(fx.status, 200);
    const body = (await fx.json()) as Record<string, unknown>;
    assert.equal(body.kind, 'FX');
    assert.equal(body.source, 'Central Bank of Egypt');
    assert.equal(body.canRefresh, true);
    assert.deepEqual(body.schedule, { enabled: true, fxHour: 9, fxUntilHour: 16, lmeHour: 15 });
    assert.equal((body.status as { lastGood: { date: string } }).lastGood.date, '2026-12-20');
    assert.equal(((await (await get('costing', 'LME')).json()) as { canRefresh: boolean }).canRefresh, true);

    refreshed.length = 0;
    const r = await post('costing', { kind: 'FX' });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { outcome: string }).outcome, 'CREATED');
    assert.deepEqual(refreshed, [{ kind: 'FX', actor: 'Cara Costing' }]);
    const busy = await post('costing', { kind: 'LME' });
    assert.equal(busy.status, 409, 'a run already going on is a conflict');
  });

  it('a viewer sees the status without the button and is refused the refresh (server check)', async () => {
    const fx = (await (await get('viewer', 'FX')).json()) as { canRefresh: boolean };
    assert.equal(fx.canRefresh, false);
    refreshed.length = 0;
    const r = await post('viewer', { kind: 'FX' });
    assert.equal(r.status, 403);
    assert.match(((await r.json()) as { error: string }).error, /not authorized to manage exchange rates/);
    assert.equal((await post('viewer', { kind: 'LME' })).status, 403);
    assert.deepEqual(refreshed, [], 'nothing fetched');
  });

  it('managing exchange rates allows the FX refresh only', async () => {
    assert.equal(((await (await get('fxOnly', 'FX')).json()) as { canRefresh: boolean }).canRefresh, true);
    assert.equal(((await (await get('fxOnly', 'LME')).json()) as { canRefresh: boolean }).canRefresh, false);
    assert.equal((await post('fxOnly', { kind: 'FX' })).status, 200);
    assert.equal((await post('fxOnly', { kind: 'LME' })).status, 403);
  });

  it('Sales, customers and anonymous callers are refused', async () => {
    assert.equal((await get('sales', 'FX')).status, 403);
    assert.equal((await post('sales', { kind: 'FX' })).status, 403);
    assert.equal((await get('customer', 'LME')).status, 403, 'a customer does not see market fetches');
    assert.equal((await post('customer', { kind: 'LME' })).status, 403);
    assert.equal((await get('anonymous', 'FX')).status, 401);
    assert.equal((await post('anonymous', { kind: 'FX' })).status, 401);
  });

  it('a kind other than FX or LME is refused', async () => {
    assert.equal((await get('costing', 'GOLD')).status, 400);
    assert.equal((await post('costing', {})).status, 400);
  });

  it('the rights check runs before the kind is validated', async () => {
    // Callers without the rights are refused whatever kind they send (they do not learn the kind is wrong).
    assert.equal((await get('customer', 'GOLD')).status, 403);
    assert.equal((await get('anonymous', 'GOLD')).status, 401);
    refreshed.length = 0;
    assert.equal((await post('sales', { kind: 'GOLD' })).status, 403);
    assert.equal((await post('viewer', {})).status, 403, 'a viewer may refresh no kind, so a bad kind is a 403');
    assert.equal((await post('customer', {})).status, 403);
    assert.equal((await post('anonymous', { kind: 'GOLD' })).status, 401);
    assert.deepEqual(refreshed, [], 'nothing fetched');
    // A caller with rights on one kind still gets the plain 400 for a bad kind.
    assert.equal((await post('fxOnly', { kind: 'GOLD' })).status, 400);
    assert.equal((await get('viewer', 'GOLD')).status, 400);
  });
});
