import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { CREATE_USER_FIELD_LABEL, roleOptionLabel } from './admin/adminTypes';

describe('Administration: Create user reads in plain words', () => {
  it('labels every field in words, not by its key', () => {
    for (const [key, label] of Object.entries(CREATE_USER_FIELD_LABEL)) {
      assert.notEqual(label, key);
      assert.match(label, /^[A-Z]/);
    }
    assert.equal(CREATE_USER_FIELD_LABEL.fullName, 'Full name');
    assert.equal(CREATE_USER_FIELD_LABEL.employeeNumber, 'Employee number');
  });

  it('shows role names in the Role pickers and keeps the code as the value', () => {
    assert.equal(roleOptionLabel({ code: 'SALES_MANAGER', name: 'Sales Manager' }), 'Sales Manager');
    assert.equal(roleOptionLabel({ code: 'SALES_MANAGER', name: 'SALES_MANAGER' }), 'Sales Manager');
    assert.equal(roleOptionLabel({ code: 'PLANNING_USER', name: '' }), 'Planning User');
    // The Create user and Edit user dialogs hold the pickers since the page was split into one file per section.
    const pickers = readFileSync('src/components/internal/admin/UserDialogs.tsx', 'utf8');
    assert.equal(pickers.includes('>{r.code}</option>'), false);
    assert.match(pickers, /<option key=\{r\.code\} value=\{r\.code\}>\{roleOptionLabel\(r\)\}<\/option>/);
  });
});
