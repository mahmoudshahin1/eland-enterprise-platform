/**
 * Costing's standard production length of one drum row of a cable line, before Costing done (OneFlow drum schedule
 * `cut`). Stored in the quotation's commercialMetadata (see costSheetDrumStandardLength.ts); the costing reads it for
 * every later preview, and Costing done copies it onto the drum plan lines. The rules live in the domain module; this
 * file loads, checks and saves, with the same authorization as the BOM scrap choice.
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { technicalDrumRows } from '../../domain/costingDonePlan';
import { effectiveLineTolerance } from '../../domain/technicalOfficeLine';
import { checkDrumStandardLengthInput, withDrumStandardLength } from '../../domain/costing/costSheetDrumStandardLength';
import { loadVersionWithCosting } from '../costingPreviewService';
import { CONCURRENT_CHANGE_MESSAGE, QuotationFlowError, isConcurrentChangeAbort } from '../quotationFlowService';

export interface DrumStandardLengthSaved {
  lineId: string;
  drumCode: string;
  cuttingLengthM: number;
  /** Null: the row has no standard length any more (its drums give no scrap). */
  standardLengthM: number | null;
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

/** A cable line of the quotation version with the Technical Office's drum rows (Cutting & Drums), or NOT_FOUND. */
export async function loadLineWithDrumRows(versionId: string, lineId: string) {
  const line = await prismaOrThrow().commercialInquiryLine.findFirst({
    where: { id: lineId, inquiryId: versionId },
    select: {
      id: true,
      materialNumber: true,
      cableVersionId: true,
      drumSchedule: true,
      cableTolerancePercent: true,
      configurationPayload: true,
    },
  });
  if (!line) throw new QuotationFlowError('This cable line is not on the quotation.', 'NOT_FOUND');
  return { line, drumRows: technicalDrumRows(line.drumSchedule, effectiveLineTolerance(line)).rows };
}

export async function setCostingDrumStandardLength(
  inquiryId: string,
  lineId: string,
  body: unknown,
  actor: RequestActor
): Promise<DrumStandardLengthSaved> {
  const version = await loadVersionWithCosting(inquiryId, actor);
  const { line, drumRows } = await loadLineWithDrumRows(version.id, lineId);
  if (drumRows.length === 0) throw new QuotationFlowError('The Technical Office saved no drums for this cable line.', 'INVALID_STATE');
  const checked = checkDrumStandardLengthInput(body, drumRows);
  if (checked.ok === false) throw new QuotationFlowError(checked.error, 'VALIDATION_FAILED');

  const prisma = prismaOrThrow();
  await prisma
    .$transaction(async (tx) => {
      // The quotation's metadata also holds the path lock and the scrap choices: change only this key, on the row as it is now.
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
      const fresh = await tx.commercialInquiry.findUnique({ where: { id: version.id }, select: { commercialMetadata: true } });
      const metadata = withDrumStandardLength(fresh?.commercialMetadata, line.id, checked.key, checked.standardLengthM);
      await tx.commercialInquiry.update({ where: { id: version.id }, data: { commercialMetadata: metadata as Prisma.InputJsonValue } });
    })
    .catch((err: unknown) => {
      if (isConcurrentChangeAbort(err)) throw new QuotationFlowError(CONCURRENT_CHANGE_MESSAGE, 'CONFLICT');
      throw err;
    });
  return { lineId: line.id, drumCode: checked.drumCode, cuttingLengthM: checked.cuttingLengthM, standardLengthM: checked.standardLengthM };
}
