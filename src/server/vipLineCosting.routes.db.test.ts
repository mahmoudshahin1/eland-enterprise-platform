import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { signTestToken } from './auth';
import { inquiriesRouter } from './commercialRoutes';
import { drumSchedule, seedCostableMasters, type CostableMasters } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { ensureDefaultCustomerPortalPermissions } from './customerPortalPermissions';

dotenv.config();

/**
 * Owner decision, 24 Dec 2026 (3F question 3): the VIP customer reads their own cost figures in the costing answer; an ordinary customer the
 * status only, and nobody another company's. The company's own process decides, signed in as in the application. Run it on a throw-away copy.
 */
describe('The costing answer of a customer', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `VL${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const MATERIAL = new RegExp(`RM-[A-Z]+-${up}|(Conductor core|PVC insulation|PVC sheath|Unpriced compound) ${stamp}|materialBreakdown|layerTotals|consumptionPerKm|"rules"|"tiers?"|inputSnapshot|referenceSnapshot`, 'i');
  const COST = /"materialCost"|"totalCost"|"margin"|"costPerKm"/;
  type Company = { token: string; inquiry: string; line: string };
  let vip: Company;
  let ordinary: Company;
  let masters: CostableMasters;
  let server: Server;
  let base = '';

  async function company(key: string, process: 'VIP_FAST_TRACK' | 'STANDARD_WORKFLOW'): Promise<Company> {
    const prisma = getPrisma()!;
    const customer = await prisma.customer.create({ data: { code: `${key}-${up}`, name: `${key} ${stamp}`, status: 'ACTIVE', defaultInquiryProcessCode: process } });
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'CUSTOMER_USER' } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} buyer`, passwordHash: randomUUID(), userType: 'customer', customerUsers: { create: [{ customerId: customer.id, status: 'ACTIVE' }] }, roles: { create: { roleId: role.id } } },
      include: { customerUsers: true },
    });
    await ensureDefaultCustomerPortalPermissions(prisma, user.customerUsers[0].id, 'test');
    const session = await prisma.userSession.create({ data: { userId: user.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    const number = `INQ-${key}-${up}`;
    // Recorded as Standard for both: the company decides, not the record.
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number, inquiryGroupKey: number, customerId: customer.id, customerMasterId: customer.id, customerName: customer.name, projectName: number, currency: 'USD', status: 'DRAFT', incoterms: 'EXW',
        createdBy: 'test', salesReceivedAt: new Date(), commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' },
        lines: { create: [{ lineNumber: 1, materialNumber: masters.material, cableDescription: 'NYY 4x70', requestedLengthMeters: 1000, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED', drumType: masters.drums.large, drumSchedule: drumSchedule([{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }]) as object }] },
      },
      include: { lines: true },
    });
    return { token: signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: 'customer', sessionId: session.id }), inquiry: inquiry.id, line: inquiry.lines[0].id };
  }

  before(async () => {
    await ensureIdentitySeed();
    masters = await seedCostableMasters(stamp);
    vip = await company('VIP', 'VIP_FAST_TRACK');
    ordinary = await company('STD', 'STANDARD_WORKFLOW');
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/inquiries`;
  });

  after(async () => {
    server?.closeAllConnections?.();
    server?.close();
    await disconnectPrisma();
  });

  /** The three answers that hold a line's costing, for this reader and this company's line. */
  async function answers(reader: Company, of: Company) {
    const out: Array<{ path: string; status: number; text: string; costing: Record<string, any> }> = [];
    for (const [method, path] of [['POST', `/${of.inquiry}/calculate-cost`], ['POST', `/${of.inquiry}/lines/${of.line}/calculate-cost`], ['GET', `/${of.inquiry}/lines/${of.line}/costing`]] as const) {
      const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${reader.token}`, 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
      const text = await res.text();
      const json = JSON.parse(text);
      out.push({ path: `${method} ${path}`, status: res.status, text, costing: json.breakdown ?? json.result ?? json.lines?.[0]?.result });
    }
    return out;
  }

  it('the VIP customer reads the totals, the margin and the price of their line, and no material', async () => {
    for (const answer of await answers(vip, vip)) {
      assert.equal(answer.status, 200, `${answer.path} ${answer.text.slice(0, 200)}`);
      assert.ok(Number(answer.costing.totals.materialCost) > 0, `${answer.path}: the material cost`);
      const sheet = answer.costing.costSheet.result;
      assert.ok(sheet.totalCost > 0 && sheet.totalPrice > 0 && 'margin' in sheet, `${answer.path}: the cost, the price and the margin`);
      assert.doesNotMatch(answer.text, MATERIAL, answer.path);
    }
  });

  it('an ordinary customer still reads the status only', async () => {
    for (const answer of await answers(ordinary, ordinary)) {
      assert.equal(answer.status, 200, `${answer.path} ${answer.text.slice(0, 200)}`);
      assert.match(answer.text, /"READY"/, answer.path);
      assert.doesNotMatch(answer.text, COST, answer.path);
      assert.doesNotMatch(answer.text, MATERIAL, answer.path);
    }
  });

  it('no customer, VIP or not, reads the costing of another company', async () => {
    for (const [reader, of] of [[vip, ordinary], [ordinary, vip]]) {
      for (const answer of await answers(reader, of)) {
        assert.equal(answer.status, 403, answer.path);
        assert.doesNotMatch(answer.text, COST, answer.path);
      }
    }
  });
});
