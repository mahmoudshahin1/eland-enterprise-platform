/**
 * Marks the moment an inquiry enters the Sales stage (`salesReceivedAt`). Set once and never overwritten; a
 * request that Sales had returned (outcome RETURNED) re-enters the pool with its outcome cleared.
 * Never throws: it runs after the business transition has committed.
 */
import { getPrisma } from './db';

export async function stampSalesReceived(inquiryId: string | null | undefined): Promise<void> {
  if (!inquiryId) return;
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    await prisma.commercialInquiry.updateMany({ where: { id: inquiryId, salesReceivedAt: null }, data: { salesReceivedAt: new Date() } });
    await prisma.commercialInquiry.updateMany({
      where: { id: inquiryId, salesOutcome: 'RETURNED' },
      data: { salesOutcome: null, salesOutcomeReason: null },
    });
  } catch (err) {
    console.warn('[sales-workbench] could not stamp salesReceivedAt', inquiryId, err);
  }
}
