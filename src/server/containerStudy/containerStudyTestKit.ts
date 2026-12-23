import type { RequestActor } from '../auth';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { getPrisma } from '../db';
import { getTechnicalContainerStudy, saveTechnicalContainerPlan } from './containerStudyService';

/** Test helpers only: save the plan the system recommends (the way the Save plan button does), or an empty arrangement for a refusal that comes before the checks. */
export const EMPTY_ARRANGEMENT = { arrangement: { containers: [{ typeCode: '40HQ', units: [] }], stuffing: 'Rolling' } };

export async function saveRecommendedContainerPlan(inquiryId: string, actor: RequestActor) {
  const study = await getTechnicalContainerStudy(inquiryId, actor);
  const option = study.options.find((o) => o.recommended);
  if (!option) throw new Error('The study has no recommended plan (no drums on the quotation?).');
  return saveTechnicalContainerPlan(inquiryId, actor, { arrangement: option.plan.arrangement });
}

/** Test helper only: gives every cable line of the quotation that has none a drum schedule (two drums of 500 m), so a container plan exists. */
export async function ensureLineDrums(inquiryId: string): Promise<void> {
  const prisma = getPrisma()!;
  const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, select: { id: true, drumSchedule: true } });
  for (const l of lines) {
    if ((parseInquiryDrumSchedule(l.drumSchedule)?.rows ?? []).length > 0) continue;
    await prisma.commercialInquiryLine.update({
      where: { id: l.id },
      data: { drumSchedule: { cableTolerancePercent: 1, source: 'MANUAL', rows: [{ drumCode: 'TESTKIT-D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }] } },
    });
  }
}
