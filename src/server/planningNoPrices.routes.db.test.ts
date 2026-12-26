import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { signTestToken } from './auth';
import { testPerson } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

/**
 * Owner rule: Planning sees quantities only, never a price, amount or value, on the server. Read on the running application.
 * The database is left as it is: run it on a throw-away copy.
 */
describe('Planning reads quantities and never money', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `PQ${Date.now().toString(36)}`;
  const tokens: Record<string, string> = {};
  let orderId = '';
  let inquiryId = '';
  let server: Server;
  let base = '';
  const previousVercel = process.env.VERCEL;

  /** Fields that hold money, wherever they are in an answer. */
  const MONEY = /price(?!d)|amount|poValue|totalValue|credit(Limit|Used)|margin|discount|materialCost/i;
  function moneyWithValue(value: unknown, path = ''): string[] {
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).flatMap(([key, item]) =>
      MONEY.test(key) && (typeof item === 'number' || (typeof item === 'string' && /^-?[\d.,]+$/.test(item))) ? [`${path}.${key}=${item}`] : moneyWithValue(item, `${path}.${key}`)
    );
  }

  const ask = async (who: string, path: string) => {
    const res = await fetch(`${base}/api${path}`, { headers: { authorization: `Bearer ${tokens[who]}` } });
    const text = await res.text();
    return { status: res.status, text, json: /^[[{]/.test(text) ? JSON.parse(text) : null };
  };

  before(async () => {
    process.env.VERCEL = '1';
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    for (const [key, role] of [['planning', 'PLANNING_USER'], ['manager', 'SALES_MANAGER'], ['admin', 'SYSTEM_ADMINISTRATOR']] as const) {
      const person = await testPerson(stamp, key, role);
      const session = await prisma.userSession.create({ data: { userId: person.id!, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
      tokens[key] = signTestToken({ ...person, sessionId: session.id });
    }
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: `INQ-${stamp}`.toUpperCase(), inquiryGroupKey: `G-${stamp}`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: stamp, currency: 'USD', status: 'DRAFT', createdBy: 'Buyer' },
    });
    inquiryId = inquiry.id;
    const order = await prisma.epcSalesOrder.create({
      data: {
        salesOrderNumber: `SO-${stamp}`, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryId, status: 'CONFIRMED',
        lines: { create: [{ lineNumber: 1, itemDescription: 'NYY 4x70', quantity: 2, quantityUom: 'KM', netPrice: 4321, lineAmount: 8642 }] },
        release: { create: { stage: 'TECHNICAL_RELEASE', createdBy: 'test', poNumber: 'PO-1', poValue: 8642, poCurrency: 'USD', poQuantityKm: 2 } },
      },
    });
    orderId = order.id;
    const { app } = await import('../../server');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    await disconnectPrisma();
  });

  it('the order release, logistics and overview answers carry quantities and no money', async () => {
    const paths = ['/order-release', `/order-release/${orderId}`, '/logistics/overview', `/sales-orders/by-inquiry/${inquiryId}`, `/sales-orders/${orderId}/revisions`, '/quotation-flow/departments/planning/quotations', '/notifications', '/inquiry-lifecycle/' + inquiryId];
    for (const path of paths) {
      const answer = await ask('planning', path);
      assert.notEqual(answer.status, 500, path);
      assert.deepEqual(moneyWithValue(answer.json), [], path);
      assert.ok(!/8642|4321/.test(answer.text), path);
    }
    const release = (await ask('planning', `/order-release/${orderId}`)).json;
    assert.equal(release.salesOrder.lines[0].quantity, 2);
    assert.equal(release.salesOrder.lines[0].lineAmount, null);
    assert.equal(release.release.po.poValue, null);
    assert.equal(release.salesOrder.figures.totalQuantityKm, 2);
    const queue = (await ask('planning', '/order-release')).json;
    assert.equal(queue.capabilities.money, false);
    const logistics = (await ask('planning', '/logistics/overview')).json;
    assert.deepEqual([logistics.pricesHidden, logistics.freightRates, logistics.counts.freightRates], [true, [], 0]);
  });

  it('Sales and the administrator still read the values', async () => {
    for (const who of ['manager', 'admin']) {
      const release = (await ask(who, `/order-release/${orderId}`)).json;
      assert.deepEqual([release.release.po.poValue, release.salesOrder.figures.totalValue], [8642, 8642], who);
    }
  });

  it('priced documents, price lists, freight rates and BOMs are refused to Planning', async () => {
    for (const path of [
      `/v2/inquiries/${inquiryId}/quotation/pdf`, `/inquiries/${inquiryId}/export`, `/v2/inquiries/${inquiryId}/customer-financial-offer`, '/v2/shipping-cost-rates', '/v2/customer-shipping-cost-rates',
      '/commercial-pricing/rules', '/quotations', '/master/boms', '/master/raw-materials', '/cable-versions', '/costing',
    ]) assert.equal((await ask('planning', path)).status, 403, path);
  });
});
