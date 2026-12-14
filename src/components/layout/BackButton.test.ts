import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  isBackHiddenForPath,
  resolveBackFallbackPath,
  shouldUseHistoryBack,
} from '../../app/backNavigation';
import { BackButton } from './BackButton';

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
});
