import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const source = readFileSync(join(process.cwd(), 'src', 'server', 'commercialCommitmentRepository.ts'), 'utf8');

describe('Sales Order numbering (unified sequence)', () => {
  it('never builds a random SO number in the commercial commitment repository', () => {
    assert.equal(/stampId\(\s*['"]SO['"]\s*\)/.test(source), false, 'stampId(\'SO\') produces random SO numbers');
  });

  it('allocates every EPC sales order number from the SALES_ORDER sequence', () => {
    const allocations = source.match(/salesOrderNumber = await allocateSalesOrderNumber\(actor\)/g) ?? [];
    const creations = source.match(/epcSalesOrder\.create\(/g) ?? [];
    assert.equal(allocations.length, creations.length);
    assert.ok(creations.length >= 3);
  });
});
