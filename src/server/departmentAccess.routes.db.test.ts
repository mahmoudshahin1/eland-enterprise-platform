import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { createCostFixture, type CostFixture } from '../testSupport/customerCostFixture';
import { signTestToken, type RequestActor } from './auth';
import { deleteSalesTeams, joinSalesTeam, seedCostableMasters, testPerson } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

/**
 * Owner decisions of 26 December 2026, tried on the running application with one account of every kind: each department reads its own data only,
 * Sales opens its own quotations and its region's and changes only its own, and a customer never reaches another company's records or cables.
 * The database is left as it is: run it on a throw-away copy.
 */
describe('Every department and every customer stays in its own part of the server', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `DA${Date.now().toString(36)}`;
  const tokens: Record<string, string> = {};
  const people: Record<string, RequestActor> = {};
  const ids: Record<string, string> = {};
  let fixture: CostFixture;
  let server: Server;
  let base = '';
  const previousVercel = process.env.VERCEL;

  async function signedIn(key: string, role: string): Promise<RequestActor> {
    const person = await testPerson(stamp, key, role);
    const session = await getPrisma()!.userSession.create({ data: { userId: person.id!, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[key] = signTestToken({ ...person, sessionId: session.id });
    people[key] = person;
    return person;
  }

  /** A quotation with one line, made by `owner` (a Sales user) or by nobody in Sales. */
  async function quotation(key: string, region: 'LOCAL' | 'EXPORT_EUROPE', owner: RequestActor | null) {
    const number = `INQ-${stamp}-${key}`.toUpperCase();
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, inquiryGroupKey: number, customerId: fixture.a.code, customerMasterId: fixture.a.customerId, customerName: fixture.a.name, projectName: `${stamp} ${key}`, currency: 'USD', status: 'DRAFT',
        marketRegion: region, createdBy: owner?.name ?? 'Buyer', salesAssigneeUserId: owner?.id ?? null, commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION', ...(owner ? { submittedToSales: true } : {}) },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x70', requestedLengthMeters: 1000, requestedQuantity: 1 }] },
      },
      include: { lines: true },
    });
    ids[key] = row.id;
    ids[`${key}Line`] = row.lines[0].id;
  }

  const ask = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, json: (text.startsWith('{') ? JSON.parse(text) : {}) as Record<string, unknown> };
  };
  const statuses = async (method: string, path: string, who: string[]) => Object.fromEntries(await Promise.all(who.map(async (key) => [key, (await ask(key, method, path)).status])));

  before(async () => {
    process.env.VERCEL = '1';
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    fixture = await createCostFixture(prisma);
    tokens.customer = fixture.a.token;
    tokens.otherCustomer = fixture.b.token;
    tokens.vip = fixture.vip.token;
    for (const [key, role] of [['rep', 'SALES_REPRESENTATIVE'], ['mate', 'SALES_REPRESENTATIVE'], ['euroRep', 'SALES_REPRESENTATIVE'], ['manager', 'SALES_MANAGER'], ['engineer', 'TECHNICAL_OFFICE_ENGINEER'], ['costing', 'COSTING_USER'], ['procurement', 'PROCUREMENT_MANAGER'], ['planning', 'PLANNING_USER'], ['finance', 'FINANCE_MANAGER'], ['viewer', 'REPORT_VIEWER'], ['admin', 'SYSTEM_ADMINISTRATOR']] as const) await signedIn(key, role);
    const local = await joinSalesTeam(stamp, people.manager, 'LOCAL');
    for (const key of ['rep', 'mate']) await prisma.orgTeamMember.create({ data: { teamId: local, userId: people[key].id!, position: 'MEMBER' } });
    await joinSalesTeam(stamp, people.euroRep, 'EXPORT_EUROPE');
    await quotation('mine', 'LOCAL', people.rep);
    await quotation('europe', 'EXPORT_EUROPE', people.euroRep);
    await quotation('unowned', 'EXPORT_EUROPE', null);
    const masters = await seedCostableMasters(stamp);
    ids.material = masters.material;
    ids.rawMaterial = masters.rawMaterials[0];
    // A cable made for company B only, with its files.
    ids.privateCable = `PRIV-${stamp}`.toUpperCase();
    await prisma.cableMaster.create({ data: { materialNumber: ids.privateCable, itemCode: ids.privateCable, customerCode: ids.privateCable, description: `Private cable ${stamp}`, diameter: 30, weight: 900, approvalStatus: 'APPROVED', visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: fixture.b.customerId } });
    await prisma.cableMasterAttachment.create({ data: { materialNumber: ids.privateCable, fileName: 'sheet.pdf', mimeType: 'application/pdf', byteSize: 9, content: Buffer.from('%PDF-1.4x'), kind: 'TECHNICAL_OFFER' } as never });
    const { app } = await import('../../server');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await deleteSalesTeams(stamp).catch(() => undefined);
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    await disconnectPrisma();
  });

  it('costs and material prices are answered to Costing, prices to Procurement too', async () => {
    const who = ['rep', 'engineer', 'costing', 'procurement', 'planning', 'finance', 'viewer', 'admin', 'customer'];
    assert.deepEqual(await statuses('GET', '/costing', who), { rep: 403, engineer: 403, costing: 200, procurement: 403, planning: 403, finance: 403, viewer: 403, admin: 200, customer: 403 });
    assert.deepEqual(await statuses('GET', '/master/raw-material-prices', who), { rep: 403, engineer: 403, costing: 200, procurement: 200, planning: 403, finance: 403, viewer: 403, admin: 200, customer: 403 });
    assert.deepEqual(await statuses('GET', '/quotations', ['engineer', 'costing', 'procurement', 'planning', 'viewer']), { engineer: 403, costing: 403, procurement: 403, planning: 403, viewer: 403 });
    assert.deepEqual(await statuses('GET', '/order-release', ['procurement', 'planning', 'finance', 'rep']), { procurement: 403, planning: 200, finance: 200, rep: 200 });
    assert.deepEqual(await statuses('GET', '/notifications/emails', who), { rep: 403, engineer: 403, costing: 403, procurement: 403, planning: 403, finance: 403, viewer: 403, admin: 200, customer: 403 });
  });

  it('the Technical Office reads the materials without their prices', async () => {
    const material = async (who: string) => ((await ask(who, 'GET', '/master/raw-materials')).json.rawMaterials as Array<Record<string, unknown>>).find((m) => m.rawMaterialCode === ids.rawMaterial)!;
    const forEngineer = await material('engineer');
    assert.equal(forEngineer.price, null);
    assert.equal(forEngineer.priceHidden, true);
    assert.equal(forEngineer.uom, 'kg');
    const forCosting = await material('costing');
    assert.equal(Number(forCosting.price), 9.2);
    assert.equal(forCosting.priceHidden, undefined);
    assert.equal((await ask('engineer', 'GET', '/master/source-files/Raw%20Material%20List.xlsx')).status, 403);
  });

  it('Sales opens its own quotations and its region\'s, and changes only its own', async () => {
    const pages = ['/inquiries/:id', '/v2/inquiries/:id', '/v2/inquiries/:id/quotation', '/quotation-flow/quotations/:id', '/quotation-flow/quotations/:id/files'];
    for (const page of pages) {
      assert.deepEqual(await statuses('GET', page.replace(':id', ids.mine), ['rep', 'mate', 'euroRep', 'manager']), { rep: 200, mate: 200, euroRep: 403, manager: 200 }, page);
      assert.equal((await ask('rep', 'GET', page.replace(':id', ids.europe))).status, 403, page);
    }
    const rename = (who: string, key: string) => ask(who, 'PATCH', `/inquiries/${ids[key]}`, { projectName: `${stamp} ${key} by ${who}` });
    assert.equal((await rename('mate', 'mine')).status, 403);
    assert.equal((await rename('euroRep', 'mine')).status, 403);
    // It was sent to the Technical Office, so its own rule answers its owner and the region's manager (409): they pass this one.
    assert.equal((await rename('rep', 'mine')).status, 409);
    assert.equal((await rename('manager', 'mine')).status, 409);
    assert.equal((await rename('manager', 'europe')).status, 403);
    assert.equal((await ask('euroRep', 'POST', `/inquiries/${ids.mine}/cancel`, { reason: 'not mine' })).status, 403);
    // Named in the body or the query instead of the path, it is the same quotation.
    assert.equal((await ask('euroRep', 'POST', '/v2/container-studies', { inquiryId: ids.mine })).status, 403);
    assert.equal((await ask('euroRep', 'GET', `/sales-agreements?inquiryId=${ids.mine}`)).status, 403);
    assert.notEqual((await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: ids.mine } })).status, 'CANCELLED');
  });

  it('a quotation nobody in Sales owns yet is open to its own region of Sales; other departments keep their own rules', async () => {
    // Owner change of 27 December (Sales is split by region): the unowned Europe quotation is not the Local rep's.
    assert.equal((await ask('euroRep', 'GET', `/inquiries/${ids.unowned}`)).status, 200);
    assert.equal((await ask('rep', 'GET', `/inquiries/${ids.unowned}`)).status, 403);
    assert.equal((await ask('engineer', 'GET', `/quotation-flow/quotations/${ids.mine}`)).status, 200);
    assert.equal((await ask('costing', 'GET', `/quotation-flow/quotations/${ids.mine}`)).status, 200);
  });

  it('the lists of Sales name nothing whose page is refused', async () => {
    const seen = async (who: string, path: string) => {
      const { text, status } = await ask(who, 'GET', path);
      assert.equal(status, 200, path);
      return { mine: text.includes(ids.mine), europe: text.includes(ids.europe) };
    };
    for (const path of [`/quotation-flow/sales/quotations?scope=all&search=${stamp}&pageSize=100`, `/inquiries?search=${stamp}&pageSize=100`, `/v2/inquiries?search=${stamp}&pageSize=100`]) {
      assert.deepEqual(await seen('rep', path), { mine: true, europe: false }, path);
      assert.deepEqual(await seen('euroRep', path), { mine: false, europe: true }, path);
      assert.deepEqual(await seen('admin', path), { mine: true, europe: true }, path);
    }
  });

  it('a customer cannot put another company\'s cable on a request, and gets none of its files', async () => {
    const quotationOfA = ids.unowned;
    const add = await ask('customer', 'POST', `/inquiries/${quotationOfA}/lines`, { materialNumber: ids.privateCable.toLowerCase(), requestedQuantity: 1 });
    assert.equal(add.status, 403, add.text);
    const patch = await ask('customer', 'PATCH', `/inquiries/${quotationOfA}/lines/${ids.unownedLine}`, { materialNumber: ids.privateCable });
    assert.equal(patch.status, 403, patch.text);
    assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { materialNumber: { equals: ids.privateCable, mode: 'insensitive' } } }), 0);
    assert.equal((await ask('customer', 'POST', '/cables/evaluate', { materialNumber: ids.privateCable })).text.includes(`Private cable ${stamp}`), false);
    // Its own company's request still takes a cable everybody may order.
    assert.equal((await ask('customer', 'POST', `/inquiries/${quotationOfA}/lines`, { materialNumber: ids.material, requestedQuantity: 1 })).status, 201);
  });

  it('a stored file is served by its id only when it is a document of the reader\'s company', async () => {
    const prisma = getPrisma()!;
    const file = (name: string) => prisma.storedFile.create({ data: { storageKey: `${stamp}-${name}`, fileName: name, mimeType: 'text/plain', sizeBytes: 1, sha256: 'x', ownerCustomerId: fixture.a.customerId } });
    const loose = await file('bom.txt');
    assert.equal((await ask('customer', 'GET', `/files/${loose.id}`)).status, 403);
    assert.equal((await ask('rep', 'GET', `/files/${loose.id}`)).status, 403);
  });

  it('an ordinary customer reads the price of an offer only once it is issued; the VIP customer prices for themselves', async () => {
    const prisma = getPrisma()!;
    const read = async (who: string, company: 'a' | 'vip') => {
      const c = fixture[company];
      const pages = [`/v2/inquiries/${c.ids.v2Inquiry}/quotation`, `/quotations/${c.ids.v2Quotation}`, `/customer/quotations/${c.ids.v2Quotation}`, `/inquiries/${c.ids.v2Inquiry}`, `/customer/inquiries/${c.ids.v2Inquiry}`, `/v2/inquiries/${c.ids.v2Inquiry}/customer-financial-offer`, `/v2/customer-financial-offers/${c.ids.offer}`, `/inquiries/${c.ids.v2Inquiry}/versions`, '/inquiries', '/quotations', '/customer/inquiries', '/customer/quotations'];
      return Promise.all(pages.map(async (page) => `${page} ${(await ask(who, 'GET', page)).text}`));
    };
    const price = /11045\.5|5522\.75/;
    for (const text of (await read('customer', 'a')).slice(0, 7)) assert.match(text, price);
    await prisma.commercialQuotation.updateMany({ where: { id: { in: [fixture.a.ids.v2Quotation, fixture.vip.ids.v2Quotation] } }, data: { issuedAt: null } });
    for (const text of await read('customer', 'a')) assert.doesNotMatch(text, price);
    assert.match((await read('vip', 'vip'))[0], price);
    assert.equal((await ask('otherCustomer', 'GET', `/quotations/${fixture.a.ids.v2Quotation}`)).status, 403);
  });

  it('what a portal user\'s company took away from them is refused on every page', async () => {
    const link = await getPrisma()!.customerUser.findFirstOrThrow({ where: { userAccountId: fixture.b.userId } });
    await getPrisma()!.customerUserPermission.updateMany({ where: { customerUserId: link.id, permissionCode: 'CUSTOMER_PORTAL:QUOTATION:VIEW' }, data: { active: false } });
    for (const path of ['/customer/quotations', `/customer/quotations/${fixture.b.ids.v2Quotation}`, '/quotations', `/quotations/${fixture.b.ids.v2Quotation}`, `/v2/inquiries/${fixture.b.ids.v2Inquiry}/quotation`, `/v2/inquiries/${fixture.b.ids.v2Inquiry}/customer-financial-offer`, `/sales-orders/${fixture.b.ids.salesOrder}`]) assert.equal((await ask('otherCustomer', 'GET', path)).status, 403, path);
    for (const path of [`/customer/inquiries/${fixture.b.ids.v2Inquiry}`, `/inquiries/${fixture.b.ids.v2Inquiry}`]) assert.equal((await ask('otherCustomer', 'GET', path)).status, 200, path);
    await getPrisma()!.customerUserPermission.updateMany({ where: { customerUserId: link.id, permissionCode: { startsWith: 'CUSTOMER_PORTAL:INQUIRY:' } }, data: { active: false } });
    for (const path of ['/inquiries', `/inquiries/${fixture.b.ids.v2Inquiry}`, `/v2/inquiries/${fixture.b.ids.v2Inquiry}`]) assert.equal((await ask('otherCustomer', 'GET', path)).status, 403, path);
    assert.equal((await ask('otherCustomer', 'POST', '/inquiries', { projectName: 'x' })).status, 403);
  });

  it('what the server writes on a quotation is not taken from the screen when it is made', async () => {
    const made = await ask('customer', 'POST', '/inquiries', { projectName: stamp, commercialMetadata: { customerReference: 'x', headerLocked: true, acceptedAt: '2020-01-01', quotationFlowLock: { by: 'me' }, shippingCost: 1, inquiryProcessCode: 'VIP_FAST_TRACK' } });
    assert.equal(made.status, 201);
    const row = await getPrisma()!.commercialInquiry.findFirstOrThrow({ where: { projectName: stamp }, orderBy: { createdAt: 'desc' } });
    const metadata = row.commercialMetadata as Record<string, unknown>;
    for (const key of ['headerLocked', 'acceptedAt', 'quotationFlowLock', 'shippingCost']) assert.equal(key in metadata, false, key);
    assert.equal(metadata.inquiryProcessCode, 'STANDARD_WORKFLOW');
  });

  it('a colleague\'s notification is not marked read, and a direct order with its own price is a Sales manager\'s', async () => {
    const note = await getPrisma()!.userNotification.create({ data: { userAccountId: people.costing.id!, title: 't', message: 'm', eventCode: 'X' } });
    assert.equal((await ask('rep', 'POST', `/notifications/${note.id}/read`)).status, 403);
    assert.equal((await ask('costing', 'POST', `/notifications/${note.id}/read`)).status, 200);
    assert.equal((await ask('rep', 'POST', '/sales-orders/direct-mts', {})).status, 403);
    assert.notEqual((await ask('manager', 'POST', '/sales-orders/direct-mts', {})).status, 403);
  });
});
