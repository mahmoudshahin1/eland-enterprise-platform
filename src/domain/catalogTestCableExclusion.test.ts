import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  excludeTestCablesWhere,
  isTestCableMaterialNumber,
} from './catalogTestCableExclusion';
import { customerCatalogWhere } from '../server/masterDataRepository';

describe('Gate B — 04B9 test cables excluded from customer catalog', () => {
  it('recognises test material numbers only', () => {
    assert.equal(isTestCableMaterialNumber('04B9-CABLE-04B9-1763800000000'), true);
    assert.equal(isTestCableMaterialNumber('04b9-cable-x'), true);
    assert.equal(isTestCableMaterialNumber('10009495'), false);
    assert.equal(isTestCableMaterialNumber('X04B9-'), false);
    assert.equal(isTestCableMaterialNumber(''), false);
    assert.equal(isTestCableMaterialNumber(null), false);
  });

  it('builds one NOT fragment shared by every catalog (no delete, no deactivate)', () => {
    const { NOT } = excludeTestCablesWhere();
    assert.deepEqual(NOT[0], { materialNumber: { startsWith: '04B9-', mode: 'insensitive' } });
    for (const prefix of ['TEST-', 'B46-', 'ACS-', 'CV2-', 'CAT-', 'I3-', 'I4-', 'I10-', 'I13']) {
      assert.ok(
        NOT.some((c) => 'materialNumber' in c && c.materialNumber.startsWith === prefix),
        `missing prefix ${prefix}`
      );
    }
    assert.ok(NOT.some((c) => 'customerCode' in c && c.customerCode === 'CV2-TEST'));
    assert.ok(NOT.some((c) => 'description' in c && c.description.contains === 'test cable'));
  });

  it('customer catalog where always carries the exclusion', () => {
    const where = customerCatalogWhere({} as Parameters<typeof customerCatalogWhere>[0]);
    const and = (where.AND as unknown[]) || [];
    assert.ok(
      and.some((clause) => JSON.stringify(clause) === JSON.stringify(excludeTestCablesWhere())),
      'customerCatalogWhere must include excludeTestCablesWhere()'
    );
  });
});
