/**
 * Owner decision 24 Dec, GET /:id/quotation on a local Express app with stubbed sign-in and quotation: a VIP (Eland)
 * quotation priced with missing data says so to the customer and to Sales; no other answer gets the field. No database.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { v2QuotationReadHandler } from './v2InquiryConfigurationRoutes';
import type { RequestActor } from './auth';

const ACTORS: Record<string, RequestActor> = {
  customer: { id: 'u-cust', name: 'Eland buyer', userType: 'customer', vipCustomer: true, role: 'CUSTOMER', roles: ['CUSTOMER'] },
  ordinary: { id: 'u-ord', name: 'Ordinary buyer', userType: 'customer', role: 'CUSTOMER', roles: ['CUSTOMER'] },
  sales: { id: 'u-sales', name: 'Sam Sales', userType: 'internal', role: 'SALES_REPRESENTATIVE', roles: ['SALES_REPRESENTATIVE'] },
};

const vip = { commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } };
const ordinary = { commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' } };

const quotation = (inquiry: unknown, alarmCodes: string[], currency = 'EUR') => ({
  id: 'q-1',
  quotationNumber: 'QUO26-00901',
  versionNo: 1,
  status: 'DRAFT',
  issuedAt: null,
  sellingPrice: 18000,
  currency,
  inquiry,
  lines: [{ id: 'ql-1', lineNumber: 1, itemDescription: 'Cable', plannedLengthM: 1000, sellingPrice: 18000, alarmCodes }],
});

const MISSING = ['FALLBACK_0PCT_MARGIN', 'QUOTE_FX_NOT_CONFIGURED'];
const WORDS = [
  'No approved pricing rule: this price is the cost, with no margin.',
  'No exchange rate for EUR: amounts were converted at 1. Check before using this price.',
];

let server: Server;
let base = '';
let stored: unknown = null;

before(async () => {
  const app = express();
  app.get(
    '/api/v2/inquiries/:id/quotation',
    v2QuotationReadHandler({
      authenticate: async (req, res) => {
        const actor = ACTORS[String(req.headers.authorization || '').replace(/^Bearer /, '')];
        if (!actor) res.status(401).json({ error: 'Sign in is required.' });
        return actor ?? null;
      },
      authorizeView: async () => undefined,
      getQuotation: (async () => stored) as never,
      pricingApprovalFor: (async () => ({ canApprove: false, applies: false })) as never,
      offerOwnerFor: (async () => null) as never,
    })
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2/inquiries`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function get(who: string, row: unknown) {
  stored = row;
  const res = await fetch(`${base}/inq-1/quotation`, { headers: { Authorization: `Bearer ${who}` } });
  const body = (await res.json()) as { quotation: Record<string, unknown> | null; pricingAlarm?: { applies: boolean; approvalRequiredLines: unknown[] } };
  return { status: res.status, body };
}

describe('GET /:id/quotation: the missing-data warning of a VIP quotation', () => {
  it('the VIP customer reads the words, and nothing else internal comes with them', async () => {
    const { status, body } = await get('customer', quotation(vip, [...MISSING, 'DRUM_PRICE_MISSING', 'UNPRICED_RAW_MATERIAL']));
    assert.equal(status, 200);
    // 27 Dec: a drum without a price is said too.
    const [, ...shown] = WORDS;
    assert.deepEqual(body.quotation?.priceWarnings, [...shown, 'A drum has no price: the drums are not fully in this price.']);
    const text = JSON.stringify(body);
    assert.doesNotMatch(text, /alarmCodes|DRUM_PRICE_MISSING|UNPRICED_RAW_MATERIAL|FALLBACK_0PCT_MARGIN|commercialMetadata/);
  });

  it('Sales reads the same words on the VIP quotation, with no approval asked of it', async () => {
    const { body } = await get('sales', quotation(vip, MISSING));
    assert.deepEqual(body.quotation?.priceWarnings, WORDS);
    assert.equal(body.pricingAlarm?.applies, false);
    assert.deepEqual(body.pricingAlarm?.approvalRequiredLines, []);
  });

  it('nothing missing: no field at all', async () => {
    for (const who of ['customer', 'sales']) {
      const { body } = await get(who, quotation(vip, []));
      assert.equal('priceWarnings' in (body.quotation ?? {}), false, who);
    }
  });

  it('an ordinary customer and a Sales quotation get nothing new', async () => {
    for (const who of ['customer', 'sales']) {
      const { body } = await get(who, quotation(ordinary, MISSING));
      assert.equal('priceWarnings' in (body.quotation ?? {}), false, who);
    }
  });

  it('an ordinary customer on a VIP-recorded inquiry gets no warning field', async () => {
    const { body } = await get('ordinary', quotation(vip, MISSING));
    assert.equal('priceWarnings' in (body.quotation ?? {}), false);
    assert.doesNotMatch(JSON.stringify(body), /no margin|converted at 1/);
  });

  it('no quotation yet: the answer is as before', async () => {
    const { status, body } = await get('customer', null);
    assert.equal(status, 200);
    assert.deepEqual(body, { quotation: null });
  });
});
