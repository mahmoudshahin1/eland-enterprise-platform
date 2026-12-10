import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  InquiryV2BridgeRefreshing,
  resolveV2BridgeContextReset,
  resolveV2BridgeLoadPhase,
  shouldApplyV2BridgeReload,
} from './InquiryV2TabBridge';

describe('InquiryV2TabBridge load view', () => {
  it('keeps mounted content during a refresh and placeholders only the first load', () => {
    assert.equal(resolveV2BridgeLoadPhase({ loading: true, hasInquiry: false, hasError: false }), 'placeholder');
    assert.equal(resolveV2BridgeLoadPhase({ loading: true, hasInquiry: true, hasError: false }), 'content');
    assert.equal(resolveV2BridgeLoadPhase({ loading: false, hasInquiry: true, hasError: true }), 'content');
    assert.equal(resolveV2BridgeLoadPhase({ loading: false, hasInquiry: false, hasError: true }), 'error');
    assert.equal(shouldApplyV2BridgeReload(2, 3), false);
    assert.equal(shouldApplyV2BridgeReload(3, 3), true);
    const html = renderToStaticMarkup(React.createElement(InquiryV2BridgeRefreshing));
    assert.match(html, /data-testid="v2-bridge-refreshing"/);
    assert.match(html, /Refreshing V2 workflow data/);
    assert.doesNotMatch(html, /Loading V2 workflow data/);
  });

  it('clears costing run and resolved cable when the line changes on the same inquiry', () => {
    const sameLine = resolveV2BridgeContextReset({
      previousInquiryId: 'inq-1',
      nextInquiryId: 'inq-1',
      previousLineId: 'line-a',
      nextLineId: 'line-a',
    });
    assert.equal(sameLine.clearInquiry, false);
    assert.equal(sameLine.clearLineArtifacts, false);

    const nextLine = resolveV2BridgeContextReset({
      previousInquiryId: 'inq-1',
      nextInquiryId: 'inq-1',
      previousLineId: 'line-a',
      nextLineId: 'line-b',
    });
    assert.equal(nextLine.clearInquiry, false);
    assert.equal(nextLine.clearLineArtifacts, true);

    const firstLoad = resolveV2BridgeContextReset({
      previousInquiryId: null,
      nextInquiryId: 'inq-1',
      previousLineId: null,
      nextLineId: 'line-a',
    });
    assert.equal(firstLoad.clearInquiry, false);
    assert.equal(firstLoad.clearLineArtifacts, false);

    const nextInquiry = resolveV2BridgeContextReset({
      previousInquiryId: 'inq-1',
      nextInquiryId: 'inq-2',
      previousLineId: 'line-a',
      nextLineId: 'line-a',
    });
    assert.equal(nextInquiry.clearInquiry, true);
    assert.equal(nextInquiry.clearLineArtifacts, true);
  });
});
