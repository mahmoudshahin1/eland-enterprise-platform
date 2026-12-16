/**
 * Notifications for the Technical Office path: the bell in the app, an email to the same people,
 * and WhatsApp once it is connected (see integrations/whatsAppNotifier.ts).
 * A failed notification never undoes the step itself.
 */

import type { QuotationMarketRegion, QuotationPriority } from '@prisma/client';
import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { TECHNICAL_OFFICE_ROLE_CODES, COSTING_ROLE_CODES, absolute } from '../domain/workflowNotificationPlan';
import { sendWhatsAppMessage } from './integrations/whatsAppNotifier';
import { REGION_LABEL, type FlowAction } from '../domain/quotationFlow';

export interface QuotationFlowNotice {
  /** A path step, or new_version: Sales copied a version that was on the path to a new version. */
  action: FlowAction | 'new_version';
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  customerName: string;
  actorUserId: string;
  actorName: string;
  comment: string;
  answer: 'AVAILABLE' | 'NOT_AVAILABLE' | null;
  priority: QuotationPriority;
  marketRegion: QuotationMarketRegion | null;
  salesUserId: string | null;
  holderUserId: string | null;
  previousHolderUserId: string | null;
  targetUserId: string | null;
  /** new_version only: where the replaced version was when Sales copied it. */
  previousStage?: string | null;
}

export const TECHNICAL_OFFICE_ROLES: string[] = [...TECHNICAL_OFFICE_ROLE_CODES];
export const COSTING_ROLES: string[] = [...COSTING_ROLE_CODES];
export const PROCUREMENT_ROLES = ['PROCUREMENT_USER', 'PROCUREMENT_MANAGER'];
export const PLANNING_ROLES = ['PLANNING_USER'];

export function technicalOfficeQuotationLink(inquiryId: string) {
  return `/internal/technical-office/quotations/${encodeURIComponent(inquiryId)}`;
}

export function salesQuotationLink(inquiryId: string) {
  return `/internal/quotations?tab=technical_path&inquiry=${encodeURIComponent(inquiryId)}`;
}

export function costingQuotationLink(inquiryId: string) {
  return `/internal/costing?tab=quotation_box&inquiry=${encodeURIComponent(inquiryId)}`;
}

export function departmentBoxLink(box: 'procurement' | 'planning', inquiryId: string) {
  return `/internal/departments?box=${box}&inquiry=${encodeURIComponent(inquiryId)}`;
}

interface Recipients {
  users: string[];
  roles: string[];
  link: string;
  title: string;
  message: string;
  email: boolean;
}

/** Who hears about each step, and what they read. Pure, so the rules can be tested. */
export function planQuotationFlowNotice(n: QuotationFlowNotice): Recipients[] {
  const label = `${n.inquiryNumber} V${n.versionNo}`;
  const urgent = n.priority === 'URGENT' ? 'Urgent: ' : '';
  const region = n.marketRegion ? ` (${REGION_LABEL[n.marketRegion]})` : '';
  const withComment = (text: string) => (n.comment ? `${text}\n\n${n.actorName}: ${n.comment}` : text);
  const sales = n.salesUserId ? [n.salesUserId] : [];
  switch (n.action) {
    case 'send_to_technical_office':
      return [
        n.holderUserId
          ? {
              users: [n.holderUserId],
              roles: [],
              link: technicalOfficeQuotationLink(n.inquiryId),
              title: `${urgent}${label} is back with you`,
              message: withComment(`${n.actorName} sent ${label} for ${n.customerName}${region} back to the Technical Office. You held it last time, so it is with you again.`),
              email: true,
            }
          : {
              users: [],
              roles: TECHNICAL_OFFICE_ROLES,
              link: technicalOfficeQuotationLink(n.inquiryId),
              title: `${urgent}New quotation in the Technical Office box: ${label}`,
              message: withComment(`${n.actorName} sent ${label} for ${n.customerName}${region} to the Technical Office.`),
              email: true,
            },
      ];
    case 'send_to_costing':
      return [{ users: [], roles: COSTING_ROLES, link: costingQuotationLink(n.inquiryId), title: `Question from Sales on ${label}`, message: withComment(`${n.actorName} asked Costing about ${label} for ${n.customerName}.`), email: true }];
    case 'costing_reply':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `Costing answered on ${label}`, message: withComment(`Costing answered your question on ${label}.`), email: true }];
    case 'assign':
    case 'delegate':
      return n.targetUserId
        ? [
            {
              users: [n.targetUserId],
              roles: [],
              link: technicalOfficeQuotationLink(n.inquiryId),
              title: `${urgent}${label} is assigned to you`,
              message: withComment(`${n.actorName} ${n.action === 'assign' ? 'assigned' : 'delegated'} ${label} for ${n.customerName} to you.`),
              email: true,
            },
          ]
        : [];
    case 'hold':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} is on hold at the Technical Office`, message: withComment(`${n.actorName} put ${label} on hold.`), email: true }];
    case 'send_to_procurement':
      return [
        {
          users: [],
          roles: PROCUREMENT_ROLES,
          link: departmentBoxLink('procurement', n.inquiryId),
          title: `${urgent}Technical Office asks Procurement about ${label}`,
          message: withComment(`${n.actorName} needs to know whether the material for ${label} is available.`),
          email: true,
        },
      ];
    case 'procurement_reply':
      return n.holderUserId
        ? [
            {
              users: [n.holderUserId],
              roles: [],
              link: technicalOfficeQuotationLink(n.inquiryId),
              title: `Procurement answered on ${label}: ${n.answer === 'AVAILABLE' ? 'available' : 'not available'}`,
              message: withComment(`Procurement answered on ${label}.`),
              email: true,
            },
          ]
        : [{ users: [], roles: TECHNICAL_OFFICE_ROLES, link: technicalOfficeQuotationLink(n.inquiryId), title: `Procurement answered on ${label}`, message: withComment(`Procurement answered on ${label}.`), email: true }];
    case 'return_to_sales':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} was returned to Sales`, message: withComment(`${n.actorName} returned ${label} to Sales.`), email: true }];
    case 'reject':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} was rejected by the Technical Office`, message: withComment(`${n.actorName} rejected ${label}.`), email: true }];
    case 'release':
      return [
        { users: [], roles: COSTING_ROLES, link: costingQuotationLink(n.inquiryId), title: `${urgent}${label} was released to Costing`, message: withComment(`${n.actorName} released ${label} for ${n.customerName}${region}.`), email: true },
        { users: [], roles: PLANNING_ROLES, link: departmentBoxLink('planning', n.inquiryId), title: `${label} was released by the Technical Office`, message: withComment(`${n.actorName} released ${label} for ${n.customerName}${region}.`), email: true },
        { users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} was released to Costing`, message: withComment(`${n.actorName} released ${label}. It is with Costing now.`), email: true },
      ];
    case 'costing_complete':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `Costing finished ${label}`, message: withComment(`Costing finished ${label}. It is back with you.`), email: true }];
    case 'return_to_box':
      return [{ users: [], roles: ['TECHNICAL_OFFICE_MANAGER'], link: technicalOfficeQuotationLink(n.inquiryId), title: `${label} is back in the box`, message: withComment(`${n.actorName} put ${label} back in the box.`), email: false }];
    case 'new_version': {
      // The replaced version leaves every list; tell whoever had it.
      const why = `${n.actorName} copied ${n.inquiryNumber} to a new version (V${n.versionNo}). The earlier version left your list.`;
      const title = `Sales made a new version: ${label}`;
      const out: Recipients[] = [];
      if (n.previousHolderUserId || n.previousStage === 'TECHNICAL_OFFICE' || n.previousStage === 'PROCUREMENT') {
        out.push({
          users: n.previousHolderUserId ? [n.previousHolderUserId] : [],
          roles: n.previousHolderUserId ? [] : ['TECHNICAL_OFFICE_MANAGER'],
          link: technicalOfficeQuotationLink(n.inquiryId),
          title,
          message: `${why} It comes back to the Technical Office when Sales sends the new version.`,
          email: true,
        });
      }
      if (n.previousStage === 'PROCUREMENT') {
        out.push({ users: [], roles: PROCUREMENT_ROLES, link: departmentBoxLink('procurement', n.inquiryId), title, message: `${why} The Technical Office question on it is closed.`, email: true });
      }
      if (n.previousStage === 'COSTING' || n.previousStage === 'COSTING_QUESTION') {
        out.push({ users: [], roles: COSTING_ROLES, link: costingQuotationLink(n.inquiryId), title, message: `${why} The earlier version is closed.`, email: true });
      }
      if (n.previousStage === 'COSTING') {
        out.push({ users: [], roles: PLANNING_ROLES, link: departmentBoxLink('planning', n.inquiryId), title, message: why, email: true });
      }
      return out;
    }
    case 'take':
    case 'resume':
      return [];
  }
}

async function recipientsFor(users: string[], roles: string[], exceptUserId: string): Promise<{ emails: string[]; userIds: string[] }> {
  const prisma = getPrisma();
  if (!prisma) return { emails: [], userIds: [] };
  const rows = await prisma.userAccount.findMany({
    where: {
      isActive: true,
      OR: [...(users.length ? [{ id: { in: users } }] : []), ...(roles.length ? [{ roles: { some: { role: { code: { in: roles } } } } }] : [])],
    },
    select: { id: true, email: true },
  });
  const others = rows.filter((r) => r.id !== exceptUserId);
  return { emails: others.map((r) => r.email).filter(Boolean), userIds: others.map((r) => r.id) };
}

export async function notifyQuotationFlow(notice: QuotationFlowNotice): Promise<void> {
  const eventCode = `QUOTATION_FLOW_${notice.action.toUpperCase()}`;
  for (const r of planQuotationFlowNotice(notice)) {
    try {
      // One bell per person (someone with two of the roles hears once), and never for your own step.
      const { emails, userIds } = await recipientsFor(r.users.filter(Boolean), r.roles, notice.actorUserId);
      for (const userAccountId of userIds) {
        await createUserNotification({ userAccountId, title: r.title, message: r.message, eventCode, entityType: 'CommercialInquiry', entityId: notice.inquiryId, link: r.link });
      }
      if (r.email) {
        for (const toAddress of resolveNotificationEmailRecipients(process.env, emails)) {
          try {
            await enqueueEmail({
              toAddress,
              subject: r.title,
              bodyText: `${r.message}\n\nOpen in Energya Quotation: ${absolute(r.link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null)}`,
              eventCode,
              entityType: 'CommercialInquiry',
              entityId: notice.inquiryId,
            });
          } catch (err) {
            console.warn('[quotation-flow] email enqueue failed (step kept)', err);
          }
        }
      }
      for (const userAccountId of userIds) {
        await sendWhatsAppMessage({ userAccountId, text: `${r.title}\n${r.message}`, link: r.link });
      }
    } catch (err) {
      console.warn('[quotation-flow] notification failed (step kept)', err);
    }
  }
}
