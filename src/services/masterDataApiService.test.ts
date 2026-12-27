import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { preferPostgresMasterData } from '../platform/masterDataSoT';
import { resolveMasterListPreferringPostgres, updateCableViaApi } from './masterDataApiService';
import { resolveDrumListForSelect } from './drumMasterApiService';
import { computeMasterDataQuality } from './masterDataQualityService';
import {
  CABLE_CATALOG_LOCAL_IS_AUTHORITATIVE,
} from './cableCatalogService';
import { RAW_MATERIAL_LOCAL_IS_AUTHORITATIVE } from './rawMaterialMasterService';
import { BOM_LOCAL_IS_AUTHORITATIVE } from './cableBomService';
import { DRUM_MASTER_LOCAL_IS_AUTHORITATIVE } from './drumMasterService';
import {
  IMPORT_BATCH_LOCAL_IS_AUTHORITATIVE,
} from './importBatchService';

describe('Task 04A master data API preference helpers', () => {
  it('marks local catalog/BOM/RM/Drum/ImportBatch stores as non-authoritative', () => {
    assert.equal(CABLE_CATALOG_LOCAL_IS_AUTHORITATIVE, false);
    assert.equal(BOM_LOCAL_IS_AUTHORITATIVE, false);
    assert.equal(RAW_MATERIAL_LOCAL_IS_AUTHORITATIVE, false);
    assert.equal(DRUM_MASTER_LOCAL_IS_AUTHORITATIVE, false);
    assert.equal(IMPORT_BATCH_LOCAL_IS_AUTHORITATIVE, false);
  });

  it('refuses LS-only Raw Material deactivate after SoT cutover', async () => {
    const { deactivateRawMaterial } = await import('./rawMaterialMasterService');
    assert.throws(() => deactivateRawMaterial('X'), /NON_AUTHORITATIVE_MIRROR|PostgreSQL/);
  });

  it('refuses LS-only Cable catalog save after 04B-6 remediation', async () => {
    const { saveCableCatalog } = await import('./cableCatalogService');
    assert.throws(
      () => saveCableCatalog([{ id: 'x', cableCode: '1', itemCode: 'i', customerCode: 'c', description: 'd' } as any]),
      /NON_AUTHORITATIVE_MIRROR|PostgreSQL/
    );
  });

  it('resolveMasterListPreferringPostgres: empty PG wins over stale LS', () => {
    const stale = [{ id: 'ls', cableCode: 'STALE' }];
    const resolved = resolveMasterListPreferringPostgres({ ok: true, data: [] as typeof stale }, stale);
    assert.equal(resolved.source, 'POSTGRESQL');
    assert.equal(resolved.authoritative, true);
    assert.deepEqual(resolved.data, []);
  });

  it('resolveMasterListPreferringPostgres: PG failure is non-authoritative LS', () => {
    const ls = [{ id: 'ls', cableCode: 'OFFLINE' }];
    const resolved = resolveMasterListPreferringPostgres({ ok: false, error: '503' }, ls);
    assert.equal(resolved.source, 'LOCALSTORAGE_FALLBACK');
    assert.equal(resolved.authoritative, false);
  });

  it('resolveDrumListForSelect: empty PG active list is not replaced by LS', () => {
    const resolved = resolveDrumListForSelect({ ok: true, data: [] });
    assert.equal(resolved.source, 'POSTGRESQL');
    assert.equal(resolved.authoritative, true);
    assert.deepEqual(resolved.data, []);
  });

  it('quality without snapshot is explicitly non-authoritative fallback', () => {
    const result = computeMasterDataQuality();
    assert.equal(result.source, 'LOCALSTORAGE_FALLBACK');
    assert.equal(result.authoritative, false);
    assert.ok(result.kpi);
  });

  it('quality with PG snapshot is authoritative', () => {
    const result = computeMasterDataQuality({
      cables: [],
      boms: [],
      drums: [],
      rawMaterials: [],
    });
    assert.equal(result.source, 'POSTGRESQL_SNAPSHOT');
    assert.equal(result.authoritative, true);
    assert.equal(result.kpi.totalCables, 0);
  });

  it('preferPostgresMasterData exposes authoritative flag for callers', () => {
    const a = preferPostgresMasterData({ ok: true, data: [1] }, [9]);
    const b = preferPostgresMasterData({ ok: false }, [9]);
    assert.equal(a.authoritative, true);
    assert.equal(b.authoritative, false);
  });

  it("an edit of a cable sends the cable's last change as it was read, so the server can refuse to undo a later one", async () => {
    const real = globalThis.fetch;
    const sent: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      sent.push(JSON.parse(init?.body ?? '{}'));
      return new Response(JSON.stringify({ error: 'Cable A changed after you opened it.', code: 'CONFLICT' }), { status: 409 });
    }) as typeof fetch;
    try {
      const r = await updateCableViaApi('A', { description: 'x', updatedAt: '2026-12-26T08:00:00.000Z' });
      assert.deepEqual([sent[0].updatedAt, r.ok, r.ok === false && r.error], ['2026-12-26T08:00:00.000Z', false, 'Cable A changed after you opened it.']);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('local copy of Master Data: the same rows again announce nothing', () => {
  it('saveCableBoms dispatches once: the Master Data page reloads on this event', async () => {
    const { saveCableBoms } = await import('./cableBomService');
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, localStorage: g.localStorage };
    const store = new Map<string, string>();
    let announced = 0;
    g.window = { dispatchEvent: () => ((announced += 1), true) };
    g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    try {
      const boms = [{ id: 'b1' }] as any;
      saveCableBoms(boms, { mirrorAfterPgSuccess: true });
      saveCableBoms(boms, { mirrorAfterPgSuccess: true });
      assert.equal(announced, 1);
      saveCableBoms([{ id: 'b2' }] as any, { mirrorAfterPgSuccess: true });
      assert.equal(announced, 2);
    } finally {
      g.window = saved.window;
      g.localStorage = saved.localStorage;
    }
  });
});

describe('Data Quality: metals are priced from the market', () => {
  it('asks for a price of a compound, not of copper or aluminium', () => {
    const rm = (rawMaterialCode: string, extra: Record<string, unknown>) =>
      ({ rawMaterialCode, price: null, priceStatus: 'PRICE_NOT_CONFIGURED', metalType: 'NONE', pricingCategory: 'STANDARD_RAW_MATERIAL', ...extra }) as any;
    const report = computeMasterDataQuality({
      cables: [],
      boms: [],
      drums: [],
      rawMaterials: [
        rm('CU', { metalType: 'COPPER' }),
        rm('AL', { pricingCategory: 'MARKET_METAL_ALUMINIUM' }),
        rm('PVC', {}),
      ],
    });
    assert.deepEqual(report.issues.filter((i) => i.domain === 'RawMaterial').map((i) => i.key), ['PVC']);
  });
});
