/**
 * The bell and the mail of one quotation notice, for the people it is for. The one place both the flow notices
 * (quotationFlowNotifications) and the late notices (quotationLate/lateNoticeScan) send from, so a switch (Bell or Email off for
 * an event) and the way a mail is queued are the same for both. WhatsApp is not here: only the flow notices use it.
 */

import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { absolute } from '../domain/workflowNotificationPlan';
import type { NotificationChannel } from './notificationEventChannels';

export interface NoticePerson {
  id: string;
  email: string | null;
}

export interface QuotationNoticeToSend {
  title: string;
  message: string;
  link: string;
  eventCode: string;
  /** The quotation the notice is about; null for a summary over several. */
  entityId: string | null;
  /** What `entityId` is, when it is not a quotation. */
  entityType?: string;
  /** The mail when it says more than the bell; without it the mail is the message and the link. */
  mail?: { text: string; html: string };
}

const EMAIL_PARALLEL = 4;

/**
 * One bell per person (one insert for all of them when there are several) and, when `email` is true, one mail per address
 * through the outbox. A switched-off channel is skipped. A mail that cannot be queued is logged and never stops the rest.
 */
export async function deliverQuotationNotice(
  people: NoticePerson[],
  notice: QuotationNoticeToSend,
  off: ReadonlySet<NotificationChannel | 'WHATSAPP'>,
  options: { email: boolean; emailFailure: string; noMail?: ReadonlySet<string> }
): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const entityType = notice.entityType ?? 'CommercialInquiry';
  if (!off.has('BELL') && people.length) {
    const base = { title: notice.title, message: notice.message, eventCode: notice.eventCode, entityType, entityId: notice.entityId ?? undefined, link: notice.link };
    if (people.length === 1) await createUserNotification({ userAccountId: people[0].id, ...base });
    else await prisma.userNotification.createMany({ data: people.map((p) => ({ userAccountId: p.id, ...base })) });
  }
  if (options.email && !off.has('EMAIL')) {
    const addresses = resolveNotificationEmailRecipients(process.env, people.filter((p) => !options.noMail?.has(p.id)).map((p) => p.email).filter((e): e is string => Boolean(e)));
    // A few at a time rather than one by one; each mail still goes through the outbox on its own.
    for (let i = 0; i < addresses.length; i += EMAIL_PARALLEL) {
      await Promise.all(
        addresses.slice(i, i + EMAIL_PARALLEL).map((toAddress) =>
          enqueueEmail({
            toAddress,
            subject: notice.title,
            bodyText: notice.mail?.text ?? `${notice.message}\n\nOpen in Energya Quotation: ${absolute(notice.link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null)}`,
            bodyHtml: notice.mail?.html,
            eventCode: notice.eventCode,
            entityType,
            entityId: notice.entityId ?? undefined,
          }).catch((err) => console.warn(options.emailFailure, err))
        )
      );
    }
  }
}
