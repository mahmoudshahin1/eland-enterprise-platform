import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { jobTitleForRole, resolveUserJobTitle, ROLE_JOB_TITLES } from './roleJobTitles';
import { UserIdentityText } from '../components/common/UserIdentityText';

describe('TO-2 roleJobTitles & UserIdentityText', () => {
  it('maps every canonical role to its professional English job title', () => {
    assert.equal(jobTitleForRole('TECHNICAL_OFFICE_MANAGER'), 'Technical Office Manager');
    assert.equal(jobTitleForRole('TECHNICAL_OFFICE_ENGINEER'), 'Technical Office Engineer');
    assert.equal(jobTitleForRole('SYSTEM_ADMINISTRATOR'), 'System Administrator');
    assert.equal(jobTitleForRole('SALES_MANAGER'), 'Sales Manager');
    assert.equal(jobTitleForRole('SALES_REPRESENTATIVE'), 'Sales Representative');
    assert.equal(jobTitleForRole('COSTING_MANAGER'), 'Costing Manager');
    assert.equal(jobTitleForRole('COSTING_USER'), 'Costing Engineer');
    assert.equal(jobTitleForRole('PROCUREMENT_MANAGER'), 'Procurement Manager');
    assert.equal(jobTitleForRole('PROCUREMENT_USER'), 'Procurement Specialist');
    assert.equal(jobTitleForRole('FINANCE_MANAGER'), 'Finance Manager');
    assert.equal(jobTitleForRole('FINANCE_USER'), 'Finance Specialist');
    assert.equal(jobTitleForRole('REPORT_VIEWER'), 'Management Report Viewer');
    assert.equal(jobTitleForRole('AUDITOR'), 'Internal Auditor');
    assert.equal(jobTitleForRole('CUSTOMER_USER'), 'Customer Portal User');
    assert.equal(Object.keys(ROLE_JOB_TITLES).length, 14);
    assert.equal(jobTitleForRole('UNKNOWN_CUSTOM'), 'Staff Member');
  });

  it('prefers verified explicit jobTitle over derived role title and ignores placeholder titles', () => {
    assert.equal(
      resolveUserJobTitle({ jobTitle: 'Senior Design Specialist', role: 'TECHNICAL_OFFICE_ENGINEER' }),
      'Senior Design Specialist'
    );
    assert.equal(
      resolveUserJobTitle({ jobTitle: 'Pending approval', role: 'TECHNICAL_OFFICE_MANAGER' }),
      'Technical Office Manager'
    );
    assert.equal(
      resolveUserJobTitle({ roles: ['AUDITOR', 'TECHNICAL_OFFICE_MANAGER'] }),
      'Technical Office Manager'
    );
  });

  it('renders Full Name with Professional Job Title directly underneath via UserIdentityText', () => {
    const html = renderToStaticMarkup(
      React.createElement(UserIdentityText, {
        fullName: 'Hany Gamal',
        role: 'TECHNICAL_OFFICE_MANAGER',
      })
    );
    assert.match(html, /Hany Gamal/);
    assert.match(html, /Technical Office Manager/);
    assert.ok(html.indexOf('Hany Gamal') < html.indexOf('Technical Office Manager'));
  });

  it('keeps scripts/seedTestAccounts.ts free of "Test ..." full names', () => {
    const seedSrc = readFileSync('scripts/seedTestAccounts.ts', 'utf8');
    const matches = [...seedSrc.matchAll(/fullName:\s*'([^']+)'/g)].map((m) => m[1]);
    assert.equal(matches.length, 15);
    for (const name of matches) {
      assert.equal(/^Test\b/i.test(name), false, `Unexpected Test placeholder fullName: ${name}`);
    }
  });
});
