/**
 * GET /:id/quotation on a local Express app with stubbed sign-in, rights, quotation and pricing approval: a customer
 * gets the customer projection with no freightAtCost and no pricing snapshot, while staff get each line's recorded
 * freight at cost. No database.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { Prisma } from '@prisma/client';
import { v2QuotationReadHandler } from './v2InquiryConfigurationRoutes';
import type { RequestActor } from './auth';

const ACTORS: Record<string, RequestActor> = {
  customer: { id: 'u-cust', name: 'Eland buyer', userType: 'customer', role: 'CUSTOMER', roles: ['CUSTOMER'] },
  sales: { id: 'u-sales', name: 'Sam Sales', userType: 'internal', role: 'SALES_REPRESENTATIVE', roles: ['SALES_REPRESENTATIVE'] },
};

const quotation = {
  id: 'q-1',
  quotationNumber: 'QUO26-00901',
  versionNo: 1,
  status: 'DRAFT',
  issuedAt: null,
  sellingPrice: 21567.91,
  currency: 'USD',
  lines: [
    {
      id: 'ql-1',
      lineNumber: 1,
      itemDescription: 'Cable',
      plannedLengthM: 1000,
      sellingPrice: 18000,
      pricingSnapshot: { id: 'ps-1', finalSellingPrice: new Prisma.Decimal('18000'), freightAtCost: new Prisma.Decimal('3567.91') },
    },
    { id: 'ql-2', lineNumber: 2, itemDescription: 'Cable 2', plannedLengthM: 500, sellingPrice: 3567.91, pricingSnapshot: { id: 'ps-2', finalSellingPrice: new Prisma.Decimal('3567.91') } },
  ],
};

let server: Server;
let base = '';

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
      getQuotation: (async () => quotation) as never,
      pricingApprovalFor: (async () => ({ canApprove: false })) as never,
      offerOwnerFor: (async (_id: string, actor: RequestActor) => ({
        applies: true,
        canAct: actor.id === 'u-sales',
        refusedReason: actor.id === 'u-sales' ? null : 'Only the owner.',
      })) as never,
    })
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2/inquiries`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

const get = async (who: string) => {
  const res = await fetch(`${base}/inq-1/quotation`, { headers: { Authorization: `Bearer ${who}` } });
  return {
    status: res.status,
    body: (await res.json()) as { quotation: { lines: Array<Record<string, unknown>> }; pricingApproval?: unknown; offerOwner?: unknown },
  };
};

describe('GET /:id/quotation: freight at cost is staff only', () => {
  it('a customer gets no freightAtCost and no pricing snapshot anywhere in the answer', async () => {
    const { status, body } = await get('customer');
    assert.equal(status, 200);
    const text = JSON.stringify(body);
    assert.doesNotMatch(text, /freightAtCost/);
    assert.doesNotMatch(text, /pricingSnapshot/);
    assert.deepEqual(Object.keys(body.quotation.lines[0]).sort(), ['id', 'itemDescription', 'lineNumber', 'plannedLengthM', 'sellingPrice']);
    assert.equal('pricingApproval' in body, false);
    assert.equal('offerOwner' in body, false, 'B3: a customer is never told about the Sales owner rule');
  });

  it('staff get each line\'s recorded freight at cost (null where none was recorded)', async () => {
    const { status, body } = await get('sales');
    assert.equal(status, 200);
    assert.deepEqual(body.quotation.lines.map((l) => [l.id, l.freightAtCost]), [['ql-1', 3567.91], ['ql-2', null]]);
    assert.deepEqual(body.pricingApproval, { canApprove: false });
    assert.deepEqual(body.offerOwner, { applies: true, canAct: true, refusedReason: null }, 'B3: the server says who may make the offer');
  });
});
