/**
 * Item 27: a customer has a default market region (Local, Export Europe, Export Africa).
 * - The customer admin saves, lists, filters and clears it; anything else is refused.
 * - The New Quotation customer picker returns it, so the quotation's region fills in by itself.
 * - The regional test customers seed is idempotent and never overwrites an administrator's change.
 * The PostgreSQL part runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { disconnectPrisma, getPrisma } from './db';
import type { RequestActor } from './auth';
import { createCustomer, getCustomerById, listCustomers, updateCustomer } from './customerAdminRepository';
import { searchIntakeCustomerOptions } from './rfqIntakeCustomers';
import { REGIONAL_TEST_CUSTOMERS, seedRegionalTestCustomers } from './regionalTestCustomers';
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
  let customerId = '';

  after(async () => {
    const prisma = getPrisma();
    if (prisma && customerId) {
      await prisma.customerContact.deleteMany({ where: { customerId } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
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
});
