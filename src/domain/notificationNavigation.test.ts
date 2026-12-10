import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveNotificationTarget, sanitizeNotificationLink } from './notificationNavigation';

describe('sanitizeNotificationLink', () => {
  it('accepts in-app paths of the audience portal, query string included', () => {
    assert.equal(
      sanitizeNotificationLink('/internal/technical-office?tab=custom_cables&request=ckabc123', 'internal'),
      '/internal/technical-office?tab=custom_cables&request=ckabc123'
    );
    assert.equal(sanitizeNotificationLink('/internal/costing?request=r1', 'internal'), '/internal/costing?request=r1');
    assert.equal(sanitizeNotificationLink('/internal', 'internal'), '/internal');
    assert.equal(sanitizeNotificationLink('/customer/inquiries/inq_1', 'customer'), '/customer/inquiries/inq_1');
  });

  it('rejects absolute and protocol-relative URLs and script schemes', () => {
    for (const bad of ['https://evil.example/internal/x', '//evil.example', '/internal//evil.example', 'javascript:alert(1)', 'http://localhost/internal/x', '/internal/x?next=https://evil']) {
      assert.equal(sanitizeNotificationLink(bad, 'internal'), null, bad);
    }
  });

  it('rejects backslash and control-character tricks, and anything not starting with a slash', () => {
    for (const bad of ['/\\evil.example', '/internal\\..\\x', '/internal/x\r\nSet-Cookie: a=b', '/internal/x\u0000', 'internal/costing', ' ', '']) {
      assert.equal(sanitizeNotificationLink(bad, 'internal'), null, JSON.stringify(bad));
    }
    assert.equal(sanitizeNotificationLink(undefined, 'internal'), null);
    assert.equal(sanitizeNotificationLink(null, 'internal'), null);
    assert.equal(sanitizeNotificationLink(42, 'internal'), null);
  });

  it('keeps each audience inside its own portal', () => {
    assert.equal(sanitizeNotificationLink('/customer/inquiries/inq_1', 'internal'), null);
    assert.equal(sanitizeNotificationLink('/internal/costing?request=r1', 'customer'), null);
    assert.equal(sanitizeNotificationLink('/internals/costing', 'internal'), null);
    assert.equal(sanitizeNotificationLink('/internal-admin', 'internal'), null);
    assert.equal(sanitizeNotificationLink('/v2/internal', 'internal'), null);
  });
});

describe('resolveNotificationTarget', () => {
  it('internal TCR notification follows its link (no inquiry state: the entity is the request)', () => {
    const target = resolveNotificationTarget(
      { link: '/internal/technical-office?tab=custom_cables&request=r1', entityType: 'TechnicalOfficeRequest', entityId: 'r1' },
      'internal'
    );
    assert.deepEqual(target, { kind: 'path', path: '/internal/technical-office?tab=custom_cables&request=r1' });
  });

  it('internal inquiry-based notification follows its link and carries the inquiry as router state', () => {
    const target = resolveNotificationTarget({ link: '/internal/quotations?request=r1', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal');
    assert.deepEqual(target, { kind: 'path', path: '/internal/quotations?request=r1', inquiryId: 'inq_1' });
  });

  it('customer notification follows its customer link', () => {
    const target = resolveNotificationTarget({ link: '/customer/inquiries/inq_1', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'customer');
    assert.deepEqual(target, { kind: 'path', path: '/customer/inquiries/inq_1' });
  });

  it('an unsafe link falls back to the previous behaviour', () => {
    assert.deepEqual(resolveNotificationTarget({ link: 'https://evil', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal'), {
      kind: 'internal_inquiry',
      inquiryId: 'inq_1',
    });
    assert.deepEqual(resolveNotificationTarget({ link: '//evil', entityId: 'inq_1' }, 'customer'), { kind: 'customer_inquiry', inquiryId: 'inq_1' });
    // an internal link in a customer's notification is never followed
    assert.deepEqual(resolveNotificationTarget({ link: '/internal/costing', entityId: 'inq_1' }, 'customer'), { kind: 'customer_inquiry', inquiryId: 'inq_1' });
  });

  it('a notification without a link keeps the old behaviour', () => {
    assert.deepEqual(resolveNotificationTarget({ entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal'), { kind: 'internal_inquiry', inquiryId: 'inq_1' });
    assert.deepEqual(resolveNotificationTarget({ link: null, entityId: 'inq_1' }, 'customer'), { kind: 'customer_inquiry', inquiryId: 'inq_1' });
    assert.deepEqual(resolveNotificationTarget({}, 'internal'), { kind: 'none' });
    assert.deepEqual(resolveNotificationTarget({ link: '' }, 'customer'), { kind: 'none' });
  });

  it('a request-based row without a usable link is never treated as an inquiry', () => {
    assert.deepEqual(resolveNotificationTarget({ link: 'nonsense', entityType: 'TechnicalOfficeRequest', entityId: 'r1' }, 'internal'), { kind: 'none' });
  });
  it('link-less internal TO / Costing events open their own workspace', () => {
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'TO_ASSIGNED_TO_ENGINEER', entityType: 'TechnicalOfficeRequest', entityId: 'r1' }, 'internal'), { kind: 'path', path: '/internal/technical-office?tab=custom_cables' });
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'TO_TO_COSTING', entityId: 'inq_1' }, 'internal'), { kind: 'path', path: '/internal/costing' });
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'QUOTATION_ISSUED', entityId: 'inq_1' }, 'internal'), { kind: 'internal_inquiry', inquiryId: 'inq_1' });
  });
});
