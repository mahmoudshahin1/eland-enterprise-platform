import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  isBackHiddenForPath,
  isRoleLandingPath,
  resolveBackFallbackPath,
  shouldUseHistoryBack,
} from '../../app/backNavigation';
import { BackButton } from './BackButton';
import { AuthContext } from '../../context/AuthContext';
import * as shellRoutes from '../../app/shellRoutes';

describe('TO-1 BackButton and back navigation fallback', () => {
  it('hides Back on internal and customer shell homes and shows it on inner pages', () => {
    assert.equal(isBackHiddenForPath('/customer', 'customer'), true);
    assert.equal(isBackHiddenForPath('/customer/dashboard/', 'customer'), true);
    assert.equal(isBackHiddenForPath('/internal', 'internal'), true);
    assert.equal(isBackHiddenForPath('/internal/dashboard', 'internal'), true);
    assert.equal(isBackHiddenForPath('/internal/overview', 'internal'), true);

    assert.equal(isBackHiddenForPath('/customer/products', 'customer'), false);
    assert.equal(isBackHiddenForPath('/customer/inquiries/inq-1', 'customer'), false);
    assert.equal(isBackHiddenForPath('/internal/technical-office/requests/req-1', 'internal'), false);
    assert.equal(isBackHiddenForPath('/internal/profile', 'internal'), false);
  });

  it('resolves section home for deep links and platform home for unknown/top-level paths', () => {
    assert.equal(resolveBackFallbackPath('/customer/inquiries/inq-123', 'customer'), '/customer/inquiries');
    assert.equal(resolveBackFallbackPath('/customer/products', 'customer'), '/customer');
    assert.equal(resolveBackFallbackPath('/totally/unknown', 'customer'), '/customer');

    assert.equal(
      resolveBackFallbackPath('/internal/technical-office/requests/req-9', 'internal'),
      '/internal/technical-office'
    );
    assert.equal(resolveBackFallbackPath('/internal/administration', 'internal'), '/internal');
    assert.equal(resolveBackFallbackPath('/totally/unknown', 'internal'), '/internal');
  });

  it('uses browser history only when navigated in-session, never on fresh deep link', () => {
    assert.equal(shouldUseHistoryBack('default', 0), false);
    assert.equal(shouldUseHistoryBack('abc123', 0), false);
    assert.equal(shouldUseHistoryBack('abc123', undefined), false);
    assert.equal(shouldUseHistoryBack('abc123', 1), true);
  });

  it('renders an accessible LTR <button> labeled "Back" on inner routes and nothing on home', () => {
    const hiddenHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/internal'] },
        React.createElement(BackButton, { platformMode: 'internal' })
      )
    );
    assert.equal(hiddenHtml, '');

    const shownHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/internal/technical-office/requests/req-1'] },
        React.createElement(BackButton, { platformMode: 'internal' })
      )
    );
    assert.match(shownHtml, /<button[^>]*type="button"[^>]*aria-label="Back"/);
    assert.match(shownHtml, /dir="ltr"/);
    assert.match(shownHtml, />Back</);
  });

  it("hides Back on the signed-in user's own landing page and keeps it elsewhere", () => {
    const costing = { roles: ['COSTING_USER'] };
    // R5 review: Costing lands on its box again (as at 26795e1), so Back hides there; the home page (/internal) hides it too.
    assert.equal(isBackHiddenForPath('/internal', 'internal', { ...costing, search: '' }), true);
    assert.equal(isBackHiddenForPath('/internal/costing', 'internal', { ...costing, search: '?tab=quotation_box' }), true);
    assert.equal(isBackHiddenForPath('/internal/costing', 'internal', { ...costing, search: '?tab=quotation_box&inquiry=q1' }), true);
    assert.equal(isBackHiddenForPath('/internal/costing', 'internal', { ...costing, search: '?tab=raw_materials' }), false);
    assert.equal(isBackHiddenForPath('/internal/costing', 'internal', { ...costing, search: '' }), false);
    // Another role's landing is not this user's home.
    assert.equal(isBackHiddenForPath('/internal/costing', 'internal', { roles: ['SALES_MANAGER'], search: '?tab=quotation_box' }), false);
    // The TO manager lands on the home page (changed vs 26795e1: his Dashboard is there now); the engineer on his box.
    assert.equal(isRoleLandingPath('/internal', '', ['TECHNICAL_OFFICE_MANAGER']), true);
    assert.equal(isRoleLandingPath('/internal', '?follow=office', ['TECHNICAL_OFFICE_MANAGER']), true);
    assert.equal(isRoleLandingPath('/internal/technical-office', '?tab=manager-dashboard', ['TECHNICAL_OFFICE_MANAGER']), false);
    assert.equal(isRoleLandingPath('/internal/technical-office', '?tab=incoming', ['TECHNICAL_OFFICE_MANAGER']), false);
    assert.equal(isRoleLandingPath('/internal/technical-office', '?tab=quotations', ['TECHNICAL_OFFICE_ENGINEER']), true);
    // No roles: only the fixed homes hide Back; the customer side is unchanged.
    assert.equal(isBackHiddenForPath('/internal/costing', 'internal', { roles: [], search: '?tab=quotation_box' }), false);
    assert.equal(isBackHiddenForPath('/customer/products', 'customer', { roles: ['COSTING_USER'], search: '' }), false);
  });

  it("renders no Back button on a role's landing page", () => {
    const { internalHomePathForRoles } = shellRoutes;
    for (const role of ['SALES_MANAGER', 'TECHNICAL_OFFICE_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'COSTING_USER', 'PROCUREMENT_USER', 'PLANNING_USER', 'FINANCE_USER']) {
      const home = internalHomePathForRoles([role]);
      const auth = { currentUser: { roles: [role], role, userType: 'internal' } } as unknown as React.ContextType<typeof AuthContext>;
      const html = renderToStaticMarkup(
        React.createElement(
          AuthContext.Provider,
          { value: auth },
          React.createElement(MemoryRouter, { initialEntries: [home] }, React.createElement(BackButton, { platformMode: 'internal' }))
        )
      );
      assert.equal(html, '', `${role} lands on ${home}`);
    }
  });
});
