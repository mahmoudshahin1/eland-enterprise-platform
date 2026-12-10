/**
 * Guard for the legacy TCR mutation routes (PATCH /status, /approve, /approve-custom).
 *
 * A custom cable request (customCableState set) belongs to the custom cable state machine: changing its TCR
 * status through the legacy routes would bypass the Tech Lead approval and desync the two states. Every other
 * request is still checked against the actor's org scope, so an out-of-scope request does not exist (404).
 */

import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { resolveActorVisibility } from './orgStructureRepository';
import { assertRequestInScope } from './technicalOfficeVisibilityWhere';

type CodedError = Error & { code: string };

const fail = (code: 'NOT_FOUND' | 'INVALID_STATE', message: string): never => {
  throw Object.assign(new Error(message), { code }) as CodedError;
};

export const CUSTOM_CABLE_LEGACY_EDIT_MESSAGE =
  'This is a custom cable request. Use the Custom Cables tab; its workflow cannot be changed from the TCR queue.';

/** True when the legacy TCR routes must not change this request. */
export function isManagedByCustomCableWorkflow(row: { customCableState: string | null }): boolean {
  return row.customCableState !== null && row.customCableState !== undefined && row.customCableState !== '';
}

/** Loads the request, rejects custom cable requests (409) and out-of-scope requests (404). */
export async function assertLegacyTcrEditable(requestId: string, actor: RequestActor): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const row = await prisma.technicalOfficeRequest.findFirst({
    where: { OR: [{ id: requestId }, { requestNumber: requestId }] },
    select: { requestNumber: true, customCableState: true, teamId: true, assignedToUserId: true, customerId: true },
  });
  if (!row) return fail('NOT_FOUND', 'Technical Office request not found.');
  if (isManagedByCustomCableWorkflow(row)) fail('INVALID_STATE', CUSTOM_CABLE_LEGACY_EDIT_MESSAGE);
  assertRequestInScope(await resolveActorVisibility(actor), row);
}
