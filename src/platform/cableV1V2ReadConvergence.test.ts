import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MasterCableCatalogItem } from '../types';
import {
  preferPostgresMasterData,
} from './masterDataSoT';
import { resolveMasterListPreferringPostgres } from '../services/masterDataApiService';

function cableFixture(
  overrides: Partial<MasterCableCatalogItem> & { cableCode: string }
): MasterCableCatalogItem {
  return {
    id: overrides.id ?? overrides.cableCode,
    itemCode: overrides.itemCode ?? `ITM-${overrides.cableCode}`,
    customerCode: overrides.customerCode ?? 'N2XH',
    code: overrides.code ?? overrides.cableCode,
    description:
      overrides.description ??
      'N2XH 0.6/1 kV 1 Core 16 mm² Copper XLPE Unarmoured LSHF Cable IEC 60502-1',
    voltageClass: overrides.voltageClass ?? 'LV',
    conductor: overrides.conductor ?? 'Copper',
    cores: overrides.cores ?? '1C',
    crossSectionMm2: overrides.crossSectionMm2 ?? 16,
    outerDiameterMm: overrides.outerDiameterMm ?? 12.5,
    approxWeightKgKm: overrides.approxWeightKgKm ?? 268,
    standardPriceUsdPerM: overrides.standardPriceUsdPerM ?? 0,
    ...overrides,
  };
}

const PG_CATALOG: MasterCableCatalogItem[] = [
  cableFixture({ cableCode: '10009487', customerCode: 'N2XH', voltageClass: 'LV' }),
  cableFixture({
    cableCode: '10009488',
    customerCode: 'N2XS2Y',
    description: 'N2XS2Y 6/10 kV 3 Core 95 mm² Copper XLPE SWA PVC Cable IEC 60502-2',
    voltageClass: 'MV',
    cores: '3C',
    crossSectionMm2: 95,
  }),
];

const STALE_LS_CATALOG: MasterCableCatalogItem[] = [
  ...PG_CATALOG,
  cableFixture({
    cableCode: 'STALE-ONLY',
    customerCode: 'GHOST',
    description: 'GHOST stale-only record that must not appear when PG is authoritative',
  }),
];

describe('Task 04B-6A Cable Master V1/V2 read-path convergence', () => {
  it('PG failure resolves to degraded non-authoritative fallback', () => {
    const fallback = resolveMasterListPreferringPostgres(
      { ok: false, error: '503' },
      STALE_LS_CATALOG
    );
    assert.equal(fallback.authoritative, false);
    assert.equal(fallback.source, 'LOCALSTORAGE_FALLBACK');
    assert.equal(fallback.data.length, STALE_LS_CATALOG.length);

    const resolved = preferPostgresMasterData({ ok: true, data: PG_CATALOG }, STALE_LS_CATALOG);
    assert.equal(resolved.authoritative, true);
    assert.equal(resolved.data.some((c) => c.cableCode === 'STALE-ONLY'), false);
  });
});
