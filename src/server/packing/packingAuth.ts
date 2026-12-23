import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { packingAccess, type PackingAccess } from '../../domain/packing/packingAccess';
import { flowActorRoles } from '../../domain/quotationFlow';
import type { RequestActor } from '../auth';

/** R13-7A: the guards of the packing and safety master data. Every route and service calls one of these first. */

export function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'Database is not configured.');
  return prisma;
}

function signedIn(actor: RequestActor) {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
}

export function requirePackingRead(actor: RequestActor): PackingAccess {
  signedIn(actor);
  const access = packingAccess(actor);
  if (!access.canRead) throw issue('FORBIDDEN', 'Your role cannot read the packing and safety data.');
  return access;
}

export function requirePackingEdit(actor: RequestActor): PackingAccess {
  signedIn(actor);
  const access = packingAccess(actor);
  if (!access.canRead) throw issue('FORBIDDEN', 'Your role cannot read the packing and safety data.');
  if (!access.canEdit) throw issue('FORBIDDEN', 'Only Technical Office managers (the Section Heads included) and the administrator change the packing and safety data.');
  return access;
}

/** Approving a pallet footprint is for Technical Office manager level (the manager role and the administrator). */
export function actorMayApproveFootprint(actor: RequestActor): boolean {
  return flowActorRoles(actor).technicalOfficeManager;
}

export function actorLabel(actor: RequestActor): string {
  return actor.name || actor.email || actor.id || 'unknown';
}

/**
 * Who verified a safety version is stored as the user's id; the screen shows the name looked up from it. A value that is
 * not a known id (a name written before this rule) is shown as it is.
 */
export async function verifierNames(db: Pick<Prisma.TransactionClient, 'userAccount'>, values: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(values.filter((v): v is string => Boolean(v)))];
  if (ids.length === 0) return new Map();
  const rows = await db.userAccount.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, email: true } });
  return new Map(rows.map((r) => [r.id, r.fullName || r.email || r.id]));
}

export function verifierName(names: Map<string, string> | undefined, verifiedBy: string | null): string | null {
  return verifiedBy ? names?.get(verifiedBy) ?? verifiedBy : null;
}
