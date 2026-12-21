/**
 * R13-2 (D9): the UI_PILOT_R13 pilot look's two switches — the admin-wide kill switch (`ui.pilotR13Enabled`, an
 * admin setting read and written through the existing /settings routes) and each user's own override
 * (`UserAccount.uiPilotR13Enabled`). Rendering only: this never changes what a user may see or do.
 */
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { getAdminSetting } from './platform/settingsRegistry';
import { resolveUiPilotR13Enabled } from '../domain/uiPilot';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

function assertSignedInInternal(actor: RequestActor) {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'Customer users do not use the internal pilot look.');
}

export async function getUiPilotR13ForActor(actor: RequestActor) {
  assertSignedInInternal(actor);
  const prisma = requirePrisma();
  const user = await prisma.userAccount.findUnique({ where: { id: actor.id as string }, select: { uiPilotR13Enabled: true } });
  const adminDefault = await getAdminSetting<boolean>('ui.pilotR13Enabled');
  const mine = user?.uiPilotR13Enabled ?? null;
  return { enabled: resolveUiPilotR13Enabled(adminDefault, mine), mine, default: adminDefault };
}

/** `null` clears the user's own override, back to following the admin-wide default. */
export async function setUiPilotR13ForActor(actor: RequestActor, mine: boolean | null) {
  assertSignedInInternal(actor);
  if (mine !== null && typeof mine !== 'boolean') {
    throw issue('VALIDATION_FAILED', 'mine must be true, false or null.');
  }
  const prisma = requirePrisma();
  await prisma.userAccount.update({ where: { id: actor.id as string }, data: { uiPilotR13Enabled: mine } });
  return getUiPilotR13ForActor(actor);
}
