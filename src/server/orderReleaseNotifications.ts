/**
 * rc7: Order release hand-offs notify the NEXT owner only (bell + e-mail), never a fixed team list:
 *   PO validated            → Finance (FINANCE_USER, FINANCE_MANAGER)
 *   Finance released        → Production planning (PLANNING_USER, PROCUREMENT_MANAGER: the roles with Order Release)
 *   Released to production  → Sales managers + the internal order creator + the customer's portal users
 *   Returned                → the owner of the previous step (Sales for PO review)
 * Delivery failures are logged and never undo the release step.
 */
import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { ACTIVE_COMPANY_LINK } from './customerCompanyStatus';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { notificationPaths } from '../domain/notificationTargets';

const FINANCE_ROLES = ['FINANCE_USER', 'FINANCE_MANAGER'];
// Every recipient role must have Order Release in its menu (the link opens /internal/order-release); the
// Procurement user works only in the Procurement box, so the production release goes to Planning.
const PLANNING_ROLES = ['PLANNING_USER', 'PROCUREMENT_MANAGER'];
const SALES_ROLES = ['SALES_MANAGER'];

export type ReleaseHandoff = 'PO_VALIDATED' | 'FINANCE_RELEASED' | 'RELEASED_TO_PRODUCTION' | 'RETURNED';

/** The roles a hand-off is addressed to (pure; RELEASED_TO_PRODUCTION also reaches the Sales managers and the order's creator). */
export function orderReleaseRecipientRoles(handoff: ReleaseHandoff, toStage: string): string[] {
  switch (handoff) {
    case 'PO_VALIDATED':
      return FINANCE_ROLES;
    case 'FINANCE_RELEASED':
      return PLANNING_ROLES;
    case 'RELEASED_TO_PRODUCTION':
      return SALES_ROLES;
    case 'RETURNED':
      return toStage === 'FINANCIAL_RELEASE' ? FINANCE_ROLES : SALES_ROLES;
  }
}

export async function notifyOrderReleaseHandoff(input: {
  handoff: ReleaseHandoff;
  salesOrderId: string;
  salesOrderNumber: string;
  customerName: string | null;
  customerMasterId: string | null;
  createdBy: string | null;
  toStage: string;
  reason?: string | null;
}): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    const link = notificationPaths.orderRelease(input.salesOrderId);
    let roles: string[] = [];
    let title = '';
    let message = '';
    let notifyCustomer = false;
    switch (input.handoff) {
      case 'PO_VALIDATED':
        roles = orderReleaseRecipientRoles(input.handoff, input.toStage);
        title = `Finance release needed: ${input.salesOrderNumber}`;
        message = `PO validated for ${input.customerName || 'the customer'}. Check credit and payment terms, then release.`;
        break;
      case 'FINANCE_RELEASED':
        roles = orderReleaseRecipientRoles(input.handoff, input.toStage);
        title = `Production release needed: ${input.salesOrderNumber}`;
        message = 'Finance released the order. Confirm work orders and planned finish dates.';
        break;
      case 'RELEASED_TO_PRODUCTION':
        roles = [];
        title = `Released to production: ${input.salesOrderNumber}`;
        message = 'Work orders created. Logistics plans loading from the container study.';
        notifyCustomer = true;
        break;
      case 'RETURNED':
        roles = orderReleaseRecipientRoles(input.handoff, input.toStage);
        title = `Order returned: ${input.salesOrderNumber}`;
        message = `Returned to ${input.toStage === 'FINANCIAL_RELEASE' ? 'Finance' : 'PO review'}${input.reason ? `: ${input.reason}` : ''}.`;
        break;
    }
    const members = roles.length
      ? await prisma.userRole.findMany({
          where: { role: { code: { in: roles } }, user: { isActive: true } },
          select: { userId: true, user: { select: { email: true } } },
        })
      : [];
    const userIds = new Set(members.map((m) => m.userId));
    const emails = members.map((m) => m.user?.email ?? '');
    // Sales: the order's creator hears about the production release (and about returns to PO review).
    if ((input.handoff === 'RELEASED_TO_PRODUCTION' || (input.handoff === 'RETURNED' && input.toStage !== 'FINANCIAL_RELEASE')) && input.createdBy) {
      const creator = await prisma.userAccount.findFirst({
        // Internal creator only: a DRAFT order created by the customer's acceptance must not get staff mail.
        where: { OR: [{ email: input.createdBy }, { fullName: input.createdBy }, { username: input.createdBy }], isActive: true, userType: 'internal' },
        select: { id: true, email: true },
      });
      if (creator) {
        userIds.add(creator.id);
        emails.push(creator.email);
      }
    }
    // The Sales manager role always hears about the production release (the order owner may be the customer).
    if (input.handoff === 'RELEASED_TO_PRODUCTION') {
      const salesManagers = await prisma.userRole.findMany({
        where: { role: { code: { in: SALES_ROLES } }, user: { isActive: true } },
        select: { userId: true, user: { select: { email: true } } },
      });
      for (const m of salesManagers) {
        userIds.add(m.userId);
        emails.push(m.user?.email ?? '');
      }
    }
    for (const userAccountId of userIds) {
      await createUserNotification({ userAccountId, title, message, eventCode: `ORDER_RELEASE_${input.handoff}`, entityType: 'EpcSalesOrder', entityId: input.salesOrderId, link });
    }
    if (userIds.size === 0 && roles.length) {
      for (const roleCode of roles) {
        await createUserNotification({ roleCode, title, message, eventCode: `ORDER_RELEASE_${input.handoff}`, entityType: 'EpcSalesOrder', entityId: input.salesOrderId, link });
      }
    }
    if (notifyCustomer && input.customerMasterId) {
      const links = await prisma.customerUser.findMany({
        // A6: no customer notice for an INACTIVE company.
        where: { customerId: input.customerMasterId, ...ACTIVE_COMPANY_LINK, userAccount: { isActive: true } },
        select: { userAccountId: true, userAccount: { select: { email: true } } },
      });
      for (const l of links) {
        await createUserNotification({
          userAccountId: l.userAccountId,
          title: `Your order ${input.salesOrderNumber} is in production`,
          message: 'Energya released your order to the plant. Follow it under Sales orders → Production.',
          eventCode: 'ORDER_RELEASED_CUSTOMER',
          entityType: 'EpcSalesOrder',
          entityId: input.salesOrderId,
          // The order itself, on its Production tab (feedback item 5).
          link: notificationPaths.customerOrder(input.salesOrderId, 'prod'),
        });
        if (l.userAccount?.email) {
          await enqueueEmail({
            toAddress: l.userAccount.email,
            subject: `Your order ${input.salesOrderNumber} is in production`,
            bodyText: 'Energya released your order to the plant. Follow it in the customer portal under Sales orders → Production.',
            eventCode: 'ORDER_RELEASED_CUSTOMER',
            entityType: 'EpcSalesOrder',
            entityId: input.salesOrderId,
          });
        }
      }
    }
    for (const toAddress of resolveNotificationEmailRecipients(process.env, emails)) {
      await enqueueEmail({ toAddress, subject: title, bodyText: `${message}\n\nOpen: ${link}`, eventCode: `ORDER_RELEASE_${input.handoff}`, entityType: 'EpcSalesOrder', entityId: input.salesOrderId });
    }
  } catch (err) {
    console.warn('[order-release] hand-off notification failed (release not rolled back)', err);
  }
}
