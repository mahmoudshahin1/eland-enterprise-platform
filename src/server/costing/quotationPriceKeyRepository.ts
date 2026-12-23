/** The quotation family a version belongs to, for the prices typed in that quotation (see quotationPrice.ts). */
import { getPrisma } from '../db';
import { quotationPriceKey } from '../../domain/costing/quotationPrice';

export async function quotationPriceKeyOf(inquiryId: string | null | undefined): Promise<string | null> {
  const prisma = getPrisma();
  if (!prisma || !inquiryId) return null;
  const row = await prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { customerId: true, inquiryGroupKey: true, inquiryNumber: true } });
  return row ? quotationPriceKey(row) : null;
}
