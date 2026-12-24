/**
 * One-time idempotent Phase 3B organizational hierarchy backfill for the 24 canonical accounts
 * and optional DEMO-TO team display rename.
 *
 * - Runs at most once per database via persistent AuditEvent marker
 *   `entity='System', action='ORG_HIERARCHY_BACKFILL_V1'` so subsequent admin edits in S4
 *   are never overwritten on restart.
 * - Preserves all UserAccount IDs, emails, usernames, password hashes, roles, permissions,
 *   and CustomerUser links.
 * - Sets `isTechnicalOfficeDepartmentHead = false` on all accounts (fail-safe Gate 3B).
 *
 * Usage:
 *   npx tsx scripts/backfillOrgHierarchy.ts --dry-run
 *   npx tsx scripts/backfillOrgHierarchy.ts
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';

dotenv.config();

export const ORG_HIERARCHY_BACKFILL_MARKER = {
  entity: 'System',
  entityId: 'ORG_HIERARCHY_BACKFILL_V1',
  action: 'ORG_HIERARCHY_BACKFILL_V1',
} as const;

export interface OrgAccountSpec {
  email: string;
  fullName: string;
  department: string;
  section: string;
  company: string | null;
  reportToEmail: string | null;
  isTechnicalOfficeDepartmentHead: boolean;
}

export const PHASE3B_ORG_ACCOUNT_MATRIX: OrgAccountSpec[] = [
  { email: 'admin@energya.com', fullName: 'Development Bootstrap Administrator', department: 'Administration', section: 'System Bootstrap', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'ehab.maher@energya.com', fullName: 'Ehab Maher', department: 'Administration', section: 'Platform Admin', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'admin.test@energya.local', fullName: 'Sherif El-Naggar', department: 'Administration', section: 'Platform Admin', company: 'Energya Cables', reportToEmail: 'ehab.maher@energya.com', isTechnicalOfficeDepartmentHead: false },
  { email: 'to.manager@energya.local', fullName: 'Hany Gamal', department: 'Technical Office', section: 'Section Head', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'to.engineer@energya.local', fullName: 'Karim El-Sayed', department: 'Technical Office', section: 'Design', company: 'Energya Cables', reportToEmail: 'to.manager@energya.local', isTechnicalOfficeDepartmentHead: false },
  { email: 'technical@energya.com', fullName: 'Eng. Tarek Hasan', department: 'Technical Office', section: 'Design', company: 'Energya Cables', reportToEmail: 'to.manager@energya.local', isTechnicalOfficeDepartmentHead: false },
  { email: 'sales@energya.com', fullName: 'Eng. Mohamed Ahmed', department: 'Sales', section: 'Commercial Leadership', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'm.ahmed@energya.com', fullName: 'Mohamed Ahmed', department: 'Sales', section: 'Commercial Sales', company: 'Energya Cables', reportToEmail: 'sales@energya.com', isTechnicalOfficeDepartmentHead: false },
  { email: 'sales.manager@energya.local', fullName: 'Rania Sobhy', department: 'Sales', section: 'Sales Management', company: 'Energya Cables', reportToEmail: 'sales@energya.com', isTechnicalOfficeDepartmentHead: false },
  { email: 'sales.rep@energya.local', fullName: 'Dalia Fouad', department: 'Sales', section: 'Inside Sales', company: 'Energya Cables', reportToEmail: 'sales.manager@energya.local', isTechnicalOfficeDepartmentHead: false },
  { email: 'k.salem@energya.com', fullName: 'Khaled Salem', department: 'Costing', section: 'Costing Leadership', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'costing.manager@energya.local', fullName: 'Adel Rashad', department: 'Costing', section: 'Costing Management', company: 'Energya Cables', reportToEmail: 'k.salem@energya.com', isTechnicalOfficeDepartmentHead: false },
  { email: 'costing.user@energya.local', fullName: 'Salma Fathy', department: 'Costing', section: 'Pricing', company: 'Energya Cables', reportToEmail: 'costing.manager@energya.local', isTechnicalOfficeDepartmentHead: false },
  { email: 'n.nabil@energya.com', fullName: 'Nader Nabil', department: 'Procurement', section: 'Plant Procurement', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'procurement.manager@energya.local', fullName: 'Omar Khalil', department: 'Procurement', section: 'Procurement Management', company: 'Energya Cables', reportToEmail: 'n.nabil@energya.com', isTechnicalOfficeDepartmentHead: false },
  { email: 'procurement.user@energya.local', fullName: 'Yara Nabil', department: 'Procurement', section: 'Purchasing', company: 'Energya Cables', reportToEmail: 'procurement.manager@energya.local', isTechnicalOfficeDepartmentHead: false },
  { email: 'finance.manager@energya.local', fullName: 'Hassan Ibrahim', department: 'Finance', section: 'Finance Management', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'finance.user@energya.local', fullName: 'Mostafa Adel', department: 'Finance', section: 'Financial Control', company: 'Energya Cables', reportToEmail: 'finance.manager@energya.local', isTechnicalOfficeDepartmentHead: false },
  { email: 'reports.viewer@energya.local', fullName: 'Nourhan Hassan', department: 'Management', section: 'Executive Reporting', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'auditor@energya.local', fullName: 'Amr Soliman', department: 'Audit', section: 'Internal Audit', company: 'Energya Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'david.smith@elandcables.com', fullName: 'Eng. David Smith', department: 'External Customer', section: 'ELAND Cables', company: 'ELAND Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'customer.vip@energya.local', fullName: 'Eland', department: 'External Customer', section: 'ELAND Cables', company: 'ELAND Cables', reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'customer.std@energya.local', fullName: 'Hossam El-Din', department: 'External Customer', section: 'Standard Customer', company: null, reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
  { email: 'standard.test@energya.local', fullName: 'Wael Mansour', department: 'External Customer', section: 'Standard Customer', company: null, reportToEmail: null, isTechnicalOfficeDepartmentHead: false },
];

export interface BackfillOrgHierarchyResult {
  dryRun: boolean;
  alreadyApplied: boolean;
  markerWritten: boolean;
  updatedAccounts: number;
  renamedDemoTeam: boolean;
}

export async function backfillOrgHierarchy(
  prisma: any,
  options?: { dryRun?: boolean; createdBy?: string }
): Promise<BackfillOrgHierarchyResult> {
  const dryRun = options?.dryRun === true;
  const createdBy = options?.createdBy || 'phase3b-org-backfill';

  const existingMarker = await prisma.auditEvent.findFirst({
    where: {
      entity: ORG_HIERARCHY_BACKFILL_MARKER.entity,
      action: ORG_HIERARCHY_BACKFILL_MARKER.action,
    },
    select: { id: true },
  });
  if (existingMarker) {
    return {
      dryRun,
      alreadyApplied: true,
      markerWritten: false,
      updatedAccounts: 0,
      renamedDemoTeam: false,
    };
  }

  const users: Array<{
    id: string;
    email: string;
    fullName: string;
    department: string | null;
    section: string | null;
    company: string | null;
    reportToUserId: string | null;
    isTechnicalOfficeDepartmentHead: boolean;
  }> = await prisma.userAccount.findMany({
    where: { email: { in: PHASE3B_ORG_ACCOUNT_MATRIX.map((s) => s.email) } },
    select: {
      id: true,
      email: true,
      fullName: true,
      department: true,
      section: true,
      company: true,
      reportToUserId: true,
      isTechnicalOfficeDepartmentHead: true,
    },
  });
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));

  const pendingUpdates = PHASE3B_ORG_ACCOUNT_MATRIX.flatMap((spec) => {
    const user = byEmail.get(spec.email.toLowerCase());
    if (!user) return [];
    const manager = spec.reportToEmail ? byEmail.get(spec.reportToEmail.toLowerCase()) : null;
    const targetReportToId = manager?.id ?? null;
    const changed =
      user.fullName !== spec.fullName ||
      user.department !== spec.department ||
      user.section !== spec.section ||
      user.company !== spec.company ||
      user.reportToUserId !== targetReportToId ||
      user.isTechnicalOfficeDepartmentHead !== spec.isTechnicalOfficeDepartmentHead;
    return changed ? [{ user, spec, targetReportToId }] : [];
  });

  const demoTeam = await prisma.orgTeam.findUnique({
    where: { code: 'DEMO-TO' },
    select: { id: true, name: true },
  });
  const needsTeamRename = Boolean(demoTeam && demoTeam.name !== 'Technical Office Design Team');

  if (dryRun) {
    return {
      dryRun: true,
      alreadyApplied: false,
      markerWritten: false,
      updatedAccounts: pendingUpdates.length,
      renamedDemoTeam: needsTeamRename,
    };
  }

  await prisma.$transaction(async (tx: any) => {
    for (const item of pendingUpdates) {
      await tx.userAccount.update({
        where: { id: item.user.id },
        data: {
          fullName: item.spec.fullName,
          department: item.spec.department,
          section: item.spec.section,
          company: item.spec.company,
          reportToUserId: item.targetReportToId,
          isTechnicalOfficeDepartmentHead: item.spec.isTechnicalOfficeDepartmentHead,
        },
      });
    }
    if (needsTeamRename && demoTeam) {
      await tx.orgTeam.update({
        where: { id: demoTeam.id },
        data: { name: 'Technical Office Design Team' },
      });
    }
    await tx.auditEvent.create({
      data: {
        actorId: null,
        actorName: createdBy,
        entity: ORG_HIERARCHY_BACKFILL_MARKER.entity,
        entityId: ORG_HIERARCHY_BACKFILL_MARKER.entityId,
        action: ORG_HIERARCHY_BACKFILL_MARKER.action,
        newValue: {
          updatedAccounts: pendingUpdates.length,
          renamedDemoTeam: needsTeamRename,
        },
        message: `Applied Phase 3B org hierarchy backfill to ${pendingUpdates.length} account(s).`,
      },
    });
  });

  return {
    dryRun: false,
    alreadyApplied: false,
    markerWritten: true,
    updatedAccounts: pendingUpdates.length,
    renamedDemoTeam: needsTeamRename,
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required.');
  const res = await backfillOrgHierarchy(prisma, { dryRun });
  console.log(
    `[phase3b-org-backfill] alreadyApplied=${res.alreadyApplied} dryRun=${res.dryRun} updatedAccounts=${res.updatedAccounts} renamedDemoTeam=${res.renamedDemoTeam} markerWritten=${res.markerWritten}`
  );
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('backfillOrgHierarchy.ts');

if (isEntrypoint) {
  main()
    .catch((err) => {
      console.error('[phase3b-org-backfill] failed', err);
      process.exitCode = 1;
    })
    .finally(() => disconnectPrisma());
}
