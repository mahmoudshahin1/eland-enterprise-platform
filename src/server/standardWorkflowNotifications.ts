/**
 * STANDARD_WORKFLOW notification adapter — in-app bell + email queue.
 * Email failure never throws to the orchestrator.
 */

import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';

async function findCustomerContacts(customerMasterId: string | null | undefined): Promise<{ userIds: string[]; emails: string[] }> {
  if (!customerMasterId) return { userIds: [], emails: [] };
  const prisma = getPrisma();
  if (!prisma) return { userIds: [], emails: [] };
  const links = await prisma.customerUser.findMany({
    where: { customerId: customerMasterId, status: 'ACTIVE' },
    select: { userAccountId: true, userAccount: { select: { email: true } } },
  });
  return {
    userIds: links.map((l) => l.userAccountId),
    emails: links.map((l) => l.userAccount?.email ?? '').filter(Boolean),
  };
}

/** rc7: the role's own members (the people who get the bell). */
async function findRoleMemberEmails(roleCode: string | undefined): Promise<string[]> {
  if (!roleCode) return [];
  const prisma = getPrisma();
  if (!prisma) return [];
  const rows = await prisma.userRole.findMany({
    where: { role: { code: roleCode }, user: { isActive: true } },
    select: { user: { select: { email: true } } },
  });
  return rows.map((r) => r.user?.email ?? '').filter(Boolean);
}

/** rc7: addressed recipients only (role members and/or the customer's users) plus the optional monitoring copy. */
async function enqueueWorkflowEmails(addresses: string[], subject: string, body: string, eventCode: string, entityId?: string) {
  for (const to of addresses) {
    try {
      await enqueueEmail({
        toAddress: to,
        subject,
        bodyText: body,
        eventCode,
        entityType: 'CommercialInquiry',
        entityId,
      });
    } catch (err) {
      console.warn('[notification] email enqueue failed (business not rolled back)', err);
    }
  }
}

export interface StandardWorkflowNotificationInput {
  eventCode: string;
  title: string;
  message: string;
  inquiryId?: string;
  inquiryNumber?: string;
  customerMasterId?: string | null;
  notifyCustomer?: boolean;
  notifyRole?: string;
}

export async function notifyStandardWorkflowEvent(input: StandardWorkflowNotificationInput) {
  try {
    if (input.notifyRole) {
      await createUserNotification({
        roleCode: input.notifyRole,
        title: input.title,
        message: input.message,
        eventCode: input.eventCode,
        entityType: 'CommercialInquiry',
        entityId: input.inquiryId,
        // rc6: open the inquiry's Sales drawer directly.
        link: input.notifyRole.startsWith('TECHNICAL_OFFICE')
          ? '/internal/technical-office?tab=custom_cables'
          : input.inquiryId
            ? `/internal/quotations?request=${encodeURIComponent(input.inquiryId)}`
            : undefined,
      });
    }
    const customer = input.notifyCustomer ? await findCustomerContacts(input.customerMasterId) : { userIds: [], emails: [] };
    if (input.notifyCustomer) {
      for (const userAccountId of customer.userIds) {
        await createUserNotification({
          userAccountId,
          title: input.title,
          message: input.message,
          eventCode: input.eventCode,
          entityType: 'CommercialInquiry',
          entityId: input.inquiryId,
          link: input.inquiryId ? `/customer/inquiries/${encodeURIComponent(input.inquiryId)}` : undefined,
        });
      }
    }
    await enqueueWorkflowEmails(
      resolveNotificationEmailRecipients(process.env, [...(await findRoleMemberEmails(input.notifyRole)), ...customer.emails]),
      input.title,
      [input.message, input.inquiryNumber ? `Inquiry: ${input.inquiryNumber}` : ''].filter(Boolean).join('\n'),
      input.eventCode,
      input.inquiryId
    );
  } catch (err) {
    console.warn('[notification] STANDARD_WORKFLOW notify failed (business not rolled back)', err);
  }
}
