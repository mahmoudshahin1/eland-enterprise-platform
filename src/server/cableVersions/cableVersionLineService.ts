/**
 * R13-10A: the cable version of one quotation line. The Technical Office engineer holding the quotation sees which version the line is made
 * with, what changed in the latest one, and may choose "Use latest". A copied or revised inquiry keeps its version: nothing moves a line to a
 * newer version except this action.
 */
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { assertLineOfInquiry, assertWritable, getTechnicalOfficeQuotation, recordTechnicalActivity, requireEngineer } from '../quotationFlowTechnicalRepository';
import { assertCanUseCableLibrary } from '../cableLibrary/cableLibraryAccess';
import { diffCableSnapshots, describeDifference, type CableVersionDifference } from '../../domain/cableVersions/cableVersionDiff';
import { cableVersionById, currentCableVersion, type CableVersionView } from './cableVersionService';
import { removedTdsWords, removeTdsOfPreviousCable } from '../lineTdsOnCableChange';

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export interface LineCableVersionView {
  lineId: string;
  materialNumber: string | null;
  pinned: CableVersionView | null;
  latest: CableVersionView | null;
  isLatest: boolean;
  /** What differs between the version the line uses and the latest one (empty when the line already uses the latest). */
  differences: CableVersionDifference[];
  bomChanged: boolean;
}

export async function describeLineCableVersion(inquiryId: string, lineId: string, actor: RequestActor): Promise<LineCableVersionView> {
  assertCanUseCableLibrary(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  if (!line.materialNumber) return { lineId, materialNumber: null, pinned: null, latest: null, isLatest: true, differences: [], bomChanged: false };
  const [pinned, latest] = await Promise.all([line.cableVersionId ? cableVersionById(line.cableVersionId) : Promise.resolve(null), currentCableVersion(line.materialNumber)]);
  const pinnedOfThisCable = pinned && pinned.materialNumber === line.materialNumber ? pinned : null;
  const isLatest = !pinnedOfThisCable || !latest || pinnedOfThisCable.id === latest.id;
  return {
    lineId,
    materialNumber: line.materialNumber,
    pinned: pinnedOfThisCable,
    latest,
    isLatest,
    differences: isLatest || !pinnedOfThisCable || !latest ? [] : diffCableSnapshots(pinnedOfThisCable.snapshot, latest.snapshot),
    bomChanged: isLatest || !pinnedOfThisCable || !latest ? false : pinnedOfThisCable.bomVersionNo !== latest.bomVersionNo,
  };
}

/**
 * "Use latest": the line moves to the cable's current version. The engineer must have seen the difference: the number of the latest version
 * they looked at is sent back and the server refuses when a newer one has appeared since. Costing of the line is marked out of date.
 */
export async function useLatestCableVersionOnLine(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  assertCanUseCableLibrary(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  if (!line.materialNumber) throw issue('INVALID_STATE', `Line ${line.lineNumber} has no Cable Master cable, so it has no cable version.`);
  const seen = Number(body.expectedLatestVersionNo);
  if (!Number.isInteger(seen) || seen < 1) throw issue('VALIDATION_FAILED', 'Look at the difference first: the latest version you saw is needed.');
  const prisma = db();
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${line.inquiryId} FOR UPDATE`;
    const fresh = await tx.commercialInquiryLine.findFirst({ where: { id: lineId, inquiryId: line.inquiryId }, select: { id: true, materialNumber: true, cableVersionId: true } });
    if (!fresh?.materialNumber) throw issue('CONFLICT', 'The line changed while you were looking. Reload.');
    const latest = await tx.cableVersion.findFirst({ where: { cableMaterialNumber: fresh.materialNumber, validTo: null } });
    if (!latest) throw issue('INVALID_STATE', `Cable ${fresh.materialNumber} has no current version.`);
    if (fresh.cableVersionId === latest.id) throw issue('INVALID_STATE', 'The line already uses the latest version.');
    if (latest.versionNo !== seen) throw issue('CONFLICT', 'A newer version of the cable appeared after you looked. Reload and check the difference again.');
    const from = fresh.cableVersionId ? await tx.cableVersion.findUnique({ where: { id: fresh.cableVersionId } }) : null;
    await tx.commercialInquiryLine.update({
      where: { id: lineId },
      // What the line was costed with is out of date now: the Costing department works it out again with the new version.
      data: { cableVersionId: latest.id, costingReadinessStatus: 'STALE', materialCost: null, costingCalculationId: null, costingRunId: null },
    });
    const removedTds = await removeTdsOfPreviousCable(tx, lineId);
    // The line of the current offer moves with it (a revision of the offer copies the line, so it must not copy the old version). The offers
    // before it keep the version they were made with.
    await tx.commercialQuotationLine.updateMany({ where: { inquiryLineId: lineId, materialNumber: fresh.materialNumber, quotation: { isCurrent: true } }, data: { cableVersionId: latest.id } });
    return { fromNo: from?.versionNo ?? null, toNo: latest.versionNo, removedTds, differences: diffCableSnapshots(from?.snapshot ?? {}, latest.snapshot) };
  });
  const changes = outcome.differences.map(describeDifference).join('; ');
  await recordTechnicalActivity(
    line.inquiryId,
    actor,
    'CABLE_VERSION_UPDATED',
    `Line ${line.lineNumber}: cable ${line.materialNumber} now uses version ${outcome.toNo}${outcome.fromNo ? ` (was version ${outcome.fromNo})` : ''}.${removedTdsWords(outcome.removedTds)}${changes ? ` ${changes}.` : ''}`.slice(0, 900)
  );
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}
