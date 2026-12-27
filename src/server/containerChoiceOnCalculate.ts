import { Prisma } from '@prisma/client';
import { containerChoiceAfterCalculate } from '../domain/containerPick';
import { getPrisma } from './db';
import { listDrums } from './masterDataRepository';

/** Writes the container of a calculated request, before its fingerprint is taken. */
export async function saveContainerChoice(inquiryId: string): Promise<void> {
  const prisma = getPrisma()!;
  const inquiry = await prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  if (!inquiry) return;
  const materials = inquiry.lines.flatMap((l) => (l.materialNumber ? [l.materialNumber] : []));
  const cables = await prisma.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true, weight: true } });
  const weights = Object.fromEntries(cables.map((c) => [c.materialNumber, Number(c.weight) || 0]));
  const meta = (inquiry.commercialMetadata || {}) as Record<string, unknown>;
  const choice = containerChoiceAfterCalculate(meta, inquiry.lines, await listDrums(), weights);
  const next: Record<string, unknown> = { ...meta };
  for (const [key, value] of Object.entries(choice)) {
    if (value == null) delete next[key];
    else next[key] = value;
  }
  await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: next as Prisma.InputJsonValue } });
}
