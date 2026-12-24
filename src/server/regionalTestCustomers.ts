/**
 * Test customers spread over the three market regions (Local, Export Europe, Export Africa), so Sales can
 * try New Quotation and the Technical Office teams get work in every region. Fictional companies.
 *
 * Idempotent: a customer is created once by its code. A later run never overwrites what an administrator
 * changed; it only fills a default region that is still empty and adds the contact only to a customer it has
 * just created or that has no active contact left.
 *
 * Test data only: never seeded into a production install unless the operator opts in to demo or test data
 * (ALLOW_DEMO_USERS / DEMO_SEED = true, or SEED_TEST_ACCOUNTS = 1), the same rule as the other test customers.
 */
import type { PrismaClient, QuotationMarketRegion, CustomerType } from '@prisma/client';
import { isDemoUserSeedAllowed } from './identityService';

export interface RegionalTestCustomer {
  code: string;
  name: string;
  legalName: string;
  countryCode: string;
  region: QuotationMarketRegion;
  type: CustomerType;
  currency: string;
  incoterm: string | null;
  paymentTerms: string;
  contact: { name: string; jobTitle: string; email: string };
}

export const REGIONAL_TEST_CUSTOMERS: readonly RegionalTestCustomer[] = [
  // Local (Egypt)
  { code: 'TC-LOC-001', name: 'Delta Power Contracting', legalName: 'Delta Power Contracting S.A.E.', countryCode: 'EG', region: 'LOCAL', type: 'EPC_CUSTOMER', currency: 'EGP', incoterm: null, paymentTerms: '30 days from invoice', contact: { name: 'Karim Mansour', jobTitle: 'Procurement Manager', email: 'procurement@deltapower.test' } },
  { code: 'TC-LOC-002', name: 'Nile Valley Electrical Supplies', legalName: 'Nile Valley Electrical Supplies Co.', countryCode: 'EG', region: 'LOCAL', type: 'DISTRIBUTOR', currency: 'EGP', incoterm: null, paymentTerms: '60 days from invoice', contact: { name: 'Mona Saeed', jobTitle: 'Purchasing Lead', email: 'purchasing@nilevalley.test' } },
  { code: 'TC-LOC-003', name: 'Red Sea Industrial Utilities', legalName: 'Red Sea Industrial Utilities S.A.E.', countryCode: 'EG', region: 'LOCAL', type: 'UTILITY', currency: 'EGP', incoterm: null, paymentTerms: '45 days from invoice', contact: { name: 'Hany Lotfy', jobTitle: 'Network Engineer', email: 'networks@redseautilities.test' } },
  { code: 'TC-LOC-004', name: 'Giza Building Systems', legalName: 'Giza Building Systems LLC', countryCode: 'EG', region: 'LOCAL', type: 'OTHER', currency: 'EGP', incoterm: null, paymentTerms: '50% advance, 50% on delivery', contact: { name: 'Yasmin Adel', jobTitle: 'Project Buyer', email: 'buyer@gizabuilding.test' } },
  // Export Europe
  { code: 'TC-EUR-001', name: 'Hanseatic Grid Contractors', legalName: 'Hanseatic Grid Contractors GmbH', countryCode: 'DE', region: 'EXPORT_EUROPE', type: 'EPC_CUSTOMER', currency: 'EUR', incoterm: 'DAP', paymentTerms: '60 days from invoice', contact: { name: 'Lena Vogt', jobTitle: 'Strategic Buyer', email: 'einkauf@hanseatic-grid.test' } },
  { code: 'TC-EUR-002', name: 'Iberia Cable Distribution', legalName: 'Iberia Cable Distribution S.L.', countryCode: 'ES', region: 'EXPORT_EUROPE', type: 'DISTRIBUTOR', currency: 'EUR', incoterm: 'CIF', paymentTerms: 'LC at sight', contact: { name: 'Javier Ortega', jobTitle: 'Purchasing Manager', email: 'compras@iberiacable.test' } },
  { code: 'TC-EUR-003', name: 'Adriatic Energy Networks', legalName: 'Adriatic Energy Networks S.p.A.', countryCode: 'IT', region: 'EXPORT_EUROPE', type: 'UTILITY', currency: 'EUR', incoterm: 'DAP', paymentTerms: '90 days from invoice', contact: { name: 'Giulia Ferri', jobTitle: 'Grid Materials Engineer', email: 'materials@adriatic-energy.test' } },
  { code: 'TC-EUR-004', name: 'Thames Electrical Wholesale', legalName: 'Thames Electrical Wholesale Ltd', countryCode: 'GB', region: 'EXPORT_EUROPE', type: 'DISTRIBUTOR', currency: 'GBP', incoterm: 'CIF', paymentTerms: '30 days from invoice', contact: { name: 'Oliver Grant', jobTitle: 'Category Buyer', email: 'buying@thames-wholesale.test' } },
  // Export Africa
  { code: 'TC-AFR-001', name: 'Great Lakes Electrical Contractors', legalName: 'Great Lakes Electrical Contractors Ltd', countryCode: 'KE', region: 'EXPORT_AFRICA', type: 'EPC_CUSTOMER', currency: 'USD', incoterm: 'CIF', paymentTerms: 'LC at sight', contact: { name: 'Wanjiru Kamau', jobTitle: 'Procurement Officer', email: 'procurement@greatlakes-electrical.test' } },
  { code: 'TC-AFR-002', name: 'Lagos Metro Cable Traders', legalName: 'Lagos Metro Cable Traders Ltd', countryCode: 'NG', region: 'EXPORT_AFRICA', type: 'DISTRIBUTOR', currency: 'USD', incoterm: 'CIF', paymentTerms: '30% advance, 70% against documents', contact: { name: 'Chinedu Okafor', jobTitle: 'Import Manager', email: 'imports@lagosmetrocable.test' } },
  { code: 'TC-AFR-003', name: 'Sahel Power Works', legalName: 'Sahel Power Works SARL', countryCode: 'SN', region: 'EXPORT_AFRICA', type: 'EPC_CUSTOMER', currency: 'EUR', incoterm: 'CIF', paymentTerms: 'LC 60 days', contact: { name: 'Aminata Diallo', jobTitle: 'Achats', email: 'achats@sahelpower.test' } },
  { code: 'TC-AFR-004', name: 'Kilimanjaro Utility Services', legalName: 'Kilimanjaro Utility Services Ltd', countryCode: 'TZ', region: 'EXPORT_AFRICA', type: 'UTILITY', currency: 'USD', incoterm: 'CIF', paymentTerms: 'LC at sight', contact: { name: 'Baraka Mushi', jobTitle: 'Stores Manager', email: 'stores@kilimanjaro-utility.test' } },
  { code: 'TC-AFR-005', name: 'Atlas Electrical Distribution', legalName: 'Atlas Electrical Distribution SARL', countryCode: 'MA', region: 'EXPORT_AFRICA', type: 'DISTRIBUTOR', currency: 'EUR', incoterm: 'CIF', paymentTerms: '50% advance, 50% against documents', contact: { name: 'Youssef Benali', jobTitle: 'Purchasing Manager', email: 'achats@atlas-electrical.test' } },
];

export interface RegionalSeedSummary {
  created: number;
  regionFilled: number;
  contactsAdded: number;
  unchanged: number;
}

const SEEDED_BY = 'seed:regional-test-customers';
export const REGIONAL_TEST_CUSTOMER_REMARKS = 'TEST DATA (fictional customer): for trying New Quotation and the regional Technical Office teams.';

type SeedEnv = Partial<Record<'NODE_ENV' | 'ALLOW_DEMO_USERS' | 'DEMO_SEED' | 'SEED_TEST_ACCOUNTS', string | undefined>>;

/** Test customers go into development databases, and into production only on an explicit demo / test-data opt-in. */
export function regionalTestCustomersAllowed(env: SeedEnv = process.env): boolean {
  if (env.NODE_ENV !== 'production') return true;
  if (isDemoUserSeedAllowed(env.ALLOW_DEMO_USERS ?? env.DEMO_SEED)) return true;
  return env.SEED_TEST_ACCOUNTS === '1' || env.SEED_TEST_ACCOUNTS === 'true';
}

/** Seeds the regional test customers when {@link regionalTestCustomersAllowed}; returns null when it skipped. */
export async function seedRegionalTestCustomersIfAllowed(
  prisma: PrismaClient,
  env: SeedEnv = process.env
): Promise<RegionalSeedSummary | null> {
  if (!regionalTestCustomersAllowed(env)) return null;
  return seedRegionalTestCustomers(prisma);
}

export async function seedRegionalTestCustomers(prisma: PrismaClient): Promise<RegionalSeedSummary> {
  const summary: RegionalSeedSummary = { created: 0, regionFilled: 0, contactsAdded: 0, unchanged: 0 };
  for (const c of REGIONAL_TEST_CUSTOMERS) {
    const existing = await prisma.customer.findUnique({ where: { code: c.code }, select: { id: true, defaultMarketRegion: true } });
    let customerId: string;
    let changed = false;
    let justCreated = false;
    if (!existing) {
      const created = await prisma.customer.create({
        data: {
          code: c.code,
          name: c.name,
          legalName: c.legalName,
          countryCode: c.countryCode,
          type: c.type,
          status: 'ACTIVE',
          defaultMarketRegion: c.region,
          defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
          defaultCurrency: c.currency,
          allowedQuotationCurrencies: Array.from(new Set([c.currency, 'USD'])),
          defaultIncoterm: c.incoterm,
          paymentTerms: c.paymentTerms,
          remarks: REGIONAL_TEST_CUSTOMER_REMARKS,
          createdBy: SEEDED_BY,
          updatedBy: SEEDED_BY,
        },
        select: { id: true },
      });
      customerId = created.id;
      justCreated = true;
      summary.created += 1;
      changed = true;
    } else {
      customerId = existing.id;
      if (!existing.defaultMarketRegion) {
        await prisma.customer.update({ where: { id: existing.id }, data: { defaultMarketRegion: c.region, updatedBy: SEEDED_BY } });
        summary.regionFilled += 1;
        changed = true;
      }
    }
    // A contact an administrator renamed or added stays the only one: the seed adds its contact only to a
    // customer it has just created, or to one that has no active contact at all.
    const needsContact =
      justCreated || (await prisma.customerContact.count({ where: { customerId, active: true } })) === 0;
    if (needsContact) {
      const anyPrimary = await prisma.customerContact.findFirst({ where: { customerId, isPrimary: true, active: true }, select: { id: true } });
      await prisma.customerContact.create({
        data: {
          customerId,
          name: c.contact.name,
          jobTitle: c.contact.jobTitle,
          email: c.contact.email,
          isPrimary: !anyPrimary,
          active: true,
          createdBy: SEEDED_BY,
          updatedBy: SEEDED_BY,
        },
      });
      summary.contactsAdded += 1;
      changed = true;
    }
    if (!changed) summary.unchanged += 1;
  }
  return summary;
}
