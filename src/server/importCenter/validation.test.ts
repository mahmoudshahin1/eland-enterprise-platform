import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapRecordStatus, validateRow } from './validation';

describe('Import Center Task 6: validateRow', () => {
  it('missing materialNumber is ERROR MISSING_REQUIRED', () => {
    const issues = validateRow('c2_cable', { description: 'Al / XLPE' }, { mode: 'stage' });
    assert.ok(issues.some((i) => i.code === 'MISSING_REQUIRED' && i.field === 'materialNumber'));
  });

  it('a non-numeric weight is ERROR INVALID_NUMBER', () => {
    const issues = validateRow(
      'c2_cable',
      { materialNumber: '10000001', weight: 'abc' },
      { mode: 'stage' }
    );
    assert.ok(issues.some((i) => i.code === 'INVALID_NUMBER' && i.field === 'weight'));
  });

  it('Blocked=true gives WARNING BLOCKED_IN_SOURCE', () => {
    const issues = validateRow('c2_cable', { materialNumber: '10000001', blocked: true }, { mode: 'stage' });
    assert.ok(issues.some((i) => i.code === 'BLOCKED_IN_SOURCE'));
  });

  it('a negative weight is WARNING NEGATIVE_VALUE, not an error', () => {
    const issues = validateRow('c2_cable', { materialNumber: '10000001', weight: '-5' }, { mode: 'stage' });
    const issue = issues.find((i) => i.code === 'NEGATIVE_VALUE');
    assert.ok(issue);
    assert.equal(issue!.severity, 'WARNING');
  });

  it('an invalid Created date is ERROR INVALID_DATE', () => {
    const issues = validateRow('c2_cable', { materialNumber: '10000001', sourceCreated: 'not a date' }, { mode: 'stage' });
    assert.ok(issues.some((i) => i.code === 'INVALID_DATE' && i.field === 'sourceCreated'));
  });

  it('a description over 500 characters is WARNING VALUE_TOO_LONG', () => {
    const issues = validateRow(
      'c2_cable',
      { materialNumber: '10000001', description: 'x'.repeat(600) },
      { mode: 'stage' }
    );
    assert.ok(issues.some((i) => i.code === 'VALUE_TOO_LONG' && i.field === 'description'));
  });

  it('a valid, non-blocked row has no issues at all', () => {
    const issues = validateRow(
      'c2_cable',
      { materialNumber: '10000001', description: 'Al / XLPE', weight: '151', status: 'Valid', blocked: null },
      { mode: 'stage' }
    );
    assert.deepEqual(issues, []);
  });

  it('a non-Valid, non-Blocked status gives WARNING STATUS_REQUIRES_REVIEW, not silence', () => {
    const issues = validateRow('c2_cable', { materialNumber: '10000001', status: 'Defined', blocked: null }, { mode: 'stage' });
    assert.ok(issues.some((i) => i.code === 'STATUS_REQUIRES_REVIEW'));
  });
});

describe('Import Center Task 6: mapRecordStatus (D5)', () => {
  it('Valid + not Blocked -> ACTIVE', () => {
    assert.deepEqual(mapRecordStatus('Valid', null), { status: 'ACTIVE' });
    assert.deepEqual(mapRecordStatus('Valid', ''), { status: 'ACTIVE' });
  });

  it('Blocked wins over Valid -> INACTIVE', () => {
    const result = mapRecordStatus('Valid', 'Yes');
    assert.equal(result.status, 'INACTIVE');
  });

  it('anything other than Valid, not Blocked -> REVIEW with a warning, never a silent ACTIVE', () => {
    const defined = mapRecordStatus('Defined', '');
    assert.equal(defined.status, 'REVIEW');
    assert.equal(defined.issue?.code, 'STATUS_REQUIRES_REVIEW');

    const blank = mapRecordStatus(null, null);
    assert.equal(blank.status, 'REVIEW');
  });

  it('is case-insensitive on "valid" but not on anything else', () => {
    assert.equal(mapRecordStatus('VALID', null).status, 'ACTIVE');
    assert.equal(mapRecordStatus('valid', null).status, 'ACTIVE');
  });
});
