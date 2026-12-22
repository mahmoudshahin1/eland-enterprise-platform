import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { drumDataSignature } from '../../domain/containerStudy/drumDataSignature';
import { resolveLineLagging } from '../../domain/lagging/laggingChoice';
import { readLineLaggingState, readQuotationLaggingMode } from '../../domain/lagging/laggingStorage';
import { readStoredPacking } from '../packing/linePackingResolve';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * R13-8A follow-up: the hash of what the container study reads from the Drum Master for the drums of one quotation: the drums of
 * every cable's drum schedule and the drums chosen by hand in a cable's packing. It is stored with the saved plan; when the Drum
 * Master changes one of those values (an empty weight, a size, or the lagged weight and sizes uploaded later) the hash differs and
 * the saved plan reads as out of date. One function builds it for the save and for every read, so both always agree.
 */
export async function currentDrumDataHash(db: Db, inquiryId: string): Promise<string> {
  const [inquiry, lines] = await Promise.all([
    db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { commercialMetadata: true } }),
    db.commercialInquiryLine.findMany({ where: { inquiryId }, select: { drumSchedule: true, packingPlan: true, configurationPayload: true } }),
  ]);
  const quotation = readQuotationLaggingMode(inquiry?.commercialMetadata);
  const codes = new Set<string>();
  const laggedCodes = new Set<string>();
  for (const l of lines) {
    const schedule = (parseInquiryDrumSchedule(l.drumSchedule)?.rows ?? []).filter((r) => r.drumCode);
    for (const r of schedule) codes.add(r.drumCode);
    // The lagged values of a drum matter only where a row of it is lagged now (the quotation, the cable or the drum row says so).
    const state = readLineLaggingState(l.configurationPayload);
    const resolved = resolveLineLagging({ quotation, lineChoice: state.choice, drumChoices: state.drumChoices, rows: schedule.map((r) => ({ drumCode: r.drumCode, cuttingLengthM: Number(r.cuttingLengthM) })) });
    resolved.rows.forEach((r) => {
      if (r.lagged) laggedCodes.add(r.drumCode);
    });
    for (const r of readStoredPacking(l.packingPlan).rows) if (r.packingKind === 'DRUM' && r.code) codes.add(r.code);
  }
  const rows = codes.size
    ? await db.drumMaster.findMany({
        where: { drumCode: { in: [...codes] } },
        select: { drumCode: true, flange: true, outerWidth: true, emptyDrumNetWeightKg: true, laggedEmptyDrumNetWeightKg: true, laggedOuterDiameterMm: true, laggedOuterWidthMm: true },
      })
    : [];
  return createHash('sha1').update(drumDataSignature([...codes], rows, laggedCodes)).digest('hex');
}
