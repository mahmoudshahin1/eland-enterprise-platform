/**
 * STANDARD_WORKFLOW notification adapter — in-app bell + email queue.
 * Email failure never throws to the orchestrator.
 */

import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { ACTIVE_COMPANY_LINK, CUSTOMER_OF_INACTIVE_COMPANY } from './customerCompanyStatus';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { notificationPaths } from '../domain/notificationTargets';
import { peopleOfOtherRegions } from './regionalMail';
import { absolute } from '../domain/workflowNotificationPlan';

async function findCustomerContacts(customerMasterId: string | null | undefined): Promise<{ userIds: string[]; emails: string[] }> {
  if (!customerMasterId) return { userIds: [], emails: [] };
  const prisma = getPrisma();
  if (!prisma) return { userIds: [], emails: [] };
  const links = await prisma.customerUser.findMany({
    // A6: no customer notice (in-app or e-mail) for an INACTIVE company.
    where: { customerId: customerMasterId, ...ACTIVE_COMPANY_LINK },
    select: { userAccountId: true, userAccount: { select: { email: true } } },
  });
  return {
    userIds: links.map((l) => l.userAccountId),
    emails: links.map((l) => l.userAccount?.email ?? '').filter(Boolean),
  };
}

/** rc7: the role's own members (the people who get the bell). */
async function findRoleMembers(roleCode: string | undefined, inquiryId?: string): Promise<Array<{ id: string; email: string }>> {
  if (!roleCode) return [];
  const prisma = getPrisma();
  if (!prisma) return [];
  const rows = await prisma.userRole.findMany({
    where: { role: { code: roleCode }, user: { isActive: true, NOT: CUSTOMER_OF_INACTIVE_COMPANY } },
    select: { userId: true, user: { select: { email: true } } },
  });
  const quotation = inquiryId ? await prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { marketRegion: true } }) : null;
  const elsewhere = await peopleOfOtherRegions(rows.map((r) => r.userId), quotation?.marketRegion);
  return rows.filter((r) => !elsewhere.has(r.userId)).map((r) => ({ id: r.userId, email: r.user?.email ?? '' }));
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

export interface StandardNoticeTarget {
  link?: string;
  entityType: 'CommercialInquiry' | 'TechnicalOfficeRequest' | 'EpcSalesOrder';
  entityId?: string;
}

/**
 * The internal record of a standard-workflow notice (feedback item 5), pure: Technical Office opens the inquiry's
 * open Technical Office request (or its build page), everyone else the quotation itself. The stored entity is the
 * record the link opens, so the browser follows the link and rebuilds the same page for a row stored without one.
 */
export function standardNoticeTarget(input: StandardWorkflowNotificationInput, openRequestId: string | null): StandardNoticeTarget {
  if (input.record?.entityType === 'EpcSalesOrder') {
    return { link: notificationPaths.orderRelease(input.record.entityId), entityType: 'EpcSalesOrder', entityId: input.record.entityId };
  }
  const technicalOffice = Boolean(input.notifyRole?.startsWith('TECHNICAL_OFFICE'));
  if (!input.inquiryId) return { link: technicalOffice ? '/internal/technical-office' : undefined, entityType: 'CommercialInquiry' };
  if (!technicalOffice) return { link: notificationPaths.salesQuotation(input.inquiryId), entityType: 'CommercialInquiry', entityId: input.inquiryId };
  if (openRequestId) return { link: notificationPaths.toRequest(openRequestId), entityType: 'TechnicalOfficeRequest', entityId: openRequestId };
  return { link: notificationPaths.vipBuildForInquiry(input.inquiryId), entityType: 'CommercialInquiry', entityId: input.inquiryId };
}

async function internalRecordTarget(input: StandardWorkflowNotificationInput): Promise<StandardNoticeTarget> {
  const needsRequest = Boolean(input.inquiryId && !input.record && input.notifyRole?.startsWith('TECHNICAL_OFFICE'));
  const prisma = needsRequest ? getPrisma() : null;
  const request = prisma
    ? await prisma.technicalOfficeRequest.findFirst({ where: { inquiryId: input.inquiryId }, orderBy: { createdAt: 'desc' }, select: { id: true } })
    : null;
  return standardNoticeTarget(input, request?.id ?? null);
}

/** The mail's words, with the page its reader opens: staff the internal one, a customer the own one. */
function mailBody(input: StandardWorkflowNotificationInput, link: string | undefined): string {
  const url = link ? absolute(link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null) : null;
  return [input.message, input.inquiryNumber ? `Quotation: ${input.inquiryNumber}` : '', url ? `Open: ${url}` : ''].filter(Boolean).join('\n');
}

export async function notifyStandardWorkflowEvent(input: StandardWorkflowNotificationInput) {
  try {
    const members = await findRoleMembers(input.notifyRole, input.inquiryId);
    if (input.notifyRole) {
      const target = await internalRecordTarget(input);
      // One bell each for the members who may open it; with nobody in the role yet, it waits for the role.
      const to = members.length ? [...new Set(members.map((m) => m.id))].map((userAccountId) => ({ userAccountId })) : [{ roleCode: input.notifyRole }];
      for (const who of to) {
        await createUserNotification({
          ...who,
          title: input.title,
          message: input.message,
          eventCode: input.eventCode,
          entityType: target.entityType,
          entityId: target.entityId,
          link: target.link,
        });
      }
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
    const customers = new Set(customer.emails.map((e) => e.toLowerCase()));
    const staffLink = input.notifyRole ? (await internalRecordTarget(input)).link : undefined;
    const customerLink = input.inquiryId ? notificationPaths.customerInquiry(input.inquiryId) : undefined;
    const addresses = resolveNotificationEmailRecipients(process.env, [...members.map((m) => m.email).filter(Boolean), ...customer.emails]);
    const isCustomer = (address: string) => customers.has(address.toLowerCase());
    await enqueueWorkflowEmails(addresses.filter((a) => !isCustomer(a)), input.title, mailBody(input, staffLink), input.eventCode, input.inquiryId);
    await enqueueWorkflowEmails(addresses.filter(isCustomer), input.title, mailBody(input, customerLink), input.eventCode, input.inquiryId);
  } catch (err) {
    console.warn('[notification] STANDARD_WORKFLOW notify failed (business not rolled back)', err);
  }
}
