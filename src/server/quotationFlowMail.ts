/**
 * The mail of a Technical Office path step: the quotation number, its facts and its cables, and the one summary the
 * administrator gets when the whole path is finished. It reads only what every reader of the step may see: never a
 * price, a cost, a margin, a material or a BOM.
 */
import { getPrisma } from './db';
import { buildQuotationEmail, MAIL_CABLE_ROWS, type NotificationEmail } from '../domain/notificationEmailTemplate';
import { REGION_LABEL, whereNowLabel, type FlowStage, type FlowToStatus } from '../domain/quotationFlow';
import { CAIRO_TIME_ZONE } from '../domain/cairoDateTime';
import { notificationPaths } from '../domain/notificationTargets';
import { absolute } from '../domain/workflowNotificationPlan';
import { technicalSummaryLine } from './quotationFlowReleaseSummary';
import type { QuotationFlowNotice } from './quotationFlowNotifications';

/** "57 minutes", "5 hours", "3 days": the largest unit that says something. */
export function timeTaken(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

const when = (at: Date) => `${at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: CAIRO_TIME_ZONE })} (Cairo)`;
const day = (at: Date) => at.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: CAIRO_TIME_ZONE });
const url = (link: string) => absolute(link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null);

export async function loadMailFacts(inquiryId: string) {
  const prisma = getPrisma();
  if (!prisma) return null;
  const inquiry = await prisma.commercialInquiry.findUnique({
    where: { id: inquiryId },
    select: {
      projectName: true,
      customerReference: true,
      requestedDeliveryDate: true,
      status: true,
      quotationFlow: { select: { id: true, stage: true, toStatus: true, holderUserId: true } },
      lines: { orderBy: { lineNumber: 'asc' }, take: MAIL_CABLE_ROWS, select: { lineNumber: true, cableDescription: true, requestedLengthMeters: true } },
      _count: { select: { lines: true } },
    },
  });
  if (!inquiry) return null;
  const holderId = inquiry.quotationFlow?.holderUserId;
  const holder = holderId ? await prisma.userAccount.findUnique({ where: { id: holderId }, select: { fullName: true } }) : null;
  return { ...inquiry, holderName: holder?.fullName ?? null };
}
export type MailFacts = NonNullable<Awaited<ReturnType<typeof loadMailFacts>>>;

/** What the reader has to do, by the step and by whose page the button opens. */
function todoFor(n: QuotationFlowNotice, link: string): string {
  const toSales = link === notificationPaths.salesQuotation(n.inquiryId);
  const planning = link === notificationPaths.departmentBox('planning', n.inquiryId);
  const procurement = link === notificationPaths.departmentBox('procurement', n.inquiryId);
  const nothing = 'Nothing to do for now. Open it to follow.';
  switch (n.action) {
    case 'send_to_technical_office':
      return n.holderUserId ? 'Open it and carry on with the technical work.' : 'Take it, or assign it to an engineer.';
    case 'send_to_costing':
      return 'Answer the question from Sales.';
    case 'return_to_costing':
      return 'Work out the cost again.';
    case 'costing_reply':
      return 'Read the answer from Costing.';
    case 'assign':
    case 'delegate':
      // The mail to the engineer who had it names them as no longer holding it.
      return n.targetUserId ? 'Open it and do the technical work.' : nothing;
    case 'hold':
      return toSales ? 'Read the reason below. Nothing else to do for now.' : 'Check the reason and reassign it if needed.';
    case 'send_to_procurement':
      return procurement ? 'Say whether the material is available.' : nothing;
    case 'procurement_reply':
      return 'Open it and carry on with the technical work.';
    case 'return_to_sales':
      return 'Read the comment, then make a new version to send it again.';
    case 'reject':
      return toSales ? 'Read the reason. Make a new version if it should go again.' : nothing;
    case 'costing_return_to_technical_office':
      return toSales ? nothing : planning ? 'Wait for the next release before you plan from it.' : 'Open it, correct it and release it again.';
    case 'release':
      return link === notificationPaths.costingQuotation(n.inquiryId) ? 'Cost the cables.' : planning ? 'Plan from the quantities. Nothing to approve.' : nothing;
    case 'costing_complete':
      return 'Prepare the offer for the customer.';
    case 'return_to_box':
      return 'Assign it to an engineer if it should not wait in the box.';
    default:
      return 'Nothing to do. Open it to see what changed.';
  }
}

/** Sales, Technical Office, Costing, Sales, and where the quotation is; nothing for a closed one. */
function pathOf(f: MailFacts): { steps: readonly string[]; now: number } | null {
  const flow = f.quotationFlow;
  const now = !flow || flow.stage === 'SALES' ? (flow?.toStatus === 'RELEASED' ? 3 : 0) : flow.stage === 'TECHNICAL_OFFICE' || flow.stage === 'PROCUREMENT' ? 1 : flow.stage.startsWith('COSTING') ? 2 : -1;
  return now < 0 ? null : { steps: ['Sales', 'Technical Office', 'Costing', 'Sales'], now };
}

function factRows(n: QuotationFlowNotice, f: MailFacts, sentAt: Date): Array<[string, string | null]> {
  const flow = f.quotationFlow;
  return [
    ['Customer', n.customerName],
    ['Project', f.projectName],
    ['Customer reference', f.customerReference],
    ['Region', n.marketRegion ? REGION_LABEL[n.marketRegion] : null],
    ['Priority', n.priority === 'URGENT' ? 'URGENT' : 'Normal'],
    ['Number of cables', f._count.lines ? String(f._count.lines) : null],
    ['Required date', f.requestedDeliveryDate ? day(f.requestedDeliveryDate) : null],
    ['Sent by', n.actorName],
    ['Sent at', when(sentAt)],
    ['Now with', whereNowLabel({ stage: (flow?.stage ?? 'SALES') as FlowStage, toStatus: (flow?.toStatus ?? 'NOT_SENT') as FlowToStatus }, f.holderName, f.status)],
    ['Reason', n.rejectReasonLabel ?? null],
    ['Procurement answer', n.action === 'procurement_reply' && n.answer ? (n.answer === 'AVAILABLE' ? 'Available' : 'Not available') : null],
    ['Handed over', technicalSummaryLine(n.technicalSummary) || null],
    ['Comment', n.comment || null],
  ];
}

const cablesOf = (f: MailFacts) =>
  f.lines.map((l) => {
    const metres = Number(l.requestedLengthMeters);
    return { line: l.lineNumber, description: l.cableDescription, length: metres > 0 ? `${metres.toLocaleString('en-US')} m` : null };
  });

/** The mail of one entry of planQuotationFlowNotice. */
export function quotationStepMail(n: QuotationFlowNotice, entry: { title: string; message: string; link: string }, facts: MailFacts, sentAt = new Date()): NotificationEmail {
  const handed = technicalSummaryLine(n.technicalSummary);
  // The bell's sentence without the comment (a row of its own) and without what is shown elsewhere. What a cable still
  // misses can name a price or a BOM, so the mail only says that something is missing.
  let lead = n.comment ? entry.message.split(`\n\n${n.actorName}: `)[0] : entry.message;
  if (handed) lead = lead.replace(` ${handed}`, '');
  let todo = todoFor(n, entry.link);
  if (n.previousHolderUserId && /no longer yours/.test(entry.message)) todo = 'Nothing to do. It is no longer yours.';
  if (n.missingData) {
    lead = lead.split(' Still missing: ')[0];
    todo = 'Some cables were costed with something missing. Open it to see which, then use Send back to Costing once it is added.';
  }
  return buildQuotationEmail({
    subject: entry.title,
    heading: entry.title,
    lead,
    todo,
    number: n.inquiryNumber,
    versionNo: n.versionNo,
    urgent: n.priority === 'URGENT',
    facts: factRows(n, facts, sentAt),
    cables: cablesOf(facts),
    cableCount: facts._count.lines,
    path: pathOf(facts),
    actionUrl: url(entry.link),
  });
}

/** The administrator's one mail when Costing has finished: who did each step, when, and the days it took. */
export async function completionSummaryMail(n: QuotationFlowNotice, facts: MailFacts, now = new Date()): Promise<NotificationEmail> {
  const prisma = getPrisma();
  const events = facts.quotationFlow && prisma
    ? await prisma.quotationFlowEvent.findMany({ where: { flowId: facts.quotationFlow.id }, orderBy: { createdAt: 'asc' }, select: { action: true, actorName: true, targetUserId: true, createdAt: true } })
    : [];
  const last = (...actions: string[]) => [...events].reverse().find((e) => actions.includes(e.action));
  const sent = events.find((e) => e.action === 'send_to_technical_office');
  const assigned = last('assign', 'delegate', 'take');
  const engineer = assigned?.targetUserId && prisma ? await prisma.userAccount.findUnique({ where: { id: assigned.targetUserId }, select: { fullName: true } }) : null;
  const timeline = [
    sent && { step: 'Sent to Technical Office', who: sent.actorName ?? '', when: when(sent.createdAt) },
    assigned && { step: 'Assigned', who: engineer?.fullName && engineer.fullName !== assigned.actorName ? `${engineer.fullName} (by ${assigned.actorName})` : assigned.actorName ?? '', when: when(assigned.createdAt) },
    ...[['release', 'Released to Costing'] as const, ['costing_complete', 'Costed'] as const].map(([action, step]) => {
      const e = last(action);
      return e && { step, who: e.actorName ?? '', when: when(e.createdAt) };
    }),
  ].filter((t): t is { step: string; who: string; when: string } => Boolean(t));
  const label = `${n.inquiryNumber} V${n.versionNo}`;
  return buildQuotationEmail({
    subject: `${label} is finished`,
    heading: `${label} is finished`,
    lead: `Costing finished ${label}. It is back with Sales.`,
    todo: 'Nothing to do. This is the summary of the whole path.',
    number: n.inquiryNumber,
    versionNo: n.versionNo,
    urgent: n.priority === 'URGENT',
    // What is still missing and the costing comment stay out of the summary.
    facts: factRows({ ...n, comment: '' }, facts, now).filter(([k]) => k !== 'Sent by' && k !== 'Sent at'),
    cables: cablesOf(facts),
    cableCount: facts._count.lines,
    path: pathOf(facts),
    timeline,
    total: sent ? timeTaken(now.getTime() - sent.createdAt.getTime()) : null,
    actionUrl: url(notificationPaths.salesQuotation(n.inquiryId)),
  });
}
