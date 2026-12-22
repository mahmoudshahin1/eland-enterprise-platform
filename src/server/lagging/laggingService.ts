import { Prisma } from '@prisma/client';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { drumRowKey, isLaggingChoice, type LaggingChoice } from '../../domain/lagging/laggingChoice';
import { QUOTATION_LAGGING_KEY, readLineLaggingState, readQuotationLaggingMode, withLineLaggingState, withQuotationLaggingMode } from '../../domain/lagging/laggingStorage';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { loadWritableInquiry, recordTechnicalActivity, requireEngineer } from '../quotationFlowTechnicalRepository';
import { QuotationFlowError } from '../quotationFlowService';

/**
 * R13-7B: the Lagging switch on the Technical Office page, at three levels: the quotation, a cable, a drum row of a cable.
 * Only the engineer who holds the quotation, or a Technical Office manager, changes it, and only while the quotation is with the
 * Technical Office and not read-only (the same rule as every other change on that page); Sales, Costing and customers are
 * refused here. Every change is written to the quotation's history. Applies to drums only (spools and coils have no lagging).
 */

const fail = (message: string, code: 'VALIDATION_FAILED' | 'NOT_FOUND' = 'VALIDATION_FAILED'): never => {
  throw new QuotationFlowError(message, code);
};

const prismaOrThrow = () => {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
};

export type LaggingLevel = 'QUOTATION' | 'LINE' | 'DRUM';

const word = (choice: LaggingChoice) => (choice === 'INHERIT' ? 'back to what it inherits' : choice === 'ON' ? 'on' : 'off');

export async function setTechnicalLagging(inquiryId: string, body: Record<string, unknown>, actor: RequestActor): Promise<void> {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const level = body.level;
  if (level !== 'QUOTATION' && level !== 'LINE' && level !== 'DRUM') return fail('Say whether the lagging is for the quotation, a cable or a drum.');
  if (!isLaggingChoice(body.choice)) return fail('The lagging choice must be on, off or inherit.');
  const choice = body.choice;
  const prisma = prismaOrThrow();

  if (level === 'QUOTATION') {
    if (choice === 'INHERIT') return fail('The quotation is either on or off.');
    const before = readQuotationLaggingMode(inquiry.commercialMetadata);
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { commercialMetadata: true } });
      await tx.commercialInquiry.update({ where: { id: inquiry.id }, data: { commercialMetadata: withQuotationLaggingMode(fresh.commercialMetadata, choice) as Prisma.InputJsonValue } });
    });
    await recordTechnicalActivity(inquiry.id, actor, 'LAGGING_SET', `Lagging for the whole quotation turned ${choice === 'ON' ? 'on' : 'off'} (it was ${before === 'ON' ? 'on' : 'off'}).`);
    return;
  }

  const lineId = typeof body.lineId === 'string' ? body.lineId : '';
  const line = lineId ? await prisma.commercialInquiryLine.findFirst({ where: { id: lineId, inquiryId: inquiry.id }, select: { id: true, lineNumber: true, configurationPayload: true, drumSchedule: true } }) : null;
  if (!line) return fail('That cable is not on this quotation.', 'NOT_FOUND');

  if (level === 'LINE') {
    const before = readLineLaggingState(line.configurationPayload);
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id }, select: { configurationPayload: true } });
      const state = readLineLaggingState(fresh.configurationPayload);
      await tx.commercialInquiryLine.update({ where: { id: line.id }, data: { configurationPayload: withLineLaggingState(fresh.configurationPayload, { ...state, choice }) as Prisma.InputJsonValue } });
    });
    await recordTechnicalActivity(inquiry.id, actor, 'LAGGING_SET', `Lagging for cable ${line.lineNumber} set ${word(choice)} (it was ${before.choice === 'INHERIT' ? 'inheriting' : before.choice === 'ON' ? 'on' : 'off'}).`);
    return;
  }

  // DRUM: the row must be a row of this cable's drum schedule.
  const key = typeof body.drumKey === 'string' ? body.drumKey.trim() : '';
  const rows = parseInquiryDrumSchedule(line.drumSchedule)?.rows ?? [];
  const row = rows.find((r) => drumRowKey(r.drumCode, Number(r.cuttingLengthM)) === key);
  if (!key || !row) return fail(`That drum is not in the drum schedule of cable ${line.lineNumber}.`, 'NOT_FOUND');
  const beforeDrum = readLineLaggingState(line.configurationPayload).drumChoices[key] ?? 'INHERIT';
  await prisma.$transaction(async (tx) => {
    const fresh = await tx.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id }, select: { configurationPayload: true } });
    const state = readLineLaggingState(fresh.configurationPayload);
    const drumChoices = { ...state.drumChoices };
    if (choice === 'INHERIT') delete drumChoices[key];
    else drumChoices[key] = choice;
    await tx.commercialInquiryLine.update({ where: { id: line.id }, data: { configurationPayload: withLineLaggingState(fresh.configurationPayload, { ...state, drumChoices }) as Prisma.InputJsonValue } });
  });
  await recordTechnicalActivity(inquiry.id, actor, 'LAGGING_SET', `Lagging for drum ${row.drumCode} (${Number(row.cuttingLengthM)} m) of cable ${line.lineNumber} set ${word(choice)} (it was ${beforeDrum === 'INHERIT' ? 'inheriting' : beforeDrum === 'ON' ? 'on' : 'off'}).`);
}

export { QUOTATION_LAGGING_KEY };
