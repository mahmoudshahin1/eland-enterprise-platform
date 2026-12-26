/** The people who add a cable to the Cable Master (Technical Office managers, and the Section Heads of the team that brought it), and telling them that something waits. */
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { TO_ENGINEER_ROLE, TO_MANAGER_ROLE } from '../../domain/cableLibrary/cableImport';
import { sectionHeadsOfWhere } from '../technicalOfficeSectionHead';
import { disabledChannelsFor } from '../notificationEventChannels';
import { deliverQuotationNotice, type NoticePerson, type QuotationNoticeToSend } from '../quotationNoticeDelivery';

/** Those who may decide what this person brought, without that person. */
export async function activeCableApprovers(broughtByUserId?: string): Promise<NoticePerson[]> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma.userAccount.findMany({
    where: {
      isActive: true, isLocked: false, status: 'ACTIVE', userType: 'internal',
      OR: [{ roles: { some: { role: { code: TO_MANAGER_ROLE } } } }, { ...sectionHeadsOfWhere(broughtByUserId), roles: { some: { role: { code: TO_ENGINEER_ROLE } } } }],
      ...(broughtByUserId ? { id: { not: broughtByUserId } } : {}),
    },
    select: { id: true, email: true },
  });
}

type Notice = Omit<QuotationNoticeToSend, 'entityId'> & { entityType: string; entityId: string };

/** A bell and a mail for each of them, never for the person who did it. Administration can switch either off for the event. A notice that fails never stops the upload. */
export async function tellCableApprovers(actor: RequestActor, notice: Notice, people?: NoticePerson[]): Promise<void> {
  try {
    await deliverQuotationNotice(people ?? (await activeCableApprovers(actor.id)), notice, await disabledChannelsFor(notice.eventCode), { email: true, emailFailure: '[cable approval] email not queued (the cable waits all the same)' });
  } catch (err) {
    console.error('[cable approval] the approvers were not told', err);
  }
}
