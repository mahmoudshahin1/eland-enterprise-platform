/**
 * Notifications for the Technical Office path: the bell in the app, an email to the same people,
 * and WhatsApp once it is connected (see integrations/whatsAppNotifier.ts).
 * A failed notification never undoes the step itself.
 */

import type { QuotationMarketRegion, QuotationPriority } from '@prisma/client';
import { getPrisma } from './db';
import { deliverQuotationNotice } from './quotationNoticeDelivery';
import { TECHNICAL_OFFICE_ROLE_CODES, COSTING_ROLE_CODES } from '../domain/workflowNotificationPlan';
import { sendWhatsAppMessage } from './integrations/whatsAppNotifier';
import { REGION_LABEL, type FlowAction } from '../domain/quotationFlow';
import { technicalSummaryLine, type QuotationTechnicalSummary } from './quotationFlowReleaseSummary';
import { notificationPaths } from '../domain/notificationTargets';
import { disabledChannelsFor } from './notificationEventChannels';
import { completionSummaryMail, loadMailFacts, quotationStepMail } from './quotationFlowMail';
import { sectionHeadsWhere } from './sectionHeadRecipients';
import { peopleOfOtherRegions } from './regionalMail';
import { ADMIN_COMPLETION_EVENT } from '../domain/workflowNotificationEvents';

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
  /** The engineer remembered on the path (kept when it leaves the Technical Office). */
  lastHolderUserId?: string | null;
  targetUserId: string | null;
  /** reject: the label of the listed reason. */
  rejectReasonLabel?: string | null;
  /** new_version only: where the replaced version was when Sales copied it. */
  previousStage?: string | null;
  /** release only: drums and containers handed over. */
  technicalSummary?: QuotationTechnicalSummary | null;
  /** costing_complete only: the cables costed with something missing (no BOM, a price of 0), in words. */
  missingData?: string | null;
}

export const TECHNICAL_OFFICE_ROLES: string[] = [...TECHNICAL_OFFICE_ROLE_CODES];
export const COSTING_ROLES: string[] = [...COSTING_ROLE_CODES];
export const PROCUREMENT_ROLES = ['PROCUREMENT_USER', 'PROCUREMENT_MANAGER'];
export const PLANNING_ROLES = ['PLANNING_USER'];
export const TECHNICAL_OFFICE_MANAGER_ROLES = ['TECHNICAL_OFFICE_MANAGER'];
export const ADMINISTRATOR_ROLES = ['SYSTEM_ADMINISTRATOR'];

export function technicalOfficeQuotationLink(inquiryId: string) {
  return notificationPaths.toQuotation(inquiryId);
}

/** Sales opens the quotation itself (that version), where its Technical Office path is followed too (feedback item 5). */
export function salesQuotationLink(inquiryId: string) {
  return notificationPaths.salesQuotation(inquiryId);
}

export function costingQuotationLink(inquiryId: string) {
  return notificationPaths.costingQuotation(inquiryId);
}

export function departmentBoxLink(box: 'procurement' | 'planning', inquiryId: string) {
  // Procurement and Planning have their own pages; old /internal/departments?box= links still redirect there.
  return notificationPaths.departmentBox(box, inquiryId);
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
      // Sent again after Return to Sales: the box has it (nobody holds it), and the engineer who returned it hears that the answer came.
      if (!n.holderUserId && n.lastHolderUserId) {
        const again = `${n.actorName} sent ${label} for ${n.customerName}${region} to the Technical Office again.`;
        return [
          { users: [n.lastHolderUserId], roles: [], link: technicalOfficeQuotationLink(n.inquiryId), title: `${urgent}${label} is back in the box`, message: withComment(`${again} You held it before; take it if you go on with it.`), email: true },
          { users: [], roles: TECHNICAL_OFFICE_ROLES, link: technicalOfficeQuotationLink(n.inquiryId), title: `${urgent}${label} is back in the Technical Office box`, message: withComment(again), email: true },
        ];
      }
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
    case 'return_to_costing':
      return [{ users: [], roles: COSTING_ROLES, link: costingQuotationLink(n.inquiryId), title: `${urgent}${label} is back at Costing`, message: withComment(`${n.actorName} sent ${label} for ${n.customerName} back to work the cost out again.`), email: true }];
    case 'costing_reply':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `Costing answered on ${label}`, message: withComment(`Costing answered your question on ${label}.`), email: true }];
    case 'assign':
    case 'delegate': {
      const out: Recipients[] = [];
      if (n.targetUserId) {
        out.push({
          users: [n.targetUserId],
          roles: [],
          link: technicalOfficeQuotationLink(n.inquiryId),
          title: `${urgent}${label} is assigned to you`,
          message: withComment(`${n.actorName} ${n.action === 'assign' ? 'assigned' : 'delegated'} ${label} for ${n.customerName} to you.`),
          email: true,
        });
      }
      // The engineer who had it is told it moved on (never when they moved it themselves; the actor is skipped anyway).
      if (n.previousHolderUserId && n.previousHolderUserId !== n.targetUserId) {
        out.push({
          users: [n.previousHolderUserId],
          roles: [],
          link: technicalOfficeQuotationLink(n.inquiryId),
          title: `${label} was moved to another engineer`,
          message: withComment(`${n.actorName} reassigned ${label} for ${n.customerName}. It is no longer yours to change.`),
          email: true,
        });
      }
      return out;
    }
    case 'hold':
      return [
        { users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} is on hold at the Technical Office`, message: withComment(`${n.actorName} put ${label} on hold.`), email: true },
        {
          users: [],
          roles: TECHNICAL_OFFICE_MANAGER_ROLES,
          link: technicalOfficeQuotationLink(n.inquiryId),
          title: `${urgent}${label} is on hold`,
          message: withComment(`${n.actorName} put ${label} for ${n.customerName}${region} on hold. The Technical Office counter is paused.`),
          email: true,
        },
      ];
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
        {
          users: [],
          roles: TECHNICAL_OFFICE_MANAGER_ROLES,
          link: technicalOfficeQuotationLink(n.inquiryId),
          title: `${urgent}${label} was sent to Procurement`,
          message: withComment(`${n.actorName} sent ${label} for ${n.customerName}${region} to Procurement to confirm the material.`),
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
    case 'reject': {
      const why = n.rejectReasonLabel ? ` Reason: ${n.rejectReasonLabel}.` : '';
      return [
        { users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} was rejected by the Technical Office`, message: withComment(`${n.actorName} rejected ${label}.${why}`), email: true },
        {
          users: [],
          roles: TECHNICAL_OFFICE_MANAGER_ROLES,
          link: technicalOfficeQuotationLink(n.inquiryId),
          title: `${label} was rejected`,
          message: withComment(`${n.actorName} rejected ${label} for ${n.customerName}${region}.${why}`),
          email: true,
        },
        // The engineer who had it, when a manager rejects it.
        ...(n.previousHolderUserId && n.previousHolderUserId !== n.actorUserId
          ? [{ users: [n.previousHolderUserId], roles: [], link: technicalOfficeQuotationLink(n.inquiryId), title: `${label} was rejected`, message: withComment(`${n.actorName} rejected ${label} for ${n.customerName}. It is no longer yours to change.${why}`), email: true }]
          : []),
      ];
    }
    case 'costing_return_to_technical_office': {
      const last = n.lastHolderUserId ? [n.lastHolderUserId] : [];
      const say = `Costing returned ${label} for ${n.customerName}${region} to the Technical Office. It is in the box, owned by the Technical Office.`;
      return [
        { users: last, roles: [], link: technicalOfficeQuotationLink(n.inquiryId), title: `${urgent}${label} came back from Costing`, message: withComment(say), email: true },
        { users: [], roles: TECHNICAL_OFFICE_MANAGER_ROLES, link: technicalOfficeQuotationLink(n.inquiryId), title: `${urgent}${label} came back from Costing`, message: withComment(`${say} Reassign it if needed.`), email: true },
        { users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} is back at the Technical Office`, message: withComment(`Costing returned ${label} to the Technical Office.`), email: true },
        // Planning was told of the release; its quantities may change now.
        { users: [], roles: PLANNING_ROLES, link: departmentBoxLink('planning', n.inquiryId), title: `${label} went back to the Technical Office`, message: withComment(`Costing returned ${label} to the Technical Office. Wait for the next release before you plan from it.`), email: true },
      ];
    }
    case 'release': {
      const handed = technicalSummaryLine(n.technicalSummary);
      const what = handed ? ` ${handed}` : '';
      return [
        { users: [], roles: COSTING_ROLES, link: costingQuotationLink(n.inquiryId), title: `${urgent}${label} was released to Costing`, message: withComment(`${n.actorName} released ${label} for ${n.customerName}${region}.${what}`), email: true },
        { users: [], roles: PLANNING_ROLES, link: departmentBoxLink('planning', n.inquiryId), title: `${label} was released by the Technical Office`, message: withComment(`${n.actorName} released ${label} for ${n.customerName}${region}.${what}`), email: true },
        { users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `${label} was released to Costing`, message: withComment(`${n.actorName} released ${label}. It is with Costing now.${what}`), email: true },
      ];
    }
    case 'costing_complete':
      return [{ users: sales, roles: [], link: salesQuotationLink(n.inquiryId), title: `Costing finished ${label}`, message: withComment(`Costing finished ${label}. It is back with you.${n.missingData ? ` Still missing: ${n.missingData} Once it is added, use Send back to Costing.` : ''}`), email: true }];
    case 'return_to_box':
      return [
        // A manager's Release to box tells the engineer who held it; the holder's own Return to box tells nobody extra.
        ...(n.previousHolderUserId && n.previousHolderUserId !== n.actorUserId
          ? [{ users: [n.previousHolderUserId], roles: [], link: technicalOfficeQuotationLink(n.inquiryId), title: `${label} was released to the box`, message: withComment(`${n.actorName} released ${label} to the box. It is no longer yours to change.`), email: true }]
          : []),
        {
          users: [],
          roles: TECHNICAL_OFFICE_MANAGER_ROLES,
          link: technicalOfficeQuotationLink(n.inquiryId),
          title: `${urgent}${label} is back in the box`,
          message: withComment(`${n.actorName} put ${label} for ${n.customerName}${region} back in the box.`),
          email: true,
        },
      ];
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

export async function recipientsFor(users: string[], roles: string[], exceptUserId: string): Promise<Array<{ id: string; email: string | null }>> {
  const prisma = getPrisma();
  if (!prisma) return [];
  // A step that tells a department's manager tells its section heads too.
  const heads = sectionHeadsWhere(roles);
  const rows = await prisma.userAccount.findMany({
    where: {
      isActive: true,
      OR: [...(users.length ? [{ id: { in: users } }] : []), ...(roles.length ? [{ roles: { some: { role: { code: { in: roles } } } } }] : []), ...(heads ? [heads] : [])],
    },
    select: { id: true, email: true },
  });
  return rows.filter((r) => r.id !== exceptUserId);
}

export async function notifyQuotationFlow(notice: QuotationFlowNotice): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const eventCode = `QUOTATION_FLOW_${notice.action.toUpperCase()}`;
  const off = await disabledChannelsFor(eventCode).catch(() => new Set<'EMAIL' | 'WHATSAPP' | 'BELL'>());
  // One bell per person for the whole step: someone with two of the roles (Sales and the manager, say)
  // hears once, through the first entry that names them. Never for your own step.
  const told = new Set<string>();
  // A mail that cannot read its facts falls back to the plain one: the notice still goes.
  const facts = await loadMailFacts(notice.inquiryId).catch(() => null);
  // The administrator gets no step mail, only the summary at the end.
  const admins = await recipientsFor([], ADMINISTRATOR_ROLES, '').catch(() => []);
  const noMail = new Set(admins.map((a) => a.id));
  for (const r of planQuotationFlowNotice(notice)) {
    try {
      const fresh = (await recipientsFor(r.users.filter(Boolean), r.roles, notice.actorUserId)).filter((u) => !told.has(u.id));
      for (const u of fresh) told.add(u.id);
      const userIds = fresh.map((u) => u.id);
      // A mail to a whole office goes to the quotation's region; a person the step names always hears.
      const elsewhere = r.roles.length ? await peopleOfOtherRegions(userIds.filter((id) => !r.users.includes(id)), notice.marketRegion) : new Set<string>();
      // One insert for every bell of this entry: a send to the box reaches the whole Technical Office, and
      // one insert per person kept the Sales user waiting (seconds once the server was busy).
      await deliverQuotationNotice(
        fresh,
        { title: r.title, message: r.message, link: r.link, eventCode, entityId: notice.inquiryId, mail: facts ? quotationStepMail(notice, r, facts) : undefined },
        off,
        { email: Boolean(r.email), emailFailure: '[quotation-flow] email enqueue failed (step kept)', noMail: new Set([...noMail, ...elsewhere]) }
      );
      for (const userAccountId of off.has('WHATSAPP') ? [] : userIds) {
        await sendWhatsAppMessage({ userAccountId, text: `${r.title}\n${r.message}`, link: r.link });
      }
    } catch (err) {
      console.warn('[quotation-flow] notification failed (step kept)', err);
    }
  }
  if (notice.action === 'costing_complete' && facts) {
    try {
      const mail = await completionSummaryMail(notice, facts);
      const offAdmin = await disabledChannelsFor(ADMIN_COMPLETION_EVENT.eventCode);
      await deliverQuotationNotice(
        admins,
        { title: mail.subject, message: mail.text, link: salesQuotationLink(notice.inquiryId), eventCode: ADMIN_COMPLETION_EVENT.eventCode, entityId: notice.inquiryId, mail },
        new Set([...offAdmin, 'BELL' as const]),
        { email: true, emailFailure: '[quotation-flow] administrator summary not queued (step kept)' }
      );
    } catch (err) {
      console.warn('[quotation-flow] administrator summary failed (step kept)', err);
    }
  }
}
