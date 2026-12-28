/**
 * Delivery of cross-role handoff notifications: in-app bell + email, for every transition.
 *
 * Contract: this function NEVER throws. A failure in either channel is logged and reported in
 * `warnings`, and the business transition that triggered it is never rolled back. Call it after
 * the transition has been committed.
 */

import { peopleOfOtherRegions } from './regionalMail';
import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { ACTIVE_COMPANY_LINK, CUSTOMER_OF_INACTIVE_COMPANY } from './customerCompanyStatus';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { disabledChannelsFor } from './notificationEventChannels';
import {
  customerNeverNotifiedOf,
  distinctEmailAddresses,
  planWorkflowNotification,
  planWorkflowNotifications,
  type WorkflowNotificationContext,
  type WorkflowNotificationEvent,
  type WorkflowNotificationPlan,
} from '../domain/workflowNotificationPlan';

export interface WorkflowNotificationResult {
  eventCode: WorkflowNotificationEvent;
  inAppCreated: number;
  emailsQueued: number;
  warnings: string[];
}

interface ResolvedRecipients {
  userIds: string[];
  emails: string[];
}

/** Injectable collaborators (defaults are the real services) so delivery rules can be unit-tested. */
export interface WorkflowNotificationDeps {
  getPrisma: typeof getPrisma;
  createUserNotification: typeof createUserNotification;
  enqueueEmail: typeof enqueueEmail;
  /** The event's own addresses plus the optional monitoring copy, de-duplicated (rc7). */
  teamEmails: (extra: string[]) => string[];
}

const defaultDeps: WorkflowNotificationDeps = {
  getPrisma,
  createUserNotification,
  enqueueEmail,
  teamEmails: (extra) => resolveNotificationEmailRecipients(process.env, extra),
};

async function resolveRecipients(plan: Pick<WorkflowNotificationPlan, 'audience'>, deps: WorkflowNotificationDeps, regionOf?: string | null, noBellElsewhere = false): Promise<ResolvedRecipients> {
  const prisma = deps.getPrisma();
  if (!prisma) return { userIds: [], emails: [] };

  if (plan.audience.kind === 'roles') {
    const rows = await prisma.userRole.findMany({
      // A6: a customer user of an INACTIVE company gets no notice, even through a role.
      where: { role: { code: { in: [...plan.audience.roleCodes] } }, user: { isActive: true, NOT: CUSTOMER_OF_INACTIVE_COMPANY } },
      select: { userId: true, user: { select: { email: true } } },
    });
    // A quotation's mail goes to its own region only. Won or lost: another region cannot open it, so no bell either.
    const quotation = regionOf ? await prisma.commercialInquiry?.findUnique({ where: { id: regionOf }, select: { marketRegion: true } }) : null;
    const elsewhere = await peopleOfOtherRegions(rows.map((row) => row.userId), quotation?.marketRegion);
    const here = rows.filter((row) => !elsewhere.has(row.userId));
    return {
      userIds: [...new Set((noBellElsewhere ? here : rows).map((row) => row.userId))],
      emails: distinctEmailAddresses(here.map((row) => row.user?.email)),
    };
  }

  if (plan.audience.kind === 'users') {
    const ids = [...new Set(plan.audience.userIds)];
    if (ids.length === 0) return { userIds: [], emails: [] };
    const users = await prisma.userAccount.findMany({
      // A6: a customer user of an INACTIVE company gets no notice.
      where: { id: { in: ids }, isActive: true, NOT: CUSTOMER_OF_INACTIVE_COMPANY },
      select: { id: true, email: true },
    });
    return { userIds: users.map((u) => u.id), emails: distinctEmailAddresses(users.map((u) => u.email)) };
  }

  if (!plan.audience.customerMasterId) return { userIds: [], emails: [] };
  const links = await prisma.customerUser.findMany({
    // A6: no customer notice (in-app or e-mail) for an INACTIVE company.
    where: { customerId: plan.audience.customerMasterId, ...ACTIVE_COMPANY_LINK, userAccount: { isActive: true } },
    select: { userAccountId: true, userAccount: { select: { email: true } } },
  });
  return {
    userIds: [...new Set(links.map((link) => link.userAccountId))],
    emails: distinctEmailAddresses(links.map((link) => link.userAccount?.email)),
  };
}

export async function notifyWorkflowTransition(
  event: WorkflowNotificationEvent,
  context: WorkflowNotificationContext,
  overrides: Partial<WorkflowNotificationDeps> = {}
): Promise<WorkflowNotificationResult> {
  const deps: WorkflowNotificationDeps = { ...defaultDeps, ...overrides };
  const result: WorkflowNotificationResult = { eventCode: event, inAppCreated: 0, emailsQueued: 0, warnings: [] };

  let plans: WorkflowNotificationPlan[];
  try {
    plans = planWorkflowNotifications(event, {
      ...context,
      baseUrl: context.baseUrl ?? process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null,
    });
  } catch (err) {
    result.warnings.push(`plan failed: ${err instanceof Error ? err.message : String(err)}`);
    console.warn('[workflow-notification] plan failed (business not rolled back)', event, err);
    return result;
  }
  // A configured rule replaces the default audience: it applies to the first notice, and the department copies
  // (each with its own page) go out only while the default audience stands.
  const [first, ...copies] = plans;
  const primary = await applyConfiguredNotificationRules(event, first, context, deps, result);
  const toDeliver = primary.audience === first.audience ? [primary, ...copies] : [primary];
  for (const plan of toDeliver) await deliverPlan(event, plan, context, deps, result);
  return result;
}

function renderRuleTemplate(template: string | null | undefined, event: string, context: WorkflowNotificationContext, fallback: string) {
  if (!template?.trim()) return fallback;
  const values: Record<string, string> = {
    eventCode: event,
    inquiryNumber: context.inquiryNumber || context.inquiryId || '',
    requestNumber: context.requestNumber || context.requestId || '',
    customerName: context.customerName || '',
    reason: context.reason || '',
  };
  return template.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_match, key: string) => values[key] ?? '');
}

function isCustomerRecipient(recipientType: unknown): boolean {
  return ['CUSTOMER', 'CUSTOMER_USERS'].includes(String(recipientType).toUpperCase());
}

async function applyConfiguredNotificationRules(
  event: WorkflowNotificationEvent,
  plan: WorkflowNotificationPlan,
  context: WorkflowNotificationContext,
  deps: WorkflowNotificationDeps,
  result: WorkflowNotificationResult,
): Promise<WorkflowNotificationPlan> {
  const prisma = deps.getPrisma() as (ReturnType<typeof getPrisma> & { notificationRule?: any }) | null;
  if (!prisma?.notificationRule) return plan;
  try {
    const found = await prisma.notificationRule.findMany({ where: { eventCode: event, active: true, status: 'ACTIVE' }, orderBy: { code: 'asc' } });
    // Engineer assignment and reassignment never reach the customer (D3): a rule addressed to the customer is ignored.
    const rules = customerNeverNotifiedOf(event) ? found.filter((r: any) => !isCustomerRecipient(r.recipientType)) : found;
    if (!rules.length) return plan;
    const roleCodes = rules.filter((r: any) => ['ROLE', 'ROLE_CODE', 'ROLES'].includes(String(r.recipientType).toUpperCase())).map((r: any) => String(r.recipientValue).trim().toUpperCase()).filter(Boolean);
    const userIds = rules.filter((r: any) => ['USER', 'USER_ID', 'USERS'].includes(String(r.recipientType).toUpperCase())).map((r: any) => String(r.recipientValue).trim()).filter(Boolean);
    const customerUsers = rules.some((r: any) => isCustomerRecipient(r.recipientType));
    const overrideAudience = roleCodes.length ? { kind: 'roles' as const, roleCodes } : userIds.length ? { kind: 'users' as const, userIds } : customerUsers ? { kind: 'customer' as const, customerMasterId: context.customerMasterId ?? null } : plan.audience;
    const first = rules[0];
    return {
      ...plan,
      audience: overrideAudience,
      title: renderRuleTemplate(first.titleTemplate, event, context, plan.title),
      message: renderRuleTemplate(first.bodyTemplate, event, context, plan.message),
      emailSubject: renderRuleTemplate(first.subjectTemplate, event, context, plan.emailSubject),
      emailBody: renderRuleTemplate(first.bodyTemplate, event, context, plan.emailBody),
    };
  } catch (err) {
    result.warnings.push(`notification rule lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    return plan;
  }
}

/**
 * Information copy for the customer's Sales owners: the same plan, addressed to the linked users only.
 * No-op when the customer has no Sales owner (never falls back to a role).
 */
export async function notifySalesOwnersCopy(
  event: WorkflowNotificationEvent,
  context: WorkflowNotificationContext,
  overrides: Partial<WorkflowNotificationDeps> = {}
): Promise<WorkflowNotificationResult> {
  const deps: WorkflowNotificationDeps = { ...defaultDeps, ...overrides };
  const result: WorkflowNotificationResult = { eventCode: event, inAppCreated: 0, emailsQueued: 0, warnings: [] };
  const ids = context.salesOwnerUserIds ?? [];
  if (ids.length === 0) return result;
  try {
    const plan = planWorkflowNotification(event, {
      ...context,
      baseUrl: context.baseUrl ?? process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null,
    });
    return deliverPlan(event, { ...plan, audience: { kind: 'users', userIds: ids }, customerNotice: undefined }, context, deps, result);
  } catch (err) {
    result.warnings.push(`plan failed: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }
}

async function deliverPlan(
  event: WorkflowNotificationEvent,
  plan: WorkflowNotificationPlan,
  context: WorkflowNotificationContext,
  deps: WorkflowNotificationDeps,
  result: WorkflowNotificationResult
): Promise<WorkflowNotificationResult> {
  // D3: whatever addressed it, an engineer (re)assignment is never delivered to the customer.
  if (customerNeverNotifiedOf(event) && plan.audience.kind === 'customer') return result;

  // R13-3 (rule 13): the Admin's per-event switches. A missing row keeps today's behaviour; a read failure never blocks.
  let off = new Set<string>();
  try {
    off = await disabledChannelsFor(event);
  } catch (err) {
    console.warn('[workflow-notification] notification settings unreadable, sending as usual', event, err);
  }

  let recipients: ResolvedRecipients = { userIds: [], emails: [] };
  try {
    recipients = await resolveRecipients(plan, deps, context.inquiryId, event === 'SALES_WON' || event === 'SALES_LOST');
  } catch (err) {
    result.warnings.push(`recipient lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    console.warn('[workflow-notification] recipient lookup failed (business not rolled back)', event, err);
  }

  // Channel 1 — in-app notification (bell)
  try {
    if (off.has('BELL')) {
      // Switched off for this event: no bell notice.
    } else if (recipients.userIds.length > 0) {
      for (const userAccountId of recipients.userIds) {
        await deps.createUserNotification({
          userAccountId,
          title: plan.title,
          message: plan.message,
          eventCode: event,
          entityType: plan.entityType,
          entityId: plan.entityId ?? undefined,
          link: plan.link,
        });
        result.inAppCreated += 1;
      }
    } else if (plan.audience.kind === 'roles') {
      // No active member yet: keep the notification addressed to the role so the first holder sees it.
      for (const roleCode of plan.audience.roleCodes) {
        await deps.createUserNotification({
          roleCode,
          title: plan.title,
          message: plan.message,
          eventCode: event,
          entityType: plan.entityType,
          entityId: plan.entityId ?? undefined,
          link: plan.link,
        });
        result.inAppCreated += 1;
      }
    }
  } catch (err) {
    result.warnings.push(`in-app failed: ${err instanceof Error ? err.message : String(err)}`);
    console.warn('[workflow-notification] in-app delivery failed (business not rolled back)', event, err);
  }

  // Channel 2 — email (queued durably; a send failure is recorded on the outbox row, never rolled back)
  // rc7: the e-mail goes to exactly the people who got the bell (role members, the assignee or the customer's users),
  // plus the optional monitoring copy (NOTIFICATION_EMAIL_CC). No fixed team list.
  const addresses = off.has('EMAIL') ? [] : deps.teamEmails(recipients.emails);
  for (const toAddress of addresses) {
    try {
      await deps.enqueueEmail({
        toAddress,
        subject: plan.emailSubject,
        bodyText: plan.emailBody,
        eventCode: event,
        entityType: 'CommercialInquiry',
        entityId: context.inquiryId ?? undefined,
        ...(context.emailAttachments?.length ? { attachments: [...context.emailAttachments] } : {}),
      });
      result.emailsQueued += 1;
    } catch (err) {
      result.warnings.push(`email to ${toAddress} failed: ${err instanceof Error ? err.message : String(err)}`);
      console.warn('[workflow-notification] email enqueue failed (business not rolled back)', event, err);
    }
  }
  if (addresses.length === 0 && !off.has('EMAIL')) {
    result.warnings.push('no email recipient resolved');
  }

  if (plan.customerNotice && !customerNeverNotifiedOf(event)) await deliverCustomerNotice(event, context, plan.customerNotice, deps, result);

  return result;
}

/** The customer's own users read the customer wording: bell + e-mail to each of their addresses. */
async function deliverCustomerNotice(
  event: WorkflowNotificationEvent,
  context: WorkflowNotificationContext,
  notice: NonNullable<WorkflowNotificationPlan['customerNotice']>,
  deps: WorkflowNotificationDeps,
  result: WorkflowNotificationResult
): Promise<void> {
  let recipients: ResolvedRecipients = { userIds: [], emails: [] };
  try {
    recipients = await resolveRecipients({ audience: { kind: 'customer', customerMasterId: notice.customerMasterId } }, deps);
  } catch (err) {
    result.warnings.push(`customer lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  for (const userAccountId of recipients.userIds) {
    try {
      await deps.createUserNotification({
        userAccountId,
        title: notice.title,
        message: notice.message,
        eventCode: event,
        entityType: 'CommercialInquiry',
        entityId: context.inquiryId ?? undefined,
        link: notice.link,
      });
      result.inAppCreated += 1;
    } catch (err) {
      result.warnings.push(`customer in-app failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const team = new Set(deps.teamEmails([]));
  for (const toAddress of recipients.emails.filter((address) => !team.has(address))) {
    try {
      await deps.enqueueEmail({
        toAddress,
        subject: notice.emailSubject,
        bodyText: notice.emailBody,
        eventCode: event,
        entityType: 'CommercialInquiry',
        entityId: context.inquiryId ?? undefined,
      });
      result.emailsQueued += 1;
    } catch (err) {
      result.warnings.push(`email to ${toAddress} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
