/**
 * VIP fast track: after the Tech Lead approves a custom cable the request is costed automatically with the
 * CostSheet engine (persisted snapshot) and handed straight to Sales. Any blocking gate or error leaves the
 * request in the Costing queue with a readable reason and notifies Costing and the Tech Lead.
 *
 * Contract: `autoCostVipRequest` is called AFTER the approve transaction committed and NEVER throws, so the
 * approve response is never affected. Failures are logged.
 */
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { calculateInquiryLineCost } from './commercialRepository';
import { findSalesOwnerUserIds } from './orgStructureRepository';
import { notifySalesOwnersCopy, notifyWorkflowTransition } from './workflowNotificationService';
import type { WorkflowNotificationContext } from '../domain/workflowNotificationPlan';
import { tcrStatusForCustomCableState } from '../domain/customCableWorkflow';
import { stampSalesReceived } from './salesReceivedStamp';

export const VIP_PROCESS_CODE = 'VIP_FAST_TRACK';
const MAX_REASON_LENGTH = 900;

export type VipAutoCostOutcome =
  | { outcome: 'SALES_READY' }
  | { outcome: 'FALLBACK'; reasons: string[] }
  | { outcome: 'SKIPPED'; reason: string };

export function isVipProcess(processCode: string | null | undefined): boolean {
  return processCode === VIP_PROCESS_CODE;
}

/** Readable, bounded reason text from the blocking reasons of a costing failure. */
export function formatAutoCostReasons(reasons: readonly string[]): string {
  const unique = Array.from(new Set(reasons.map((r) => r.trim()).filter(Boolean)));
  const text = unique.length ? unique.join(' | ') : 'Costing is not ready.';
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 3)}...` : text;
}

function reasonsOf(err: unknown): string[] {
  const coded = err as { message?: string; blockingReasons?: unknown };
  const listed = Array.isArray(coded.blockingReasons) ? coded.blockingReasons.map(String) : [];
  if (listed.length) return listed;
  return [coded.message || 'Costing failed unexpectedly.'];
}

export async function autoCostVipRequest(input: {
  requestId: string;
  actor: RequestActor;
  context: WorkflowNotificationContext;
}): Promise<VipAutoCostOutcome> {
  const { requestId, actor, context } = input;
  try {
    const prisma = getPrisma();
    if (!prisma) return { outcome: 'SKIPPED', reason: 'Database is not configured.' };
    const row = await prisma.technicalOfficeRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requestNumber: true,
        processCode: true,
        customCableState: true,
        canonicalStatus: true,
        displayStatus: true,
        inquiryId: true,
        inquiryLineId: true,
        customerId: true,
      },
    });
    if (!row || !isVipProcess(row.processCode)) return { outcome: 'SKIPPED', reason: 'Not a VIP request.' };
    if (row.customCableState !== 'COSTING_IN_PROGRESS') return { outcome: 'SKIPPED', reason: 'Request is not awaiting costing.' };

    let reasons: string[] | null = null;
    if (!row.inquiryId || !row.inquiryLineId) {
      reasons = ['The request is not linked to an inquiry line.'];
    } else {
      try {
        await calculateInquiryLineCost(row.inquiryId, row.inquiryLineId, actor, { allowSubmitted: true });
      } catch (err) {
        reasons = reasonsOf(err);
      }
    }

    const actorName = actor.name || actor.email || null;
    if (reasons === null) {
      const to = tcrStatusForCustomCableState('SALES_READY');
      const moved = await prisma.technicalOfficeRequest.updateMany({
        where: { id: row.id, customCableState: 'COSTING_IN_PROGRESS' },
        data: {
          customCableState: 'SALES_READY',
          canonicalStatus: to.canonical,
          displayStatus: to.display,
          autoCostedAt: new Date(),
          lastReason: null,
        },
      });
      if (moved.count === 0) return { outcome: 'SKIPPED', reason: 'The request changed while it was being costed.' };
      await recordAutoCostEvent(row, to, 'SALES_READY', 'VIP auto-costing completed; handed to Sales.', actor);
      await appendServerAudit({
        actorId: actor.id,
        actorName,
        entity: 'TechnicalOfficeRequest',
        entityId: row.requestNumber,
        action: 'VIP_AUTO_COST',
        oldValue: { state: 'COSTING_IN_PROGRESS' },
        newValue: { state: 'SALES_READY' },
        message: `VIP request ${row.requestNumber} costed automatically`,
      }).catch((e) => console.warn('[vip-auto-cost] audit failed', row.requestNumber, e));
      await stampSalesReceived(row.inquiryId);
      await notifyWorkflowTransition('VIP_AUTO_COSTED_TO_SALES', context);
      const salesOwnerUserIds = row.customerId ? await findSalesOwnerUserIds(row.customerId).catch(() => []) : [];
      await notifySalesOwnersCopy('VIP_AUTO_COSTED_TO_SALES', { ...context, salesOwnerUserIds });
      return { outcome: 'SALES_READY' };
    }

    const reasonText = formatAutoCostReasons(reasons);
    const same = tcrStatusForCustomCableState('COSTING_IN_PROGRESS');
    await prisma.technicalOfficeRequest.updateMany({
      where: { id: row.id, customCableState: 'COSTING_IN_PROGRESS' },
      data: { lastReason: reasonText },
    });
    await recordAutoCostEvent(row, same, 'COSTING_IN_PROGRESS', `VIP auto-costing blocked: ${reasonText}`, actor);
    await appendServerAudit({
      actorId: actor.id,
      actorName,
      entity: 'TechnicalOfficeRequest',
      entityId: row.requestNumber,
      action: 'VIP_AUTO_COST_FALLBACK',
      oldValue: { state: 'COSTING_IN_PROGRESS' },
      newValue: { state: 'COSTING_IN_PROGRESS', reason: reasonText },
      message: `VIP request ${row.requestNumber}: auto-costing blocked, manual costing required`,
    }).catch((e) => console.warn('[vip-auto-cost] audit failed', row.requestNumber, e));
    await notifyWorkflowTransition('VIP_AUTO_COST_FALLBACK', { ...context, reason: reasonText, recipientGroup: 'costing' });
    await notifyWorkflowTransition('VIP_AUTO_COST_FALLBACK', { ...context, reason: reasonText, recipientGroup: 'tech_lead' });
    return { outcome: 'FALLBACK', reasons };
  } catch (err) {
    console.error('[vip-auto-cost] failed (approve response not affected)', requestId, err);
    return { outcome: 'SKIPPED', reason: err instanceof Error ? err.message : String(err) };
  }
}

async function recordAutoCostEvent(
  row: { id: string; canonicalStatus: string; displayStatus: string },
  to: { canonical: string; display: string },
  toState: string,
  notes: string,
  actor: RequestActor
): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    await prisma.technicalOfficeRequestEvent.create({
      data: {
        requestId: row.id,
        fromCanonicalStatus: row.canonicalStatus,
        toCanonicalStatus: to.canonical,
        fromDisplayStatus: row.displayStatus,
        toDisplayStatus: to.display,
        changedByUserId: actor.id,
        changedByUserName: actor.name || actor.email,
        notes,
        metadata: { action: 'vip_auto_cost', fromState: 'COSTING_IN_PROGRESS', toState },
      },
    });
  } catch (err) {
    console.warn('[vip-auto-cost] event not recorded', row.id, err);
  }
}
