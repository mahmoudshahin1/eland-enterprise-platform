/**
 * F1 (B1 follow-up): times on the Sales list and the Sales quotation views are shown in Cairo time, not in the
 * browser's time zone; and the note Sales sees when the customer reply step is not offered (B2 follow-up).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CAIRO_TIME_ZONE, cairoDateTime } from '../../domain/cairoDateTime';
import { CUSTOMER_REPLY_REFUSED, customerReplyNoteForSales } from '../../domain/customerDecisionOnBehalf';
import { CustomerReplyPanel } from './CustomerReplyPanel';

describe('cairoDateTime', () => {
  it('shows the Cairo day and time: UTC+2 in winter, UTC+3 in summer', () => {
    assert.equal(CAIRO_TIME_ZONE, 'Africa/Cairo');
    // 22:30 UTC on 19 December is 00:30 on 20 December in Cairo.
    assert.match(cairoDateTime('2026-12-19T22:30:00Z', '', 'en-US'), /^Dec 20, 2026, 12:30\sAM$/u);
    // 21:30 UTC on 1 July is 00:30 on 2 July in Cairo (summer time).
    assert.match(cairoDateTime('2026-07-01T21:30:00Z', '', 'en-US'), /^Jul 2, 2026, 12:30\sAM$/u);
    assert.match(cairoDateTime('2026-12-19T08:00:00Z', '', 'en-GB'), /^19 Dec 2026, 10:00$/);
  });

  it('a missing or broken value shows the placeholder given', () => {
    assert.equal(cairoDateTime(null), '');
    assert.equal(cairoDateTime(undefined, '—'), '—');
    assert.equal(cairoDateTime('not a date', '—'), '—');
  });

  it('the customer reply panel shows when the reply was recorded in Cairo time', () => {
    const recordedAt = '2026-12-18T22:30:00Z';
    const html = renderToStaticMarkup(
      <CustomerReplyPanel
        reply={{
          canRecord: false,
          recordRefusedReason: null,
          canCloseAsLost: false,
          decision: { decision: 'ACCEPT', at: recordedAt, by: 'Sara Sales', reason: null },
          record: {
            decision: 'ACCEPT',
            customerReference: 'PO-1',
            customerDecisionDate: '2026-12-18',
            reason: null,
            recordedByUserId: 's1',
            recordedByName: 'Sara Sales',
            recordedAt,
            attachmentId: null,
            attachmentName: null,
          },
          salesOutcome: null,
          salesOutcomeReason: null,
        }}
      />
    );
    assert.ok(html.includes(`on behalf of the customer, ${cairoDateTime(recordedAt)}.`), html);
    // The Cairo day is 19 December, whatever the machine's own time zone.
    assert.match(cairoDateTime(recordedAt, '', 'en-US'), /^Dec 19, 2026/);
  });
});

describe('customerReplyNoteForSales', () => {
  const state = (recordRefusedReason: string | null, decision: unknown = null) => ({ decision, recordRefusedReason });

  it('says why there is no reply step when the customer is on the portal or not linked to a customer record', () => {
    assert.equal(customerReplyNoteForSales(state(CUSTOMER_REPLY_REFUSED.ON_PORTAL)), 'This customer is on the portal and records their decision there.');
    assert.equal(customerReplyNoteForSales(state(CUSTOMER_REPLY_REFUSED.NO_CUSTOMER)), CUSTOMER_REPLY_REFUSED.NO_CUSTOMER);
  });

  it('nothing for other reasons, when Sales may record, once a decision exists, or before the state is loaded', () => {
    assert.equal(customerReplyNoteForSales(state(CUSTOMER_REPLY_REFUSED.NOT_OWNER)), null);
    assert.equal(customerReplyNoteForSales(state(CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION)), null);
    assert.equal(customerReplyNoteForSales(state('The offer is not issued yet.')), null);
    assert.equal(customerReplyNoteForSales(state(null)), null);
    assert.equal(customerReplyNoteForSales(state(CUSTOMER_REPLY_REFUSED.ON_PORTAL, { decision: 'ACCEPT' })), null);
    assert.equal(customerReplyNoteForSales(null), null);
    assert.equal(customerReplyNoteForSales(undefined), null);
  });

  it('the panel shows the note as one line, and nothing when no note applies', () => {
    const base = { canRecord: false, canCloseAsLost: false, decision: null, record: null, salesOutcome: null, salesOutcomeReason: null };
    const html = renderToStaticMarkup(<CustomerReplyPanel reply={{ ...base, recordRefusedReason: CUSTOMER_REPLY_REFUSED.ON_PORTAL }} />);
    assert.match(html, /data-testid="customer-reply-note"[^>]*>This customer is on the portal and records their decision there\.</);
    assert.equal(renderToStaticMarkup(<CustomerReplyPanel reply={{ ...base, canRecord: true, recordRefusedReason: null }} />), '');
  });
});
