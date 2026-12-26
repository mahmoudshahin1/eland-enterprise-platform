import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertNotEavTransactionStore,
  inquiryManifestAsMetadata,
  mergeFieldMetadata,
} from './metadata/metadataService';
import { formatSequenceValue } from '../server/numberSequenceService';
import { preferPostgresMasterData, sotStatusForEntity } from './masterDataSoT';

describe('Metadata foundation (no EAV)', () => {
  it('merges PlatformFieldDefinition over inquiry manifest', () => {
    const manifest = inquiryManifestAsMetadata();
    assert.ok(manifest.some((f) => f.fieldCode === 'customerName'));
    const merged = mergeFieldMetadata(manifest, [
      {
        entityCode: 'INQUIRY',
        fieldCode: 'customerName',
        label: 'Customer (platform)',
        dataType: 'string',
        visible: false,
        required: true,
        displayOrder: 1,
        tab: 'Header',
      },
    ]);
    const row = merged.find((f) => f.entityCode === 'INQUIRY' && f.fieldCode === 'customerName');
    assert.equal(row?.label, 'Customer (platform)');
    assert.equal(row?.visible, false);
    assert.equal(row?.source, 'PLATFORM_FIELD_DEFINITION');
    assert.equal(assertNotEavTransactionStore().eavForTransactions, false);
  });
});

describe('Number sequence format', () => {
  it('formats prefix/year/serial tokens', () => {
    const value = formatSequenceValue('{PREFIX}{YY}-{#####}', 'PO', 42, new Date('2026-09-04T00:00:00Z'));
    assert.equal(value, 'PO26-00042');
  });
});

describe('Task 04A Master Data SoT (stale localStorage loses to PostgreSQL)', () => {
  it('marks Customer as SoT and governed masters as PostgreSQL-primary without LS authority', () => {
    assert.equal(sotStatusForEntity('Customer')?.postgresSoT, true);
    assert.equal(sotStatusForEntity('Customer')?.status, 'POSTGRESQL_SOT');
    assert.equal(sotStatusForEntity('CableMaster')?.status, 'POSTGRESQL_SOT');
    assert.equal(sotStatusForEntity('CableMaster')?.postgresSoT, true);
    assert.equal(sotStatusForEntity('CableMaster')?.localStorageAuthority, false);
    assert.equal(sotStatusForEntity('RawMaterialPrice')?.postgresSoT, true);
    const stale = [{ id: '1', cableCode: 'STALE' }];
    const resolved = preferPostgresMasterData({ ok: true, data: [] as typeof stale }, stale);
    assert.equal(resolved.source, 'POSTGRESQL');
    assert.deepEqual(resolved.data, []);
    assert.equal(resolved.staleLocalIgnored, true);
    assert.equal(resolved.authoritative, true);
    const offline = preferPostgresMasterData({ ok: false, error: '503' }, stale);
    assert.equal(offline.authoritative, false);
  });
});
