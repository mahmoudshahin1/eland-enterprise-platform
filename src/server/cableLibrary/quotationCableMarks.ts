/**
 * What every department reads about the cables of a quotation beside the Cable Master: not added yet, returned, or corrected when it was
 * added, after the quotation was priced. The cable's number only: no material, no quantity (Sales and Planning read it too).
 */
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import type { CableMark } from '../../domain/cableLibrary/cableMark';
import { flowActorRoles } from '../../domain/quotationFlow';
import { loadVersionWithCosting } from '../costingPreviewService';
import { QuotationFlowError, requireActor } from '../quotationFlowService';
import { lineMasterStates } from './quotationCableUse';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

/** Lines still on the version they brought, while the cable was corrected at Add to master. */
const CORRECTED = { cableImportRow: { status: 'APPROVED_APPLIED' }, cableVersion: { validTo: { not: null }, status: { not: 'PROPOSED' } } } satisfies Prisma.CommercialInquiryLineWhereInput;

export async function cableMarksOf(inquiryId: string): Promise<CableMark[]> {
  const prisma = prismaOrThrow();
  const [states, corrected, lines] = await Promise.all([
    lineMasterStates(prisma, inquiryId),
    prisma.commercialInquiryLine.findMany({ where: { inquiryId, ...CORRECTED }, select: { id: true } }),
    prisma.commercialInquiryLine.findMany({ where: { inquiryId, materialNumber: { not: null } }, orderBy: { lineNumber: 'asc' }, select: { id: true, lineNumber: true, materialNumber: true } }),
  ]);
  const changed = new Set(corrected.map((l) => l.id));
  return lines.flatMap((l): CableMark[] => {
    const base = { lineId: l.id, lineNumber: l.lineNumber, materialNumber: l.materialNumber! };
    const state = states.get(l.id);
    if (state) return [{ ...base, state: state.state }];
    return changed.has(l.id) ? [{ ...base, state: 'DESIGN_CHANGED' }] : [];
  });
}

export async function readCableMarks(inquiryId: string, actor: RequestActor): Promise<{ marks: CableMark[] }> {
  requireActor(actor);
  const roles = flowActorRoles(actor);
  if (!Object.values(roles).some(Boolean)) throw new QuotationFlowError('Your role does not take part in the quotation path.', 'FORBIDDEN');
  return { marks: await cableMarksOf(inquiryId) };
}

/** Costing, while it holds the quotation, prices these cables with their corrected design. The TDS stays as it is. */
export async function priceWithCorrectedDesign(inquiryId: string, actor: RequestActor): Promise<{ lines: number[] }> {
  const version = await loadVersionWithCosting(inquiryId, actor);
  return prismaOrThrow().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
    const lines = await tx.commercialInquiryLine.findMany({ where: { inquiryId: version.id, ...CORRECTED }, orderBy: { lineNumber: 'asc' }, select: { id: true, lineNumber: true, materialNumber: true } });
    if (!lines.length) throw new QuotationFlowError('No cable of this quotation was corrected after pricing.', 'INVALID_STATE');
    for (const l of lines) {
      const now = await tx.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: l.materialNumber!, validTo: null }, select: { id: true } });
      await tx.commercialInquiryLine.update({ where: { id: l.id }, data: { cableVersionId: now.id, costingReadinessStatus: 'STALE', materialCost: null, costingCalculationId: null, costingRunId: null } });
      await tx.commercialQuotationLine.updateMany({ where: { inquiryLineId: l.id, materialNumber: l.materialNumber }, data: { cableVersionId: now.id } });
    }
    await appendServerAuditTx(tx, {
      actorId: actor.id, actorName: actor.name || actor.email, entity: 'CommercialInquiry', entityId: version.id, action: 'PRICED_WITH_CORRECTED_DESIGN',
      newValue: { lines: lines.map((l) => l.lineNumber), cables: lines.map((l) => l.materialNumber) }, message: `Costing uses the corrected design of ${lines.map((l) => l.materialNumber).join(', ')}`,
    });
    return { lines: lines.map((l) => l.lineNumber) };
  });
}
