import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken } from './auth';
import { cableAuthorityRouter, technicalOfficeRouter } from './cableAuthorityRoutes';
import { randomTestPassword } from './testCredentials';
import { DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES, ensureDefaultCustomerPortalPermissions } from './customerPortalPermissions';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Q2 regression on a real database. Two companies whose codes are substrings of each other (…-C-1 and …-C-10), each
 * with a CUSTOMER_ONLY cable and an approved custom cable, plus a GLOBAL cable:
 * - GET /api/cables/search: each customer sees GLOBAL cables and its own CUSTOMER_ONLY cable, never the other
 *   company's, whatever ?customerCode= says; staff search everything as before.
 * - GET /api/technical-office/approved-custom-cables: anonymous 401; Sales 403; a customer its own company only
 *   (?customerId= ignored); the Technical Office manager every company and may filter; an engineer only its own work.
 * - Customer users get the default customer portal permissions; a user of company C-1 whose permissions leave out
 *   CUSTOMER_PORTAL:CATALOG:VIEW gets 403 on both routes.
 * Accounts never sign in with a password: each gets a random placeholder (testCredentials) and a session token.
 */
describe('Q2: cable search visibility and approved custom cables access', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `Q2${Date.now().toString(36)}${randomBytes(2).toString('hex')}`.toUpperCase();
  let server: Server;
  let base = '';
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const materials: string[] = [];
  const toRequestIds: string[] = [];
  type Key = 'one' | 'ten';
  const company: Record<Key, { id: string; code: string; ownCable: string; approvedId: string }> = {
    one: { id: '', code: '', ownCable: '', approvedId: '' },
    ten: { id: '', code: '', ownCable: '', approvedId: '' },
  };
  const globalCable = `${stamp}G`;
  const tokens: Record<'one' | 'ten' | 'noCatalog' | 'sales' | 'toManager' | 'toEngineer', string> = {
    one: '',
    noCatalog: '',
    ten: '',
    sales: '',
    toManager: '',
    toEngineer: '',
  };
  let engineerId = '';

  async function sessionToken(user: { id: string; fullName: string; email: string | null; userType: string }) {
    const session = await getPrisma()!.userSession.create({
      data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    return signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: user.userType, sessionId: session.id });
  }

  async function createStaff(label: string, roleCode: string) {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${label}-${stamp}`.toLowerCase(),
        email: `${label}-${stamp}@test.local`.toLowerCase(),
        fullName: `${label} ${stamp}`,
        passwordHash: randomTestPassword('Q2'),
        userType: 'internal',
        roles: { create: { roleId: role.id } },
      },
    });
    userIds.push(user.id);
    return { user, token: await sessionToken(user) };
  }

  async function createCompany(key: Key, approverId: string) {
    const prisma = getPrisma()!;
    // "…-C-1" is a substring of "…-C-10": the old code-text filter let C-1 see C-10's cables.
    const code = `${stamp}-C-${key === 'one' ? '1' : '10'}`;
    const customer = await prisma.customer.create({ data: { code, name: `Company ${code}`, status: 'ACTIVE' } });
    customerIds.push(customer.id);
    const ownCable = `${stamp}${key === 'one' ? 'O1' : 'O10'}`;
    await prisma.cableMaster.create({
      data: {
        materialNumber: ownCable,
        itemCode: `${ownCable}-IC`,
        customerCode: code,
        description: `Custom cable for ${code}`,
        diameter: '20',
        weight: '900',
        visibilityScope: 'CUSTOMER_ONLY',
        ownerCustomerId: customer.id,
      },
    });
    materials.push(ownCable);
    const toRequest = await prisma.technicalOfficeRequest.create({
      data: {
        requestNumber: `TCR-${stamp}-${key}`.toUpperCase(),
        canonicalStatus: 'APPROVED',
        displayStatus: 'Approved - Custom',
        configuration: {},
        reason: 'Q2 access test',
        customerId: customer.id,
        // Only company one's request is the engineer's work.
        assignedToUserId: key === 'one' ? engineerId : null,
      },
    });
    toRequestIds.push(toRequest.id);
    const approved = await prisma.approvedCustomCable.create({
      data: {
        technicalOfficeRequestId: toRequest.id,
        customerId: customer.id,
        advarisCode: `ADV-${stamp}-${key}`.toUpperCase(),
        customerCode: code,
        description: `Approved custom cable ${code}`,
        designParameters: { note: 'Q2' },
        bomStructure: [{ material: 'Copper', kgPerKm: 100 }],
        outerDiameter: 20,
        weightKgKm: 900,
        approvedByUserId: approverId,
      },
    });
    company[key] = { id: customer.id, code, ownCable, approvedId: approved.id };
  }

  /** A buyer of company `key`: the default portal permissions, or (noCatalog) all of them but CATALOG:VIEW. */
  async function createCustomerUser(key: Key, as: 'one' | 'ten' | 'noCatalog' = key) {
    const prisma = getPrisma()!;
    const user = await prisma.userAccount.create({
      data: {
        username: `buyer-${as}-${stamp}`.toLowerCase(),
        email: `buyer-${as}-${stamp}@test.local`.toLowerCase(),
        fullName: `Buyer ${as} ${stamp}`,
        passwordHash: randomTestPassword('Q2'),
        userType: 'customer',
        customerUsers: { create: [{ customerId: company[key].id, status: 'ACTIVE' }] },
      },
      include: { customerUsers: true },
    });
    userIds.push(user.id);
    for (const link of user.customerUsers) {
      if (as === 'noCatalog') {
        await prisma.customerUserPermission.createMany({
          data: DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES.filter((code) => code !== 'CUSTOMER_PORTAL:CATALOG:VIEW').map((permissionCode) => ({
            customerUserId: link.id,
            permissionCode,
            createdBy: 'test',
          })),
        });
      } else {
        await ensureDefaultCustomerPortalPermissions(prisma, link.id, 'test');
      }
    }
    tokens[as] = await sessionToken(user);
  }

  const get = async (path: string, token?: string) => {
    const res = await fetch(`${base}${path}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
  };
  const searchedMaterials = (body: Record<string, any>) =>
    ((body.cables || []) as Array<{ materialNumber: string }>).map((c) => c.materialNumber).filter((m) => m.startsWith(stamp)).sort();
  const listedIds = (body: Record<string, any>) => ((body.cables || []) as Array<{ id: string }>).map((c) => c.id);

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    const sales = await createStaff('sales', 'SALES_MANAGER');
    const toManager = await createStaff('tomanager', 'TECHNICAL_OFFICE_MANAGER');
    const toEngineer = await createStaff('toengineer', 'TECHNICAL_OFFICE_ENGINEER');
    tokens.sales = sales.token;
    tokens.toManager = toManager.token;
    tokens.toEngineer = toEngineer.token;
    engineerId = toEngineer.user.id;
    await prisma.cableMaster.create({
      data: {
        materialNumber: globalCable,
        itemCode: `${globalCable}-IC`,
        customerCode: `${stamp}-C-1-GLOBAL`,
        description: 'Global catalog cable',
        diameter: '20',
        weight: '900',
      },
    });
    materials.push(globalCable);
    await createCompany('one', toManager.user.id);
    await createCompany('ten', toManager.user.id);
    await createCustomerUser('one');
    await createCustomerUser('ten');
    await createCustomerUser('one', 'noCatalog');

    const app = express();
    app.use(express.json());
    app.use('/api/cables', cableAuthorityRouter);
    app.use('/api/technical-office', technicalOfficeRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.approvedCustomCable.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { requestId: { in: toRequestIds } } });
    await prisma.technicalOfficeRequest.deleteMany({ where: { id: { in: toRequestIds } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: materials } } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: userIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.customerUserPermission.deleteMany({ where: { customerUser: { userAccountId: { in: userIds } } } });
    await prisma.customerUser.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await disconnectPrisma();
  });

  it('cable search: anonymous gets 401', async () => {
    assert.equal((await get(`/api/cables/search?customerCode=${encodeURIComponent(company.ten.code)}`)).status, 401);
  });

  it('cable search: customer C-1 sees its own cable and the GLOBAL one, never C-10\'s CUSTOMER_ONLY cable', async () => {
    for (const query of ['', `&customerCode=${encodeURIComponent(company.ten.code)}`, `&q=${encodeURIComponent(company.ten.code)}`, `&customerCode=${encodeURIComponent(stamp)}`]) {
      const res = await get(`/api/cables/search?pageSize=200${query}`, tokens.one);
      assert.equal(res.status, 200, `${query}: ${res.text.slice(0, 200)}`);
      const seen = searchedMaterials(res.body);
      assert.equal(seen.includes(company.ten.ownCable), false, `${query}: C-10's cable must not be visible to C-1`);
      assert.equal(res.text.includes(company.ten.ownCable), false, `${query}: no trace of C-10's cable`);
      assert.equal(res.body.customerScopeApplied, company.one.code);
    }
    const own = await get('/api/cables/search?pageSize=200', tokens.one);
    assert.deepEqual(searchedMaterials(own.body), [globalCable, company.one.ownCable].sort());
  });

  it('cable search: customer C-10 sees its own cable only (its code does not match the GLOBAL cable)', async () => {
    const res = await get(`/api/cables/search?customerCode=${encodeURIComponent(company.one.code)}&pageSize=200`, tokens.ten);
    assert.equal(res.status, 200);
    assert.deepEqual(searchedMaterials(res.body), [company.ten.ownCable]);
    assert.equal(res.body.customerScopeApplied, company.ten.code);
  });

  it('cable search: a customer without CUSTOMER_PORTAL:CATALOG:VIEW gets 403 and no cable', async () => {
    for (const query of ['', `?customerCode=${encodeURIComponent(company.one.code)}`]) {
      const res = await get(`/api/cables/search${query}`, tokens.noCatalog);
      assert.equal(res.status, 403, `${query}: ${res.text.slice(0, 200)}`);
      assert.equal(res.body.code, 'FORBIDDEN');
      assert.equal(res.text.includes(company.one.ownCable), false);
      assert.equal(res.text.includes(globalCable), false);
    }
  });

  it('cable search: staff are unchanged and see every company\'s cables', async () => {
    const res = await get(`/api/cables/search?customerCode=${encodeURIComponent(company.one.code)}&pageSize=200`, tokens.sales);
    assert.equal(res.status, 200);
    assert.deepEqual(searchedMaterials(res.body), [globalCable, company.one.ownCable, company.ten.ownCable].sort());
    assert.equal(res.body.customerScopeApplied, null);
  });

  it('approved custom cables: anonymous gets 401 and no cable', async () => {
    for (const path of ['', `?customerId=${encodeURIComponent(company.ten.id)}`]) {
      const res = await get(`/api/technical-office/approved-custom-cables${path}`);
      assert.equal(res.status, 401, path);
      assert.equal(res.text.includes(company.ten.approvedId), false);
      assert.equal(res.text.includes(company.one.approvedId), false);
    }
  });

  it('approved custom cables: Sales gets 403 and no cable', async () => {
    const res = await get(`/api/technical-office/approved-custom-cables?customerId=${encodeURIComponent(company.ten.id)}`, tokens.sales);
    assert.equal(res.status, 403);
    assert.equal(res.text.includes(company.ten.approvedId), false);
  });

  it('approved custom cables: a customer lists its own company only, also when it names the other company', async () => {
    for (const path of ['', `?customerId=${encodeURIComponent(company.ten.id)}`]) {
      const res = await get(`/api/technical-office/approved-custom-cables${path}`, tokens.one);
      assert.equal(res.status, 200, path);
      const ids = listedIds(res.body);
      assert.ok(ids.includes(company.one.approvedId), `${path}: own cable listed`);
      assert.equal(ids.includes(company.ten.approvedId), false, `${path}: never the other company`);
      assert.ok((res.body.cables as Array<{ customerId: string }>).every((c) => c.customerId === company.one.id));
    }
  });

  it('approved custom cables: a customer without CUSTOMER_PORTAL:CATALOG:VIEW gets 403 and no cable', async () => {
    const res = await get('/api/technical-office/approved-custom-cables', tokens.noCatalog);
    assert.equal(res.status, 403, res.text.slice(0, 200));
    assert.equal(res.body.code, 'FORBIDDEN');
    assert.equal(res.text.includes(company.one.approvedId), false);
  });

  it('approved custom cables: the Technical Office manager sees every company and may filter one', async () => {
    const all = await get('/api/technical-office/approved-custom-cables', tokens.toManager);
    assert.equal(all.status, 200);
    assert.ok(listedIds(all.body).includes(company.one.approvedId));
    assert.ok(listedIds(all.body).includes(company.ten.approvedId));
    const filtered = await get(`/api/technical-office/approved-custom-cables?customerId=${encodeURIComponent(company.ten.id)}`, tokens.toManager);
    assert.equal(filtered.status, 200);
    assert.deepEqual(listedIds(filtered.body), [company.ten.approvedId]);
  });

  it('approved custom cables: an engineer sees only the cable of its own assigned request', async () => {
    const res = await get('/api/technical-office/approved-custom-cables', tokens.toEngineer);
    assert.equal(res.status, 200);
    const ids = listedIds(res.body);
    assert.ok(ids.includes(company.one.approvedId));
    assert.equal(ids.includes(company.ten.approvedId), false);
  });
});
