/**
 * Costing's scrap choice for one BOM line of a quotation line (scrap rule, scrap from drums), before Costing done.
 * Stored in the quotation's commercialMetadata (see costSheetBomScrap.ts); the costing reads it for every later
 * preview and for Costing done. The rules live in the domain module; this file loads, checks and saves.
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { checkBomScrapInput, readBomScrapChoices, withBomScrapChoice, type CostSheetBomScrapChoice } from '../../domain/costing/costSheetBomScrap';
import { hasDrumStandardLength, readDrumStandardLengths, withStandardLengths } from '../../domain/costing/costSheetDrumStandardLength';
import { loadLineWithDrumRows } from './costSheetDrumStandardLengthService';
import { resolveEffectiveBomVersion } from '../bomVersionRepository';
import { loadPinnedCableVersion } from '../cableVersions/cableVersionService';
import { loadVersionWithCosting } from '../costingPreviewService';
import { CONCURRENT_CHANGE_MESSAGE, QuotationFlowError, isConcurrentChangeAbort } from '../quotationFlowService';
import { ACTIVE_WORKFLOW } from './costSheetReferenceLoaders';

export interface BomScrapChoiceSaved {
  lineId: string;
  materialCode: string;
  /** Null: the line is back to the automatic rule and no drum scrap. */
  choice: CostSheetBomScrapChoice | null;
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

const effectiveOn = (r: { effectiveFrom: Date | null; effectiveTo: Date | null }, d: Date) =>
  (!r.effectiveFrom || r.effectiveFrom <= d) && (!r.effectiveTo || r.effectiveTo >= d);

/** The raw material codes of the cable's BOM, as the costing reads it (approved governed lines, else source lines). */
async function bomCodesOf(materialNumber: string, today: Date, cableVersionId?: string | null): Promise<string[]> {
  const prisma = prismaOrThrow();
  // R13-10A: the line's cable version decides which BOM version is read.
  const pinned = await loadPinnedCableVersion(materialNumber, cableVersionId);
  const version = await resolveEffectiveBomVersion(materialNumber, today, pinned?.bomVersionNo ?? undefined);
  const where = { cableMaterialNumber: materialNumber, ...(version != null ? { bomVersion: version } : {}) };
  const governed = await prisma.governedBomLine.findMany({ where: { ...where, status: 'APPROVED' }, select: { rawMaterialCode: true } });
  const rows = governed.length > 0 ? governed : await prisma.cableBomLine.findMany({ where, select: { rawMaterialCode: true } });
  return Array.from(new Set(rows.map((r) => r.rawMaterialCode)));
}

async function activeScrapRuleNames(today: Date): Promise<string[]> {
  const rows = await prismaOrThrow().costingScrapRule.findMany({
    where: { ruleName: { not: null }, status: 'ACTIVE', isCurrent: true, workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
    select: { ruleName: true, effectiveFrom: true, effectiveTo: true },
  });
  return rows.filter((r) => effectiveOn(r, today)).map((r) => r.ruleName as string);
}

export async function setCostingBomScrapChoice(
  inquiryId: string,
  lineId: string,
  body: unknown,
  actor: RequestActor
): Promise<BomScrapChoiceSaved> {
  const version = await loadVersionWithCosting(inquiryId, actor);
  const prisma = prismaOrThrow();
  const { line, drumRows } = await loadLineWithDrumRows(version.id, lineId);
  if (!line.materialNumber) throw new QuotationFlowError('This line has no cable chosen, so it has no BOM.', 'INVALID_STATE');
  const today = new Date();
  const [bomCodes, ruleNames] = await Promise.all([bomCodesOf(line.materialNumber.trim(), today, line.cableVersionId), activeScrapRuleNames(today)]);
  // Scrap from drums only once a drum of the line has a standard production length (else it would cost 0 % scrap).
  // A line already ticked keeps its tick (and may change its rule) after the lengths were cleared: only a new tick is refused.
  const drumScrapAvailable = (metadata: unknown) => hasDrumStandardLength(withStandardLengths(drumRows, readDrumStandardLengths(metadata, line.id)));
  const contextOf = (metadata: unknown) => ({
    bomCodes,
    ruleNames,
    drumScrapAvailable: drumScrapAvailable(metadata),
    storedChoices: readBomScrapChoices(metadata, line.id),
  });
  const checked = checkBomScrapInput(body, contextOf(version.commercialMetadata));
  if (checked.ok === false) throw new QuotationFlowError(checked.error, 'VALIDATION_FAILED');

  await prisma
    .$transaction(async (tx) => {
      // The quotation's metadata also holds the path lock: change only this key, on the row as it is now.
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
      const fresh = await tx.commercialInquiry.findUnique({ where: { id: version.id }, select: { commercialMetadata: true } });
      if (checked.choice?.drum) {
        // A standard length cleared (or the stored tick changed) since the check above: check again on the locked row.
        const again = checkBomScrapInput(body, contextOf(fresh?.commercialMetadata));
        if (again.ok === false) throw new QuotationFlowError(again.error, 'VALIDATION_FAILED');
      }
      const metadata = withBomScrapChoice(fresh?.commercialMetadata, line.id, checked.materialCode, checked.choice);
      await tx.commercialInquiry.update({ where: { id: version.id }, data: { commercialMetadata: metadata as Prisma.InputJsonValue } });
    })
    .catch((err: unknown) => {
      if (isConcurrentChangeAbort(err)) throw new QuotationFlowError(CONCURRENT_CHANGE_MESSAGE, 'CONFLICT');
      throw err;
    });
  return { lineId: line.id, materialCode: checked.materialCode, choice: checked.choice };
}
