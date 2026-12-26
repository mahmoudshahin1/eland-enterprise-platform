import { getPrisma } from './db';
import { isDemoFallbackAllowed } from './demoMode';
import { inquiryListWhere, type InquiryListFilter } from './commercialRepository';
import type { InquiryKpiSourceRow } from './customerListKpiService';

/** Same contract as the list queries: no database is an error, unless DEMO_MODE explicitly allows an empty result. */
function prismaOrNull() {
  const prisma = getPrisma();
  if (!prisma && !isDemoFallbackAllowed()) {
    throw new Error('PostgreSQL is not configured or not reachable.');
  }
  return prisma;
}

/**
 * Light rows for KPI counting. Same where-clause as the inquiry list (without the status filter),
 * so a KPI card and the list for that card are built from the same dataset.
 */
export async function listInquiryKpiRows(filter: InquiryListFilter): Promise<InquiryKpiSourceRow[]> {
  const prisma = prismaOrNull();
  if (!prisma) return [];
  const where = inquiryListWhere({ ...filter, status: undefined, page: undefined, pageSize: undefined });
  const sortBy = filter.sortBy || 'updatedAt';
  const sortDir = filter.sortDir || 'desc';
  return prisma.commercialInquiry.findMany({
    where,
    select: {
      id: true,
      status: true,
      isCurrent: true,
      commercialMetadata: true,
      projectName: true,
      notes: true,
      lines: { select: { cableDescription: true, itemCode: true, materialNumber: true }, orderBy: { lineNumber: 'asc' } },
    },
    orderBy: { [sortBy]: sortDir },
  });
}

/** Full list rows for one page of ids, returned in the order of `ids`. */
export async function loadInquiriesByIds(ids: string[]) {
  if (!ids.length) return [];
  const prisma = prismaOrNull();
  if (!prisma) return [];
  const rows = await prisma.commercialInquiry.findMany({
    where: { id: { in: ids } },
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      quotations: { where: { isCurrent: true } },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row));
}
