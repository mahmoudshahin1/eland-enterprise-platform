/**
 * Owner decision (26 Dec), in a real DOM (jsdom) with a mocked server: on a quotation Sales made, the Technical Office
 * adds the cables. Sales reads the lines and has nothing to add, type or change; the Technical Office and a VIP
 * customer keep every control.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CommercialInquiryDetail } from './CommercialInquiryDetail';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true, technicalOffice: false } };
const technicalOffice: TestUser = { id: 't1', fullName: 'Tarek Technical', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const buyer: TestUser = { id: 'c1', fullName: 'Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {}, userType: 'customer' };

const SALES_QUOTATION = { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' };
const VIP = { inquiryProcessCode: 'VIP_FAST_TRACK', workflowChannel: 'V2_CONFIGURATION', portalLifecycle: 'NOT_SUBMITTED' };

const line = { id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'CU/XLPE 3x95', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000 };
const inquiry = (commercialMetadata: Record<string, unknown>, lines: unknown[]) => ({
  id: 'inq-1', inquiryNumber: 'QUO26-00002', customerId: 'c1', customerName: 'Company', inquiryDate: '2026-12-01', currency: 'USD', status: 'DRAFT', versionNo: 1, isCurrent: true, quotations: [], commercialMetadata, lines,
});

describe('Cable lines of a quotation Sales made (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const open = async (user: TestUser, meta: Record<string, unknown>, opts: { salesPage?: boolean; lines?: unknown[] } = {}) => {
    const lines = opts.lines ?? [line];
    restore = installDom(user, (call: FetchCall) =>
      call.url.split('?')[0] === '/api/inquiries/inq-1' && call.method === 'GET' ? { body: { inquiry: inquiry(meta, lines) } } : undefined
    ).restore;
    const ui = await mount(
      <CommercialInquiryDetail
        inquiryId="inq-1"
        initialTab="lines"
        onBack={() => undefined}
        portalMode={user.userType === 'customer' ? 'customer' : 'internal'}
        salesPage={opts.salesPage ? { section: 'lines', copyRequest: 0, onOpenVersion: () => undefined, onRecord: () => undefined } : undefined}
      />,
      '/'
    );
    await ui.waitFor(() => /Cables & Requirements/.test(ui.text()) && /CU\/XLPE 3x95|No cable lines|The Technical Office adds the cables|Add your first/.test(ui.text()), 'the lines');
    const table = ui.all('table').find((t) => /Cable Description/.test(t.textContent || ''));
    assert.ok(table, 'the lines table');
    const seen = {
      text: ui.text(),
      add: ui.all('[data-tour="inquiry-add-cable"]').length,
      rowActions: ui.all('[title="Edit Line"], [title="Cutting"], [title="Delete Line"]').length,
      typed: table.querySelectorAll('input').length,
    };
    await ui.unmount();
    return seen;
  };

  for (const salesPage of [true, false]) {
    it(`Sales reads the lines and changes none (${salesPage ? 'the Sales quotation page' : 'opened elsewhere'})`, async () => {
      const seen = await open(sales, SALES_QUOTATION, { salesPage });
      assert.match(seen.text, /CU\/XLPE 3x95/);
      assert.match(seen.text, /1,000/);
      assert.deepEqual([seen.add, seen.rowActions, seen.typed], [0, 0, 0], 'no add, no row action, no box to tick or type in');
    });
  }

  it('an empty quotation tells Sales who adds the cables', async () => {
    const seen = await open(sales, SALES_QUOTATION, { salesPage: true, lines: [] });
    assert.match(seen.text, /The Technical Office adds the cables from the customer's request\./);
    assert.equal(seen.add, 0);
  });

  it('the Technical Office on the same quotation, and a VIP customer, keep add, edit, cutting, delete and the length', async () => {
    for (const [user, meta] of [[technicalOffice, SALES_QUOTATION], [buyer, VIP]] as const) {
      const seen = await open(user, meta);
      assert.equal(seen.add, 1, `${user.fullName}: add`);
      assert.equal(seen.rowActions, 3, `${user.fullName}: row actions`);
      assert.ok(seen.typed >= 3, `${user.fullName}: the tick boxes and the length`);
      restore?.();
    }
  });
});
