/** The VAT rates Admin keeps (one general, one per customer) and the rate kept on a quotation. */
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { QUOTATION_VAT_META_KEY, readQuotationVat, vatRate, type QuotationVat } from '../../domain/salesTerms';

export const VAT_RATES_SETTING_KEY = 'commercial.vatRates';

export interface VatRates {
  general: number | null;
  /** By customer id. A customer's own rate wins over the general one. */
  customers: Record<string, number>;
}

export const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

type Db = Prisma.TransactionClient;
type CustomerKeys = { marketRegion?: string | null; customerId: string; customerMasterId?: string | null };

export async function readVatRates(db: Db = requirePrisma()): Promise<VatRates> {
  const row = await db.adminSetting.findUnique({ where: { key: VAT_RATES_SETTING_KEY } });
  const value = record(row?.valueJson);
  const customers: Record<string, number> = {};
  for (const [id, raw] of Object.entries(record(value.customers))) {
    const rate = vatRate(raw);
    if (rate !== null) customers[id] = rate;
  }
  return { general: vatRate(value.general), customers };
}

/** The rate the settings give this customer now; VAT is on Local quotations only. */
export function settingsVat(rates: VatRates, inquiry: CustomerKeys): QuotationVat | null {
  if (inquiry.marketRegion !== 'LOCAL') return null;
  const own = rates.customers[inquiry.customerMasterId ?? ''] ?? rates.customers[inquiry.customerId];
  if (own !== undefined) return { ratePercent: own, source: 'CUSTOMER' };
  return rates.general === null ? null : { ratePercent: rates.general, source: 'GENERAL' };
}

/** The rate on this quotation: Costing's own, else the one kept when it was priced, else the settings' current one. */
export function appliedVat(rates: VatRates, inquiry: CustomerKeys & { commercialMetadata?: unknown }): QuotationVat | null {
  if (inquiry.marketRegion !== 'LOCAL') return null;
  return readQuotationVat(inquiry.commercialMetadata) ?? settingsVat(rates, inquiry);
}

/** When Sales prices: the rate is kept on the quotation, so a later change in the settings leaves it alone. */
export async function stampQuotationVat(db: Db, inquiryId: string): Promise<void> {
  await db.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} FOR UPDATE`;
  const inquiry = await db.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { marketRegion: true, customerId: true, customerMasterId: true, commercialMetadata: true } });
  const kept = readQuotationVat(inquiry.commercialMetadata);
  if (kept?.source === 'COSTING') return;
  const next = settingsVat(await readVatRates(db), inquiry);
  if ((kept?.ratePercent ?? null) === (next?.ratePercent ?? null) && kept?.source === next?.source) return;
  const { [QUOTATION_VAT_META_KEY]: _old, ...metadata } = record(inquiry.commercialMetadata);
  await db.commercialInquiry.update({
    where: { id: inquiryId },
    data: { commercialMetadata: { ...metadata, ...(next ? { [QUOTATION_VAT_META_KEY]: next } : {}) } as unknown as Prisma.InputJsonValue },
  });
}
