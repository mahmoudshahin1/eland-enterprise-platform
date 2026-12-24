/**
 * Item 27: a customer has a default market region (Local, Export Europe, Export Africa).
 * - The customer admin saves, lists, filters and clears it; anything else is refused.
 * - The New Quotation customer picker returns it, so the quotation's region fills in by itself.
 * - The regional test customers seed is idempotent and never overwrites an administrator's change.
 * - Those test customers never reach a production install without an explicit demo / test-data opt-in.
 * - Export Excel honours the region filter and carries a Default Region column.
 * The PostgreSQL part runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from './db';
import { signTestToken, type RequestActor } from './auth';
import { createCustomer, getCustomerById, listCustomers, updateCustomer } from './customerAdminRepository';
import { adminCustomerRouter } from './adminCustomerRoutes';
import { searchIntakeCustomerOptions } from './rfqIntakeCustomers';
import {
  REGIONAL_TEST_CUSTOMERS,
  REGIONAL_TEST_CUSTOMER_REMARKS,
  regionalTestCustomersAllowed,
  seedRegionalTestCustomers,
  seedRegionalTestCustomersIfAllowed,
} from './regionalTestCustomers';
import { parseCustomerRegion } from '../domain/customerRegion';

const hasDb = Boolean(process.env.DATABASE_URL);
const stamp = `WPH${Date.now().toString(36)}`.toUpperCase();

describe('customer default region: reading a region from a form or an import', () => {
  it('takes the code or the label in any case; empty means no region', () => {
    assert.deepEqual(parseCustomerRegion('EXPORT_EUROPE'), { region: 'EXPORT_EUROPE', error: null });
    assert.deepEqual(parseCustomerRegion('Export Africa'), { region: 'EXPORT_AFRICA', error: null });
    assert.deepEqual(parseCustomerRegion(' local '), { region: 'LOCAL', error: null });
    assert.deepEqual(parseCustomerRegion('export-europe'), { region: 'EXPORT_EUROPE', error: null });
    assert.deepEqual(parseCustomerRegion(''), { region: null, error: null });
    assert.deepEqual(parseCustomerRegion(null), { region: null, error: null });
  });

  it('refuses a value that is not one of the three regions', () => {
    const r = parseCustomerRegion('Asia');
    assert.equal(r.region, null);
    assert.match(r.error ?? '', /Local, Export Europe, Export Africa/);
  });

  it('the seed list has several customers in every region, with a currency and a country each', () => {
    for (const region of ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA'] as const) {
      const rows = REGIONAL_TEST_CUSTOMERS.filter((c) => c.region === region);
      assert.ok(rows.length >= 3, `${region} has ${rows.length}`);
      for (const c of rows) {
        assert.match(c.currency, /^[A-Z]{3}$/);
        assert.match(c.countryCode, /^[A-Z]{2}$/);
      }
    }
    assert.ok(REGIONAL_TEST_CUSTOMERS.filter((c) => c.region === 'LOCAL').every((c) => c.countryCode === 'EG'));
    assert.equal(new Set(REGIONAL_TEST_CUSTOMERS.map((c) => c.code)).size, REGIONAL_TEST_CUSTOMERS.length, 'codes are unique');
  });

  it('test customers are seeded in development, and in production only on an explicit opt-in', () => {
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'development' }), true);
    assert.equal(regionalTestCustomersAllowed({}), true);
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'production' }), false);
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'production', ALLOW_DEMO_USERS: 'false', SEED_TEST_ACCOUNTS: '0' }), false);
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'production', ALLOW_DEMO_USERS: 'true' }), true);
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'production', DEMO_SEED: 'true' }), true);
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'production', SEED_TEST_ACCOUNTS: '1' }), true);
    assert.equal(regionalTestCustomersAllowed({ NODE_ENV: 'production', SEED_TEST_ACCOUNTS: 'true' }), true);
  });
});

describe('customer default region (PostgreSQL)', { skip: !hasDb && 'DATABASE_URL is not set' }, () => {
  const admin: RequestActor = {
    id: `admin-${stamp}`,
    name: 'Region Test Admin',
    email: `admin-${stamp}@test.local`,
    userType: 'internal',
    roles: ['SYSTEM_ADMINISTRATOR'],
    permissions: {},
  };
  const code = `C-${stamp}`;
  const codeB = `C-${stamp}-B`;
  let customerId = '';
  let customerBId = '';
  const testCodes = REGIONAL_TEST_CUSTOMERS.map((c) => c.code);
  // TC-* customers that were already in this database (a seeded dev DB) stay; the ones this file creates go.
  let preexistingTestCodes = new Set<string>();

  before(async () => {
    const rows = await getPrisma()!.customer.findMany({ where: { code: { in: testCodes } }, select: { code: true } });
    preexistingTestCodes = new Set(rows.map((r) => r.code));
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const ids = [customerId, customerBId].filter(Boolean);
      await prisma.customerContact.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.customer.deleteMany({ where: { id: { in: ids } } });
      const createdHere = testCodes.filter((c) => !preexistingTestCodes.has(c));
      await prisma.customerContact.deleteMany({ where: { customer: { code: { in: createdHere } } } });
      await prisma.customer.deleteMany({ where: { code: { in: createdHere } } });
    }
    await disconnectPrisma();
  });

  it('saves the region on create (label accepted), shows it on the detail and in the list filter', async () => {
    const created = await createCustomer(admin, {
      code,
      name: `${stamp} Region Customer`,
      countryCode: 'de',
      defaultCurrency: 'eur',
      defaultMarketRegion: 'Export Europe',
      contacts: [{ name: 'Lena Test', isPrimary: true }],
    });
    customerId = created.id;
    assert.equal(created.defaultMarketRegion, 'EXPORT_EUROPE');
    assert.equal((await getCustomerById(customerId)).customer.defaultMarketRegion, 'EXPORT_EUROPE');

    const europe = await listCustomers({ q: stamp, region: 'EXPORT_EUROPE' });
    assert.deepEqual(europe.customers.map((c) => c.code), [code]);
    assert.equal((await listCustomers({ q: stamp, region: 'LOCAL' })).total, 0);
    assert.equal((await listCustomers({ q: stamp, region: 'none' })).total, 0);
  });

  it('edits and clears the region; an unknown region is refused and nothing changes', async () => {
    assert.equal((await updateCustomer(admin, customerId, { defaultMarketRegion: 'EXPORT_AFRICA' })).defaultMarketRegion, 'EXPORT_AFRICA');
    await assert.rejects(() => updateCustomer(admin, customerId, { defaultMarketRegion: 'MARS' }), /Region must be one of/);
    assert.equal((await getCustomerById(customerId)).customer.defaultMarketRegion, 'EXPORT_AFRICA');
    // A PATCH that does not mention the region keeps it.
    assert.equal((await updateCustomer(admin, customerId, { remarks: 'kept' })).defaultMarketRegion, 'EXPORT_AFRICA');
    assert.equal((await updateCustomer(admin, customerId, { defaultMarketRegion: '' })).defaultMarketRegion, null);
    assert.equal((await listCustomers({ q: stamp, region: 'none' })).total, 1);
    await updateCustomer(admin, customerId, { defaultMarketRegion: 'LOCAL' });
  });

  it('the New Quotation picker returns the customer region, country, currency and primary contact', async () => {
    const options = await searchIntakeCustomerOptions(getPrisma()!, stamp);
    const option = options.find((o) => o.id === customerId);
    assert.ok(option, 'the customer is listed');
    assert.equal(option.defaultMarketRegion, 'LOCAL');
    assert.equal(option.countryCode, 'DE');
    assert.equal(option.defaultCurrency, 'EUR');
    assert.equal(option.contacts.find((c) => c.isPrimary)?.name, 'Lena Test');
  });

  it('the regional seed is idempotent and keeps an administrator’s change', async () => {
    const prisma = getPrisma()!;
    await seedRegionalTestCustomers(prisma);
    const before = await prisma.customer.count({ where: { code: { startsWith: 'TC-' } } });
    const contactsBefore = await prisma.customerContact.count({ where: { customer: { code: { startsWith: 'TC-' } } } });

    const second = await seedRegionalTestCustomers(prisma);
    assert.deepEqual(second, { created: 0, regionFilled: 0, contactsAdded: 0, unchanged: REGIONAL_TEST_CUSTOMERS.length });
    assert.equal(await prisma.customer.count({ where: { code: { startsWith: 'TC-' } } }), before);
    assert.equal(await prisma.customerContact.count({ where: { customer: { code: { startsWith: 'TC-' } } } }), contactsBefore);

    for (const region of ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA'] as const) {
      const n = await prisma.customer.count({ where: { code: { startsWith: 'TC-' }, defaultMarketRegion: region, status: 'ACTIVE' } });
      assert.ok(n >= 3, `${region}: ${n} active test customers`);
    }

    // An administrator moved one customer to another region: the seed leaves it alone.
    await prisma.customer.update({ where: { code: 'TC-EUR-002' }, data: { defaultMarketRegion: 'LOCAL' } });
    // Another lost its region: the seed fills it again.
    await prisma.customer.update({ where: { code: 'TC-AFR-001' }, data: { defaultMarketRegion: null } });
    try {
      const third = await seedRegionalTestCustomers(prisma);
      assert.equal(third.created, 0);
      assert.equal(third.regionFilled, 1);
      assert.equal((await prisma.customer.findUnique({ where: { code: 'TC-EUR-002' } }))?.defaultMarketRegion, 'LOCAL');
      assert.equal((await prisma.customer.findUnique({ where: { code: 'TC-AFR-001' } }))?.defaultMarketRegion, 'EXPORT_AFRICA');
    } finally {
      await prisma.customer.update({ where: { code: 'TC-EUR-002' }, data: { defaultMarketRegion: 'EXPORT_EUROPE' } });
    }
  });

  it('test customers are marked as test data in their remarks', async () => {
    const prisma = getPrisma()!;
    await seedRegionalTestCustomers(prisma);
    const created = testCodes.filter((c) => !preexistingTestCodes.has(c));
    if (created.length === 0) return; // a database seeded before this change keeps its own remarks
    const rows = await prisma.customer.findMany({ where: { code: { in: created } }, select: { remarks: true } });
    assert.ok(rows.every((r) => r.remarks === REGIONAL_TEST_CUSTOMER_REMARKS));
    assert.match(REGIONAL_TEST_CUSTOMER_REMARKS, /^TEST DATA/);
  });

  it('a production seed without an opt-in creates no TC-* customers', async () => {
    const prisma = getPrisma()!;
    const contactsBefore = await prisma.customerContact.count({ where: { customer: { code: { startsWith: 'TC-' } } } });
    // Remove one test customer this file may delete, then run the production seed: nothing comes back.
    const probe = testCodes.find((c) => !preexistingTestCodes.has(c));
    if (probe) {
      await prisma.customerContact.deleteMany({ where: { customer: { code: probe } } });
      await prisma.customer.delete({ where: { code: probe } });
    }
    const before = await prisma.customer.count({ where: { code: { startsWith: 'TC-' } } });
    const skipped = await seedRegionalTestCustomersIfAllowed(prisma, { NODE_ENV: 'production' });
    assert.equal(skipped, null);
    assert.equal(await prisma.customer.count({ where: { code: { startsWith: 'TC-' } } }), before);
    if (probe) assert.equal(await prisma.customer.findUnique({ where: { code: probe } }), null);

    // With the demo opt-in the same seed puts it back.
    const optedIn = await seedRegionalTestCustomersIfAllowed(prisma, { NODE_ENV: 'production', ALLOW_DEMO_USERS: 'true' });
    assert.ok(optedIn);
    assert.equal(optedIn.created, probe ? 1 : 0);
    assert.ok((await prisma.customerContact.count({ where: { customer: { code: { startsWith: 'TC-' } } } })) >= contactsBefore - 1);
  });

  it('the seed adds no second contact after an administrator renamed the contact', async () => {
    const prisma = getPrisma()!;
    await seedRegionalTestCustomers(prisma);
    const customer = await prisma.customer.findUniqueOrThrow({ where: { code: 'TC-LOC-002' }, select: { id: true } });
    const contact = await prisma.customerContact.findFirstOrThrow({ where: { customerId: customer.id, active: true } });
    const contactsBefore = await prisma.customerContact.count({ where: { customerId: customer.id } });
    await prisma.customerContact.update({ where: { id: contact.id }, data: { name: `Renamed ${stamp}` } });
    try {
      const run = await seedRegionalTestCustomers(prisma);
      assert.equal(run.contactsAdded, 0);
      assert.equal(await prisma.customerContact.count({ where: { customerId: customer.id } }), contactsBefore);

      // Once no active contact is left, the seed adds its contact again as the primary one.
      await prisma.customerContact.updateMany({ where: { customerId: customer.id }, data: { active: false } });
      const refill = await seedRegionalTestCustomers(prisma);
      assert.equal(refill.contactsAdded, 1);
      const active = await prisma.customerContact.findMany({ where: { customerId: customer.id, active: true } });
      assert.equal(active.length, 1);
      assert.equal(active[0].isPrimary, true);
      await prisma.customerContact.delete({ where: { id: active[0].id } });
    } finally {
      await prisma.customerContact.update({ where: { id: contact.id }, data: { name: contact.name, active: true } });
      await prisma.customerContact.updateMany({ where: { customerId: customer.id, id: { not: contact.id } }, data: { active: contact.active } });
    }
  });

  it('Export Excel keeps the region filter and has a Default Region column', async () => {
    const created = await createCustomer(admin, {
      code: codeB,
      name: `${stamp} Region Customer B`,
      countryCode: 'KE',
      defaultCurrency: 'USD',
      defaultMarketRegion: 'EXPORT_AFRICA',
    });
    customerBId = created.id;
    const app = express();
    app.use('/api/admin', adminCustomerRouter);
    const server: http.Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = (server.address() as { port: number }).port;
    const token = signTestToken(admin);
    const sheetOf = async (query: string) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/admin/customers/export?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const wb = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
      return XLSX.utils.sheet_to_json(wb.Sheets.Customer_Master, { header: 1 }) as unknown[][];
    };
    try {
      const all = await sheetOf(`q=${encodeURIComponent(stamp)}`);
      const regionCol = (all[0] as string[]).indexOf('Default Region');
      assert.ok(regionCol >= 0, 'Default Region column');
      const byCode = new Map(all.slice(1).map((r) => [r[0], r[regionCol]]));
      assert.equal(byCode.get(code), 'Local');
      assert.equal(byCode.get(codeB), 'Export Africa');

      const africa = await sheetOf(`q=${encodeURIComponent(stamp)}&region=EXPORT_AFRICA`);
      assert.deepEqual(africa.slice(1).map((r) => r[0]), [codeB]);
      const none = await sheetOf(`q=${encodeURIComponent(stamp)}&region=none`);
      assert.equal(none.length, 1, 'header only');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
