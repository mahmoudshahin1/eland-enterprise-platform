/**
 * Who may see a line's Costing-only Technical Sheet (attachment visibility hardening): the one place every read
 * path and route checks, so a new read path cannot forget it. The Technical Sheet of the Cable Master follows it too.
 */
import { LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET } from '../domain/inquiryLineAttachments';
import { flowActorRoles } from '../domain/quotationFlow';
import type { RequestActor } from './auth';
import { getPrisma } from './db';

/** Technical Office, TO manager, Costing and Admin may see the Costing-only Technical Sheet; nobody else may. */
export function actorMaySeeCostingTechnicalSheet(actor: RequestActor): boolean {
  const roles = flowActorRoles(actor);
  return roles.technicalOffice || roles.costing;
}

/** One line's attachments as this actor may see them: the Technical Sheet removed for everyone else. */
export function visibleLineAttachments<T extends { kind: string }>(
  actor: RequestActor,
  attachments: readonly T[] | undefined | null
): T[] {
  const list = attachments ? [...attachments] : [];
  if (actorMaySeeCostingTechnicalSheet(actor)) return list;
  return list.filter((a) => a.kind !== LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET);
}

/** An inquiry (or any record with a `lines` array), each line's `attachments` scoped to what this actor may see. */
export function withVisibleLineAttachments<T extends { lines?: Array<Record<string, unknown>> }>(
  actor: RequestActor,
  record: T
): T {
  if (!record || !Array.isArray(record.lines) || actorMaySeeCostingTechnicalSheet(actor)) return record;
  const hidden = (a: unknown) => (a as { kind?: string } | null)?.kind === LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET;
  if (!record.lines.some((line) => Array.isArray(line?.attachments) && line.attachments.some(hidden))) return record;
  return {
    ...record,
    lines: record.lines.map((line) =>
      Array.isArray(line.attachments)
        ? { ...line, attachments: visibleLineAttachments(actor, line.attachments as Array<{ kind: string }>) }
        : line
    ),
  } as T;
}

/** A stored file opened by its own address: a Technical Sheet, of a line or of the Cable Master, only for those who may see it. */
export async function mayOpenStoredFile(actor: RequestActor, storedFileId: string): Promise<boolean> {
  const prisma = getPrisma();
  if (!prisma || actorMaySeeCostingTechnicalSheet(actor)) return true;
  const sheet = { storedFileId, kind: LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET };
  return (await prisma.cableMasterAttachment.count({ where: sheet })) + (await prisma.commercialInquiryLineAttachment.count({ where: sheet })) === 0;
}
