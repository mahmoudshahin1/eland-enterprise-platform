import { getPrisma } from '../db';
import { resolveCustomerScope } from '../customerScope';
import type { RequestActor } from '../auth';
import { PersistenceUnavailableError } from '../masterDataRepository';
import type { TdsActor, TdsCustomerScope, TdsServiceDeps } from './tdsService';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new PersistenceUnavailableError();
  return prisma;
}

/** Prisma-backed dependencies of the TDS service. */
export const prismaTdsServiceDeps: TdsServiceDeps = {
  async findCable(materialNumber) {
    return requirePrisma().cableMaster.findUnique({ where: { materialNumber } });
  },
  async hasApprovedMapping(materialNumber) {
    const mapping = await requirePrisma().cableEngineeringMapping.findFirst({
      where: { materialNumber, isCurrent: true, status: 'APPROVED' },
      select: { id: true },
    });
    return Boolean(mapping);
  },
  async resolveScope(actor: TdsActor): Promise<TdsCustomerScope> {
    const scope = await resolveCustomerScope(actor as RequestActor);
    return { matchKeys: scope.matchKeys, masterIds: scope.masterIds };
  },
  async materialOnCustomerInquiry(materialNumber, scope) {
    const or: Array<Record<string, unknown>> = [];
    if (scope.matchKeys.length) or.push({ customerId: { in: scope.matchKeys } });
    if (scope.masterIds.length) or.push({ customerMasterId: { in: scope.masterIds } });
    if (!or.length) return false;
    const count = await requirePrisma().commercialInquiryLine.count({
      where: { materialNumber, inquiry: { OR: or } },
    });
    return count > 0;
  },
};
