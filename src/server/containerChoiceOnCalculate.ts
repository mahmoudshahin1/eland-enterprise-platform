import { Prisma } from '@prisma/client';
import { containerChoiceAfterCalculate, containerRefusalForLines, PICK_CONTAINER_TYPES } from '../domain/containerPick';
import { getPrisma } from './db';
import { listDrums } from './masterDataRepository';

async function loadOfInquiry(inquiryId: string) {
  const prisma = getPrisma()!;
  const inquiry = await prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  if (!inquiry) return null;
  const materials = inquiry.lines.flatMap((l) => (l.materialNumber ? [l.materialNumber] : []));
  const cables = await prisma.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true, weight: true } });
  const weights = Object.fromEntries(cables.map((c) => [c.materialNumber, Number(c.weight) || 0]));
  return { inquiry, weights, drums: await listDrums() };
}

/** A container picked by hand must take every drum of the load: the rule of the Container Study card. */
export async function assertContainerTakesLoad(inquiryId: string, picked: unknown): Promise<void> {
  const type = PICK_CONTAINER_TYPES.find((t) => t === picked);
  const load = type ? await loadOfInquiry(inquiryId) : null;
  const why = load && containerRefusalForLines(type!, load.inquiry.lines, load.drums, load.weights);
  if (why) throw Object.assign(new Error(`A ${type} cannot take this load. ${why} Choose another container.`), { code: 'VALIDATION_FAILED' });
}

/** Writes the container of a calculated request, before its fingerprint is taken. */
export async function saveContainerChoice(inquiryId: string): Promise<void> {
  const prisma = getPrisma()!;
  const load = await loadOfInquiry(inquiryId);
  if (!load) return;
  const { inquiry, weights, drums } = load;
  const meta = (inquiry.commercialMetadata || {}) as Record<string, unknown>;
  const choice = containerChoiceAfterCalculate(meta, inquiry.lines, drums, weights);
  const next: Record<string, unknown> = { ...meta };
  for (const [key, value] of Object.entries(choice)) {
    if (value == null) delete next[key];
    else next[key] = value;
  }
  await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: next as Prisma.InputJsonValue } });
}
