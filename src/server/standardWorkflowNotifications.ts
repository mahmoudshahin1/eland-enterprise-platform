/**
 * STANDARD_WORKFLOW notification adapter — in-app bell + email queue.
 * Email failure never throws to the orchestrator.
 */

import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { notificationPaths } from '../domain/notificationTargets';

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
  /** The record the notice is about when it is not the inquiry (e.g. the sales order an agreement release created). */
  record?: { entityType: 'EpcSalesOrder'; entityId: string };
}

/**
 * The internal record page of a standard-workflow notice (feedback item 5): Technical Office opens the inquiry's
 * open Technical Office request (or its build page), everyone else the quotation itself.
 */
async function internalRecordLink(input: StandardWorkflowNotificationInput): Promise<string | undefined> {
  if (input.record?.entityType === 'EpcSalesOrder') return notificationPaths.orderRelease(input.record.entityId);
  if (!input.inquiryId) return input.notifyRole?.startsWith('TECHNICAL_OFFICE') ? '/internal/technical-office' : undefined;
  if (!input.notifyRole?.startsWith('TECHNICAL_OFFICE')) return notificationPaths.salesQuotation(input.inquiryId);
  const prisma = getPrisma();
  const request = prisma
    ? await prisma.technicalOfficeRequest.findFirst({ where: { inquiryId: input.inquiryId }, orderBy: { createdAt: 'desc' }, select: { id: true } })
    : null;
  return request ? notificationPaths.toRequest(request.id) : notificationPaths.vipBuildForInquiry(input.inquiryId);
}

export async function notifyStandardWorkflowEvent(input: StandardWorkflowNotificationInput) {
  try {
    if (input.notifyRole) {
      await createUserNotification({
        roleCode: input.notifyRole,
        title: input.title,
        message: input.message,
        eventCode: input.eventCode,
        entityType: input.record?.entityType ?? 'CommercialInquiry',
        entityId: input.record?.entityId ?? input.inquiryId,
        link: await internalRecordLink(input),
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
          link: input.inquiryId ? notificationPaths.customerInquiry(input.inquiryId) : undefined,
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
