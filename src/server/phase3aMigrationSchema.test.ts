import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fixCostingArabicData } from '../../scripts/fixCostingArabicData';

describe('Phase 3A schema, additive migration & Gate 3C cleanup', () => {
  it('Phase 3A migration SQL is strictly additive with CHECK constraints and ON DELETE RESTRICT', () => {
    const sql = readFileSync(
      'prisma/migrations/20261215073500_phase3a_to_org_delegation_escalation/migration.sql',
      'utf8'
    );
    assert.doesNotMatch(sql, /\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE|DELETE\s+FROM)\b/i);
    assert.match(sql, /UserDelegation_scope_check/);
    assert.match(sql, /UserDelegation_distinct_users_check/);
    assert.match(sql, /UserDelegation_window_check/);
    assert.match(sql, /"isTechnicalOfficeDepartmentHead"\s+BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+false/i);
    assert.match(sql, /ON\s+DELETE\s+RESTRICT/i);
  });

  it('prisma/schema.prisma keeps isTechnicalOfficeDepartmentHead default false and TechnicalClarificationMessage.metadata', () => {
    const schema = readFileSync('prisma/schema.prisma', 'utf8');
    assert.match(schema, /isTechnicalOfficeDepartmentHead\s+Boolean\s+@default\(false\)/);
    assert.match(schema, /model\s+TechnicalClarificationMessage[\s\S]*metadata\s+Json\?/);
    assert.match(schema, /model\s+UserDelegation[\s\S]*workOwnerUserId[\s\S]*delegateUserId[\s\S]*createdByUserId/);
  });

  it('Gate 3C fixCostingArabicData supports --dry-run and is idempotent on 2nd run', async () => {
    let matDesc = `Increment 10 BOM ${String.fromCharCode(0x0623, 0x2014)} price layer`;
    let aedSym = String.fromCharCode(0x062f, 0x002e, 0x0625);
    const fakePrisma = {
      costingComponent: {
        findMany: async () => [{ id: 'c1', code: 'MATERIAL', description: matDesc }],
        update: async (args: unknown) => {
          matDesc = (args as { data: { description: string } }).data.description;
        },
      },
      costingCurrency: {
        findMany: async () => [{ id: 'cc-aed', code: 'AED', symbol: aedSym }],
        update: async (args: unknown) => {
          aedSym = (args as { data: { symbol: string } }).data.symbol;
        },
      },
    };

    const dry = await fixCostingArabicData(fakePrisma, { dryRun: true });
    assert.deepEqual(dry, { dryRun: true, materialUpdated: true, aedUpdated: true });
    assert.notEqual(matDesc, 'Increment 10 BOM x price layer');

    const first = await fixCostingArabicData(fakePrisma, { dryRun: false });
    assert.deepEqual(first, { dryRun: false, materialUpdated: true, aedUpdated: true });
    assert.equal(matDesc, 'Increment 10 BOM x price layer');
    assert.equal(aedSym, 'AED');

    const second = await fixCostingArabicData(fakePrisma, { dryRun: false });
    assert.deepEqual(second, { dryRun: false, materialUpdated: false, aedUpdated: false });
  });
});
