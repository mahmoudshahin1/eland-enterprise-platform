import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { excludeTestCablesWhere } from '../domain/catalogTestCableExclusion';
import { catalogVisibilityWhere } from '../domain/cableVisibility';
import { cableSearchWhere, customerCatalogWhere } from './masterDataRepository';

const has = (where: { AND?: unknown }, fragment: unknown) =>
  ((where.AND as unknown[]) || []).some((c) => JSON.stringify(c) === JSON.stringify(fragment));

describe('Products and configurator share one catalog definition', () => {
  const ids = ['cust-1'];

  it('both apply the same shared test-cable exclusion', () => {
    assert.ok(has(customerCatalogWhere({ customerMasterIds: ids }), excludeTestCablesWhere()));
    assert.ok(has(cableSearchWhere({ excludeTestCables: true, customerMasterIds: ids }), excludeTestCablesWhere()));
  });

  it('both apply the same customer visibility (GLOBAL + own CUSTOMER_ONLY)', () => {
    const visibility = catalogVisibilityWhere(ids);
    assert.ok(has(customerCatalogWhere({ customerMasterIds: ids }), visibility));
    assert.ok(has(cableSearchWhere({ excludeTestCables: true, customerMasterIds: ids }), visibility));
  });

  it('without a customer scope the Products catalog stays GLOBAL-only', () => {
    assert.ok(has(customerCatalogWhere({}), { visibilityScope: 'GLOBAL' }));
  });
});
