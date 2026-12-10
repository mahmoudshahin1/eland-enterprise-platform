import { getPrisma } from './db';
import type { TechnicalOfficeRequestScopeLookups } from './technicalOfficeRequestScope';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

export const prismaTechnicalOfficeRequestScopeLookups: TechnicalOfficeRequestScopeLookups = {
  async customerExists(customerId) {
    return (await requirePrisma().customer.count({ where: { id: customerId } })) > 0;
  },
  async userExists(userId) {
    return (await requirePrisma().userAccount.count({ where: { id: userId } })) > 0;
  },
  findInquiry(inquiryId) {
    return requirePrisma().commercialInquiry.findUnique({
      where: { id: inquiryId },
      select: { id: true, customerId: true, customerMasterId: true },
    });
  },
  findInquiryLine(lineId) {
    return requirePrisma().commercialInquiryLine.findUnique({ where: { id: lineId }, select: { id: true, inquiryId: true } });
  },
  async findPrimaryAssignee(customerId) {
    const assignment = await requirePrisma().technicalOfficeCustomerAssignment.findFirst({
      where: { customerId, status: 'ACTIVE', role: 'PRIMARY' },
      select: { userId: true },
    });
    return assignment?.userId ?? null;
  },
};
