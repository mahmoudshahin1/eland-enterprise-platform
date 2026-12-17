/**
 * New Quotation customer picker: active customers matching a name or code, with what the form fills in
 * from the customer (contact, currency, payment terms, default region).
 */
import type { PrismaClient } from '@prisma/client';

export interface IntakeCustomerOptionDto {
  id: string;
  code: string;
  name: string;
  countryCode: string | null;
  defaultInquiryProcessCode: string;
  defaultCurrency: string | null;
  defaultMarketRegion: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' | null;
  paymentTerms: string | null;
  contacts: Array<{ id: string; name: string; isPrimary: boolean }>;
}

export async function searchIntakeCustomerOptions(prisma: PrismaClient, query: string): Promise<IntakeCustomerOptionDto[]> {
  const q = query.trim();
  const customers = await prisma.customer.findMany({
    where: {
      status: 'ACTIVE',
      ...(q
        ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { legalName: { contains: q, mode: 'insensitive' } }] }
        : {}),
    },
    orderBy: { name: 'asc' },
    take: 20,
    include: { paymentTerm: true, contacts: { where: { active: true }, orderBy: { isPrimary: 'desc' }, take: 5 } },
  });
  return customers.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    countryCode: c.countryCode ?? null,
    defaultInquiryProcessCode: c.defaultInquiryProcessCode ?? 'STANDARD_WORKFLOW',
    defaultCurrency: c.defaultCurrency ?? null,
    defaultMarketRegion: c.defaultMarketRegion ?? null,
    paymentTerms: c.paymentTerm?.name || c.paymentTerms || null,
    contacts: c.contacts.map((p) => ({ id: p.id, name: p.name, isPrimary: p.isPrimary })),
  }));
}
