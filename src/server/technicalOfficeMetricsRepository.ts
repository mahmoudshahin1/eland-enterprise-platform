import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { actorRoleCodes } from './orgStructureRepository';
import { computeStageSla, STAGE_TARGETS } from '../domain/stageTargets';
import {
  getTechnicalOfficeDelegationScope,
  isS1AuthorizedActor,
  isS5DirectorAuthorizedActor,
} from './orgHierarchyConcurrency';
import { INQUIRY_VERSION_REF_SELECT, inquiryVersionRef } from './inquiryVersionRef';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const TO_STATES = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'] as const;
const COSTING_STATES = ['COSTING_IN_PROGRESS', 'COSTING_APPROVAL'] as const;
const SALES_STATES = ['SALES_READY', 'CUSTOMER_NOTIFIED'] as const;

function projectWorkItem(r: any, delegatedOwnerIds?: Set<string>, delegatedRequestIds?: Set<string>, actorId?: string) {
  const isDelegated = Boolean(
    actorId &&
      r.assignedToUserId &&
      r.assignedToUserId !== actorId &&
      (delegatedOwnerIds?.has(r.assignedToUserId) || delegatedRequestIds?.has(r.id))
  );
  return {
    id: r.id,
    requestNumber: r.requestNumber,
    state: r.customCableState,
    displayStatus: r.displayStatus,
    customerName: r.customerRef?.name || r.customer || 'Customer name unverified',
    inquiryId: r.inquiryId || null,
    inquiryNumber: r.inquiry?.inquiryNumber || null,
    // Item 12: the version the request belongs to, who sent it to the Technical Office and when.
    inquiryVersion: inquiryVersionRef(r.inquiry),
    sentByName: r.requesterName || null,
    sentAt: r.createdAt,
    description: r.inquiryLine?.cableDescription || r.freeTextSpecification || r.reason || null,
    lineNumber: r.inquiryLine?.lineNumber ?? null,
    requestedLengthMeters: r.inquiryLine?.requestedLengthMeters != null ? Number(r.inquiryLine.requestedLengthMeters) : null,
    requestedQuantity: r.inquiryLine?.requestedQuantity != null ? Number(r.inquiryLine.requestedQuantity) : null,
    assignedToUserId: r.assignedToUserId,
    assignedToName: r.assignedTo?.fullName || null,
    assignedToRole: r.assignedTo?.roles?.[0]?.role?.code || null,
    assignedToJobTitle: r.assignedTo?.jobTitle || null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    escalatedAt: r.escalatedAt,
    escalationResolvedAt: r.escalationResolvedAt,
    escalationReason: r.escalationReason,
    sla: computeStageSla(r.updatedAt, r.customCableState),
    isDelegated,
    readOnlyAwaitingApproval: r.customCableState === 'CABLE_CREATED',
  };
}

/**
 * Item 12: `scope: 'all'` lists every request ever sent to the Technical Office (any custom-cable state),
 * newest first, so the manager sees each inquiry that reached the office. The KPI cards and engineer load
 * keep counting only the requests that are with the office now (`scope: 'open'`, the default).
 */
export type SectionHeadDashboardScope = 'open' | 'all';

const WORK_ITEM_INCLUDE = {
  customerRef: { select: { name: true } },
  inquiry: { select: { inquiryNumber: true, ...INQUIRY_VERSION_REF_SELECT } },
  inquiryLine: { select: { lineNumber: true, cableDescription: true, requestedLengthMeters: true, requestedQuantity: true } },
  assignedTo: {
    select: {
      id: true,
      fullName: true,
      jobTitle: true,
      roles: { include: { role: { select: { code: true } } }, take: 1 },
    },
  },
} as const;

export async function getSectionHeadDashboard(actor: RequestActor, options: { scope?: SectionHeadDashboardScope } = {}) {
  if (!(await isS1AuthorizedActor(actor))) {
    throw issue('FORBIDDEN', 'Only Section Heads, Technical Office Managers, or Administrators can view the Technical Office Dashboard.');
  }
  const scope: SectionHeadDashboardScope = options.scope === 'all' ? 'all' : 'open';
  const prisma = requirePrisma();
  const requests = await prisma.technicalOfficeRequest.findMany({
    where: { customCableState: { in: [...TO_STATES] } },
    include: WORK_ITEM_INCLUDE,
    orderBy: { updatedAt: 'asc' },
    take: 300,
  });

  const engineers = await prisma.userAccount.findMany({
    where: {
      isActive: true,
      status: 'ACTIVE',
      userType: 'internal',
      OR: [
        { department: 'Technical Office' },
        { roles: { some: { role: { code: { in: ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER'] } } } } },
      ],
    },
    select: {
      id: true,
      fullName: true,
      jobTitle: true,
      section: true,
      roles: { include: { role: { select: { code: true } } }, take: 1 },
    },
    orderBy: { fullName: 'asc' },
  });

  const items = requests.map((r) => projectWorkItem(r));
  const listed =
    scope === 'all'
      ? (
          await prisma.technicalOfficeRequest.findMany({
            where: { customCableState: { not: null } },
            include: WORK_ITEM_INCLUDE,
            orderBy: { createdAt: 'desc' },
            take: 300,
          })
        ).map((r) => projectWorkItem(r))
      : items;
  const unassignedCount = items.filter((i) => !i.assignedToUserId).length;
  const awaitingApprovalCount = items.filter((i) => i.state === 'CABLE_CREATED').length;
  const breachedCount = items.filter((i) => i.sla.status === 'BREACHED').length;
  const openEscalationsCount = items.filter((i) => i.escalatedAt && !i.escalationResolvedAt).length;

  return {
    stageTargets: STAGE_TARGETS,
    kpis: {
      activeToRequests: items.length,
      unassignedPool: unassignedCount,
      awaitingApproval: awaitingApprovalCount,
      slaBreached: breachedCount,
      openEscalations: openEscalationsCount,
    },
    engineers: engineers.map((e) => ({
      id: e.id,
      fullName: e.fullName,
      jobTitle: e.jobTitle,
      section: e.section,
      roleCode: e.roles[0]?.role.code || null,
      activeLoad: items.filter((i) => i.assignedToUserId === e.id).length,
    })),
    scope,
    requests: listed,
  };
}

export async function getManagerOverviewDashboard(actor: RequestActor) {
  if (!(await isS5DirectorAuthorizedActor(actor))) {
    throw issue(
      'FORBIDDEN',
      'Only an authorized Technical Office Department Head or System Administrator can access the Technical Manager View.'
    );
  }
  const prisma = requirePrisma();
  const allActive = await prisma.technicalOfficeRequest.findMany({
    where: {
      customCableState: {
        in: [...TO_STATES, ...COSTING_STATES, ...SALES_STATES],
      },
    },
    select: {
      id: true,
      requestNumber: true,
      customCableState: true,
      displayStatus: true,
      updatedAt: true,
      createdAt: true,
      assignedToUserId: true,
      escalatedAt: true,
      escalationResolvedAt: true,
      escalationReason: true,
      escalationCycleCount: true,
      escalatedBy: { select: { id: true, fullName: true } },
      escalatedTo: { select: { id: true, fullName: true } },
      customerRef: { select: { name: true } },
      inquiry: { select: { inquiryNumber: true } },
    },
    orderBy: { updatedAt: 'asc' },
    take: 500,
  });

  const toItems = allActive.filter((r) => (TO_STATES as readonly string[]).includes(String(r.customCableState || '')));
  const costingItems = allActive.filter((r) => (COSTING_STATES as readonly string[]).includes(String(r.customCableState || '')));
  const salesItems = allActive.filter((r) => (SALES_STATES as readonly string[]).includes(String(r.customCableState || '')));
  const openEscalations = allActive.filter((r) => r.escalatedAt && !r.escalationResolvedAt);

  // Aggregate cycle-time statistics ONLY (zero unit costs, BOM totals, or margins exposed).
  const avgAgeHours = (rows: typeof allActive) => {
    if (rows.length === 0) return 0;
    const now = Date.now();
    const total = rows.reduce((sum, r) => sum + Math.max(0, now - r.updatedAt.getTime()) / 3_600_000, 0);
    return Math.round((total / rows.length) * 10) / 10;
  };

  return {
    stageTargets: STAGE_TARGETS,
    departmentSummary: {
      technicalOffice: {
        count: toItems.length,
        breachedCount: toItems.filter((r) => computeStageSla(r.updatedAt, r.customCableState).status === 'BREACHED').length,
        avgAgeHours: avgAgeHours(toItems),
      },
      costing: {
        count: costingItems.length,
        breachedCount: costingItems.filter((r) => computeStageSla(r.updatedAt, r.customCableState).status === 'BREACHED').length,
        avgAgeHours: avgAgeHours(costingItems),
      },
      sales: {
        count: salesItems.length,
        avgAgeHours: avgAgeHours(salesItems),
      },
    },
    openEscalations: openEscalations.map((e) => ({
      id: e.id,
      requestNumber: e.requestNumber,
      state: e.customCableState,
      customerName: e.customerRef?.name || 'Customer name unverified',
      inquiryNumber: e.inquiry?.inquiryNumber || null,
      escalatedAt: e.escalatedAt,
      escalationReason: e.escalationReason,
      cycleNumber: e.escalationCycleCount,
      escalatedBy: e.escalatedBy,
      escalatedTo: e.escalatedTo,
      canResolveByCurrentActor: Boolean(actor.id && e.escalatedBy?.id !== actor.id),
    })),
  };
}

export async function getEngineerMyWork(actor: RequestActor) {
  if (!actor.id || actor.userType === 'customer') {
    throw issue('FORBIDDEN', 'Only internal Technical Office staff can access My Work.');
  }
  const roles = actorRoleCodes(actor);
  const canView =
    roles.includes('TECHNICAL_OFFICE_ENGINEER') ||
    roles.includes('TECHNICAL_OFFICE_MANAGER') ||
    roles.includes('SYSTEM_ADMINISTRATOR');
  if (!canView) {
    throw issue('FORBIDDEN', 'Technical Office access is required for My Work.');
  }
  const prisma = requirePrisma();
  const delegationScope = await getTechnicalOfficeDelegationScope(actor.id);
  const delegatedOwnerIds = new Set(delegationScope.allOwnerIds);
  const delegatedRequestIds = new Set(delegationScope.singleRequestIds);

  const orClauses: Array<Record<string, unknown>> = [{ assignedToUserId: actor.id }];
  if (delegationScope.allOwnerIds.length) {
    orClauses.push({ assignedToUserId: { in: [...delegationScope.allOwnerIds] } });
  }
  if (delegationScope.singleRequestIds.length) {
    orClauses.push({ id: { in: [...delegationScope.singleRequestIds] } });
  }

  const rows = await prisma.technicalOfficeRequest.findMany({
    where: {
      AND: [
        { OR: orClauses },
        { customCableState: { in: [...TO_STATES] } },
      ],
    },
    include: WORK_ITEM_INCLUDE,
    orderBy: { updatedAt: 'asc' },
    take: 200,
  });

  const projected = rows.map((r) => projectWorkItem(r, delegatedOwnerIds, delegatedRequestIds, actor.id));
  return {
    activeEditing: projected.filter((r) => r.state !== 'CABLE_CREATED'),
    awaitingApprovalReadOnly: projected.filter((r) => r.state === 'CABLE_CREATED'),
    stageTargets: STAGE_TARGETS,
  };
}
