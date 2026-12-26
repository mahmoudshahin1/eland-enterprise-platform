/** The people who add cables to the Cable Master (Technical Office managers and Section Heads), and telling them that something waits. */
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { TO_ENGINEER_ROLE, TO_MANAGER_ROLE } from '../../domain/cableLibrary/cableImport';
import { createUserNotification } from '../userNotificationService';

export async function activeCableApprovers(exceptUserId?: string): Promise<Array<{ id: string }>> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma.userAccount.findMany({
    where: {
      isActive: true, isLocked: false, status: 'ACTIVE', userType: 'internal',
      OR: [{ roles: { some: { role: { code: TO_MANAGER_ROLE } } } }, { isTechnicalOfficeSectionHead: true, roles: { some: { role: { code: TO_ENGINEER_ROLE } } } }],
      ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
    },
    select: { id: true },
  });
}

type Notice = Omit<Parameters<typeof createUserNotification>[0], 'userAccountId'>;

/** A bell for each of them, never for the person who did it. */
export async function tellCableApprovers(actor: RequestActor, notice: Notice, people?: ReadonlyArray<{ id: string }>): Promise<void> {
  for (const p of people ?? (await activeCableApprovers(actor.id))) await createUserNotification({ userAccountId: p.id, ...notice });
}
