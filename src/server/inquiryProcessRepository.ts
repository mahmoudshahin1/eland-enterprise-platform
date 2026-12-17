import { getPrisma } from './db';
import {
  SYSTEM_DEFAULT_INQUIRY_PROCESS,
  resolveInquiryProcessFromCustomer,
  type ResolvedInquiryProcess,
} from '../domain/inquiryProcessResolver';

/**
 * Reads a customer's default inquiry process from the database. Kept on the server side so the
 * shared domain resolver stays free of database imports (it is also bundled into the browser).
 */
export async function resolveInquiryProcess(
  customerMasterId: string | null | undefined
): Promise<ResolvedInquiryProcess> {
  if (!customerMasterId) return SYSTEM_DEFAULT_INQUIRY_PROCESS;

  const prisma = getPrisma();
  if (!prisma) return SYSTEM_DEFAULT_INQUIRY_PROCESS;

  const customer = await prisma.customer.findUnique({
    where: { id: customerMasterId },
    select: {
      id: true,
      defaultInquiryProcessCode: true,
      customerGroup: {
        select: { defaultInquiryProcessCode: true },
      },
      classification: {
        select: { defaultInquiryProcessCode: true },
      },
      segment: {
        select: { defaultInquiryProcessCode: true },
      },
    },
  });

  return resolveInquiryProcessFromCustomer(customer);
}
