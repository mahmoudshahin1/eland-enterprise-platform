import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  InquiryDetailLoadingPlaceholder,
  InquiryDetailRefreshStatus,
  resolveInquiryDetailLoadPhase,
  resolveOpenLine,
  shouldApplyInquiryLoad,
} from './CommercialInquiryDetail';

describe('CommercialInquiryDetail load view', () => {
  it('shows the full placeholder only before the first inquiry arrives', () => {
    assert.equal(resolveInquiryDetailLoadPhase({ hasInquiry: false, initialLoading: true, loadError: null }), 'full-loading');
    assert.equal(resolveInquiryDetailLoadPhase({ hasInquiry: true, initialLoading: false, loadError: null }), 'ready');
    assert.equal(resolveInquiryDetailLoadPhase({ hasInquiry: false, initialLoading: false, loadError: 'missing' }), 'full-error');
    const html = renderToStaticMarkup(React.createElement(InquiryDetailLoadingPlaceholder));
    assert.match(html, /data-testid="inquiry-full-loading"/);
    assert.match(html, /Loading commercial inquiry/);
  });

  it('keeps a loaded page and shows an inline refresh error', () => {
    assert.equal(shouldApplyInquiryLoad(2, 3), false);
    assert.equal(shouldApplyInquiryLoad(3, 3), true);
    const html = renderToStaticMarkup(
      React.createElement(InquiryDetailRefreshStatus, { refreshing: true, refreshError: 'Bundle failed' })
    );
    assert.match(html, /data-testid="inquiry-refreshing"/);
    assert.match(html, /Bundle failed/);
    assert.doesNotMatch(html, /data-testid="inquiry-full-loading"/);
  });

  it('derives an open modal line from the current inquiry and closes it when the line is gone', () => {
    const lines = [{ id: 'line-a' }, { id: 'line-b' }];
    assert.equal(resolveOpenLine(lines, 'line-b')?.id, 'line-b');
    assert.equal(resolveOpenLine(lines, 'line-gone'), null);
    assert.equal(resolveOpenLine(lines, null), null);
  });
});
