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
    const target = resolveNotificationTarget({ link: '/internal/quotations?inquiry=inq_1', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal');
    assert.deepEqual(target, { kind: 'path', path: '/internal/quotations?inquiry=inq_1', inquiryId: 'inq_1' });
  });

  it('a Sales link focusing another id (a request) opens the quotation of the stored inquiry instead', () => {
    const target = resolveNotificationTarget({ link: '/internal/quotations?request=r1', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal');
    assert.deepEqual(target, { kind: 'path', path: '/internal/quotations?inquiry=inq_1', inquiryId: 'inq_1' });
  });

  it('customer notification follows its customer link', () => {
    const target = resolveNotificationTarget({ link: '/customer/inquiries/inq_1', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'customer');
    assert.deepEqual(target, { kind: 'path', path: '/customer/inquiries/inq_1' });
  });

  it('an unsafe link opens the record rebuilt from the stored entity', () => {
    assert.deepEqual(resolveNotificationTarget({ link: 'https://evil', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal'), {
      kind: 'path',
      path: '/internal/quotations?inquiry=inq_1',
      inquiryId: 'inq_1',
    });
    assert.deepEqual(resolveNotificationTarget({ link: '//evil', entityId: 'inq_1' }, 'customer'), { kind: 'path', path: '/customer/inquiries/inq_1' });
    // an internal link in a customer's notification is never followed
    assert.deepEqual(resolveNotificationTarget({ link: '/internal/costing', entityId: 'inq_1' }, 'customer'), { kind: 'path', path: '/customer/inquiries/inq_1' });
  });

  it('a notification without a link opens its record', () => {
    assert.deepEqual(resolveNotificationTarget({ entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal'), {
      kind: 'path',
      path: '/internal/quotations?inquiry=inq_1',
      inquiryId: 'inq_1',
    });
    assert.deepEqual(resolveNotificationTarget({ link: null, entityId: 'inq_1' }, 'customer'), { kind: 'path', path: '/customer/inquiries/inq_1' });
    assert.deepEqual(resolveNotificationTarget({}, 'internal'), { kind: 'none' });
    assert.deepEqual(resolveNotificationTarget({ link: '' }, 'customer'), { kind: 'none' });
  });

  it('a request-based row without a usable link opens the request, never an inquiry', () => {
    assert.deepEqual(resolveNotificationTarget({ link: 'nonsense', entityType: 'TechnicalOfficeRequest', entityId: 'r1' }, 'internal'), {
      kind: 'path',
      path: '/internal/technical-office/requests/r1',
    });
  });

  it('link-less internal TO / Costing events open their record', () => {
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'TO_ASSIGNED_TO_ENGINEER', entityType: 'TechnicalOfficeRequest', entityId: 'r1' }, 'internal'), {
      kind: 'path',
      path: '/internal/technical-office/vip-cables/request:r1',
    });
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'TO_TO_COSTING', entityType: 'TechnicalOfficeRequest', entityId: 'r1' }, 'internal'), {
      kind: 'path',
      path: '/internal/costing?request=r1',
    });
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'STANDARD_TO_REQUIRED', entityType: 'CommercialInquiry', entityId: 'inq_1' }, 'internal'), {
      kind: 'path',
      path: '/internal/technical-office/vip-cables/inq_1',
      inquiryId: 'inq_1',
    });
  });

  it('old generic or Technical Office path Sales links are upgraded to the record', () => {
    // STANDARD_TO_REQUIRED used to store the generic TO landing page
    assert.deepEqual(
      resolveNotificationTarget({ eventCode: 'STANDARD_TO_REQUIRED', entityType: 'CommercialInquiry', entityId: 'inq_1', link: '/internal/technical-office?tab=custom_cables' }, 'internal'),
      { kind: 'path', path: '/internal/technical-office/vip-cables/inq_1', inquiryId: 'inq_1' }
    );
    // Sales links used to open the Technical Office path tab
    assert.deepEqual(
      resolveNotificationTarget({ eventCode: 'QUOTATION_FLOW_RELEASE', entityType: 'CommercialInquiry', entityId: 'inq_1', link: '/internal/quotations?tab=technical_path&inquiry=inq_1' }, 'internal', ['SALES_REPRESENTATIVE']),
      { kind: 'path', path: '/internal/quotations?inquiry=inq_1', inquiryId: 'inq_1' }
    );
    // ... or focused the inquiry in the Sales workbench list
    assert.deepEqual(
      resolveNotificationTarget({ eventCode: 'INQUIRY_SUBMITTED', entityType: 'CommercialInquiry', entityId: 'inq_1', link: '/internal/quotations?request=inq_1' }, 'internal'),
      { kind: 'path', path: '/internal/quotations?inquiry=inq_1', inquiryId: 'inq_1' }
    );
    // the customer's "in production" notice used to open the generic orders list
    assert.deepEqual(
      resolveNotificationTarget({ eventCode: 'ORDER_RELEASED_CUSTOMER', entityType: 'EpcSalesOrder', entityId: 'so_1', link: '/customer/sales-orders' }, 'customer'),
      { kind: 'path', path: '/customer/sales-orders?order=so_1&tab=prod' }
    );
  });

  it('a link that already names the record is followed as stored', () => {
    assert.deepEqual(
      resolveNotificationTarget({ eventCode: 'QUOTATION_FLOW_ASSIGN', entityType: 'CommercialInquiry', entityId: 'inq_1', link: '/internal/technical-office/quotations/inq_1' }, 'internal'),
      { kind: 'path', path: '/internal/technical-office/quotations/inq_1', inquiryId: 'inq_1' }
    );
    assert.deepEqual(resolveNotificationTarget({ eventCode: 'C2_BATCH_PROMOTED', link: '/internal/technical-office?tab=design' }, 'internal'), {
      kind: 'path',
      path: '/internal/technical-office?tab=design',
    });
  });
});
