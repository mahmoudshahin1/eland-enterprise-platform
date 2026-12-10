import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { actorRoleCodes, loadOrgContext, resolveActorVisibility } from './orgStructureRepository';
import { technicalOfficeRequestWhere } from './technicalOfficeVisibilityWhere';
import { isTechnicalOfficeSupervisor } from '../domain/orgStructure';
import {
  eventsFromRows,
  summarizeTickets,
  TECHNICAL_OFFICE_BUSINESS_CALENDAR,
  type HoursMode,
  type TicketSummary,
} from '../domain/technicalOfficeKpi';

export interface KpiView extends TicketSummary {
  hours: HoursMode;
  from: string;
  to: string;
  users: Record<string, string>;
  averages: { engineerMs: number; managerMs: number; openToCloseMs: number | null };
}

const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function getTechnicalOfficeKpi(
  actor: RequestActor,
  query: { from?: string; to?: string; hours?: string }
): Promise<KpiView> {
  const prisma = getPrisma();
  if (!prisma) throw coded('DB_UNAVAILABLE', 'Database is not configured.');
  const { memberships } = await loadOrgContext(actor.id || '');
  if (!isTechnicalOfficeSupervisor(actorRoleCodes(actor), memberships)) {
    throw coded('UNAUTHORIZED', 'Only Technical Office supervisors and managers can view the KPI.');
  }
  const hours: HoursMode = query.hours === 'calendar' ? 'calendar' : 'business';
  const today = new Date();
  const to = query.to && DAY_RE.test(query.to) ? query.to : today.toISOString().slice(0, 10);
  const from = query.from && DAY_RE.test(query.from) ? query.from : new Date(today.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const fromDate = new Date(`${from}T00:00:00Z`);
  const toDate = new Date(`${to}T23:59:59Z`);

  const visibility = await resolveActorVisibility(actor);
  const requests = await prisma.technicalOfficeRequest.findMany({
    where: { AND: [technicalOfficeRequestWhere(visibility), { customCableState: { not: null } }, { updatedAt: { gte: fromDate } }] },
    select: { id: true, events: { orderBy: { createdAt: 'asc' } } },
    take: 500,
  });
  const events = eventsFromRows(
    requests.flatMap((r) =>
      r.events.map((e) => ({
        requestId: r.id,
        createdAt: e.createdAt,
        fromCanonicalStatus: e.fromCanonicalStatus,
        notes: e.notes,
        metadata: e.metadata,
        changedByUserId: e.changedByUserId,
      }))
    )
  );
  const summary = summarizeTickets(events, new Date(), hours, TECHNICAL_OFFICE_BUSINESS_CALENDAR);
  const closedPerDay = summary.closedPerDay.filter((d) => d.day >= from && d.day <= to);
  const perTicket = summary.perTicket;
  const closed = perTicket.filter((t) => t.openToCloseMs !== null);
  const avg = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  const userIds = summary.perUser.map((u) => u.userId);
  const users = userIds.length ? await prisma.userAccount.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [];
  return {
    ...summary,
    closedPerDay,
    hours,
    from,
    to,
    users: Object.fromEntries(users.map((u) => [u.id, u.fullName])),
    averages: {
      engineerMs: avg(perTicket.map((t) => t.engineerMs)),
      managerMs: avg(perTicket.map((t) => t.managerMs)),
      openToCloseMs: closed.length ? avg(closed.map((t) => t.openToCloseMs as number)) : null,
    },
  };
}
