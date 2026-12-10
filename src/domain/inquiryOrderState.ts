/**
 * An inquiry counts as "ordered" once Sales released a Sales Order or Sales Agreement for it.
 * The release is recorded on commercialMetadata, so no new Prisma status is needed.
 */
export function isInquiryOrdered(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  const record = metadata as Record<string, unknown>;
  for (const key of ['releasedSalesOrderId', 'releasedAgreementId'] as const) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return true;
  }
  return record.productionStatus === 'RELEASED_TO_PRODUCTION';
}
