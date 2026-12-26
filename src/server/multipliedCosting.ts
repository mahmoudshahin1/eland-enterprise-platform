import type { PrismaClient } from '@prisma/client';
import { isInquirySentOrSubmitted } from '../domain/inquiryPortalLifecycle';
import { canCalculateInquiry } from '../domain/inquiryProcessCommands';

/**
 * Before 26 Dec a line on several drums was costed once per drum: its costing run has a quantity above 1. Calculate
 * costs such a line again, and an unissued VIP offer does not go on until it has.
 */
export async function costedPerDrumLineIds(prisma: PrismaClient, lines: ReadonlyArray<{ id: string; costingRunId: string | null }>): Promise<Set<string>> {
  const runIds = lines.map((l) => l.costingRunId).filter((id): id is string => Boolean(id));
  if (runIds.length === 0) return new Set();
  const runs = await prisma.costingRun.findMany({ where: { id: { in: runIds }, quantity: { gt: 1 } }, select: { id: true } });
  const stale = new Set(runs.map((r) => r.id));
  return new Set(lines.filter((l) => l.costingRunId && stale.has(l.costingRunId)).map((l) => l.id));
}

export async function assertNotCostedPerDrum(
  prisma: PrismaClient,
  inquiry: { id: string; status?: string | null; commercialMetadata?: unknown }
): Promise<void> {
  if (!canCalculateInquiry(inquiry)) return;
  const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: inquiry.id }, select: { id: true, lineNumber: true, costingRunId: true } });
  const stale = await costedPerDrumLineIds(prisma, lines);
  if (stale.size === 0) return;
  const numbers = lines.filter((l) => stale.has(l.id)).map((l) => l.lineNumber).sort((a, b) => a - b);
  // A version already sent to Sales cannot be calculated: its copy can.
  const next = isInquirySentOrSubmitted(inquiry) ? 'Copy it to a new version, then Calculate.' : 'Press Calculate again before this offer goes on.';
  throw Object.assign(new Error(`The price of line ${numbers.join(', ')} counts the cable once per drum. ${next}`), {
    code: 'BUSINESS_RULE_REQUIRED',
  });
}
