import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countLabel, formatWorkingDays, formatWorkingDaysShort } from './plainCounts';

describe('plain counts and working time', () => {
  it('uses the singular for one and the plural otherwise', () => {
    assert.equal(countLabel(1, 'update'), '1 update');
    assert.equal(countLabel(0, 'update'), '0 updates');
    assert.equal(countLabel(3, 'quotation'), '3 quotations');
    assert.equal(countLabel(2, 'person', 'people'), '2 people');
  });

  it('reads under one working day in hours or minutes', () => {
    assert.equal(formatWorkingDays(0.01), '14 min');
    assert.equal(formatWorkingDays(0.0001), '1 min');
    assert.equal(formatWorkingDays(2 / 24), 'about 2 hours');
    assert.equal(formatWorkingDays(1 / 24), 'about 1 hour');
    assert.equal(formatWorkingDays(0), '0 working days');
    assert.equal(formatWorkingDays(null), '—');
    assert.equal(formatWorkingDays(23 / 24), 'about 23 hours');
  });

  it('reads just under one working day as one day, not 24 hours', () => {
    assert.equal(formatWorkingDays(0.98), '1 working day');
    assert.equal(formatWorkingDays(0.99), '1 working day');
    assert.equal(formatWorkingDaysShort(0.98), '1 d');
    assert.equal(formatWorkingDaysShort(0.99), '1 d');
    assert.equal(formatWorkingDaysShort(23 / 24), '23 h');
  });

  it('reads one day and more in working days', () => {
    assert.equal(formatWorkingDays(1), '1 working day');
    assert.equal(formatWorkingDays(2.34), '2.3 working days');
    assert.equal(formatWorkingDays(3), '3 working days');
  });

  it('has a short form beside figures', () => {
    assert.equal(formatWorkingDaysShort(0.01), '14 min');
    assert.equal(formatWorkingDaysShort(0.25), '6 h');
    assert.equal(formatWorkingDaysShort(1.26), '1.3 d');
    assert.equal(formatWorkingDaysShort(undefined), '—');
  });
});
