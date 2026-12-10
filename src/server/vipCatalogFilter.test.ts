import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { searchCables, listCables } from './masterDataRepository';

describe('VIP Catalog 04B9 Test Cable Exclusion Filter', () => {
  it('excludes 04B9- test cables when vip: true is requested', async () => {
    const vipResult = await searchCables({ vip: true, pageSize: 100 });
    const has04B9 = vipResult.cables.some(
      (c) =>
        (c.cableCode && c.cableCode.startsWith('04B9-')) ||
        (c.description && c.description.includes('04B9'))
    );
    assert.equal(has04B9, false, 'VIP catalog query must NOT return any 04B9 test cables');
  });

  it('excludes 04B9- in listCables({ vip: true })', async () => {
    const vipCables = await listCables({ vip: true });
    const has04B9 = vipCables.some(
      (c) =>
        (c.cableCode && c.cableCode.startsWith('04B9-')) ||
        (c.description && c.description.includes('04B9'))
    );
    assert.equal(has04B9, false, 'listCables({ vip: true }) must NOT return any 04B9 test cables');
  });
});
