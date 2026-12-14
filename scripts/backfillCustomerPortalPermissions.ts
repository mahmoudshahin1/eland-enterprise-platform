/**
 * One-time idempotent backfill granting DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES
 * to legacy ACTIVE CustomerUser links that have zero CustomerUserPermission rows.
 *
 * Security invariants (F-008):
 * - Runs at most once per database: checks/writes persistent AuditEvent marker
 *   `entity='System', action='CUSTOMER_PORTAL_PERMISSION_BACKFILL_V1'`.
 * - Even on the first run, skips any CustomerUser whose permissions were ever
 *   explicitly set by a customer owner or internal admin (zero rows may be
 *   deliberate).
 * - `--dry-run` lists targets without writing permissions or the marker.
 *
 * Usage:
 *   npx tsx scripts/backfillCustomerPortalPermissions.ts --dry-run
 *   npx tsx scripts/backfillCustomerPortalPermissions.ts
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import {
  EXPLICIT_PORTAL_PERMISSION_AUDIT_FILTERS,
  ensureDefaultCustomerPortalPermissions,
  type CustomerPermissionDbClient,
} from '../src/server/customerPortalPermissions';

dotenv.config();

export const CUSTOMER_PORTAL_BACKFILL_MARKER = {
  entity: 'System',
  entityId: 'CUSTOMER_PORTAL_PERMISSION_BACKFILL_V1',
  action: 'CUSTOMER_PORTAL_PERMISSION_BACKFILL_V1',
} as const;

export interface BackfillCustomerPortalPermissionsResult {
  dryRun: boolean;
  alreadyApplied: boolean;
  markerWritten: boolean;
  eligibleLinks: number;
  skippedAuditManagedLinks: number;
  seededLinks: number;
  createdPermissions: number;
  targets: Array<{ customerUserId: string; email: string | null; customerCode: string | null }>;
}

export type BackfillTxClient = CustomerPermissionDbClient & {
  auditEvent: {
    create: (args: { data: Record<string, unknown> }) => Promise<unknown>;
  };
};

export type BackfillPrismaLike = {
  customerUser: {
    findMany: (args: unknown) => Promise<
      Array<{
        id: string;
        customer?: { code?: string | null } | null;
        userAccount?: { email?: string | null } | null;
      }>
    >;
  };
  auditEvent: {
    findFirst: (args: unknown) => Promise<{ id: string } | null>;
    findMany: (args: unknown) => Promise<Array<{ entityId: string }>>;
  };
  $transaction: <T>(fn: (tx: BackfillTxClient) => Promise<T>) => Promise<T>;
};

export async function backfillCustomerPortalPermissions(
  prisma: BackfillPrismaLike,
  options?: { dryRun?: boolean; createdBy?: string }
): Promise<BackfillCustomerPortalPermissionsResult> {
  const dryRun = options?.dryRun === true;
  const createdBy = options?.createdBy || 'backfill-customer-portal-permissions';

  const existingMarker = await prisma.auditEvent.findFirst({
    where: {
      entity: CUSTOMER_PORTAL_BACKFILL_MARKER.entity,
      action: CUSTOMER_PORTAL_BACKFILL_MARKER.action,
    },
    select: { id: true },
  });

  if (existingMarker) {
    return {
      dryRun,
      alreadyApplied: true,
      markerWritten: false,
      eligibleLinks: 0,
      skippedAuditManagedLinks: 0,
      seededLinks: 0,
      createdPermissions: 0,
      targets: [],
    };
  }

  const missingLinks = await prisma.customerUser.findMany({
    where: {
      status: 'ACTIVE',
      permissions: { none: {} },
    },
    select: {
      id: true,
      customer: { select: { code: true } },
      userAccount: { select: { email: true } },
    },
    orderBy: { id: 'asc' },
  });

  const missingIds = missingLinks.map((link) => link.id);
  const explicitAuditRows = missingIds.length
    ? await prisma.auditEvent.findMany({
        where: {
          entityId: { in: missingIds },
          OR: EXPLICIT_PORTAL_PERMISSION_AUDIT_FILTERS.map((filter) => ({
            entity: filter.entity,
            action: filter.action,
          })),
        },
        select: { entityId: true },
      })
    : [];
  const explicitlyManagedIds = new Set(explicitAuditRows.map((row) => row.entityId));

  const eligibleLinksRows = missingLinks.filter((link) => !explicitlyManagedIds.has(link.id));
  const skippedAuditManagedLinks = missingLinks.length - eligibleLinksRows.length;

  const targets = eligibleLinksRows.map((link) => ({
    customerUserId: link.id,
    email: link.userAccount?.email ?? null,
    customerCode: link.customer?.code ?? null,
  }));

  if (dryRun) {
    return {
      dryRun: true,
      alreadyApplied: false,
      markerWritten: false,
      eligibleLinks: targets.length,
      skippedAuditManagedLinks,
      seededLinks: 0,
      createdPermissions: 0,
      targets,
    };
  }

  const { seededLinks, createdPermissions } = await prisma.$transaction(async (tx) => {
    let seeded = 0;
    let created = 0;
    for (const link of eligibleLinksRows) {
      const res = await ensureDefaultCustomerPortalPermissions(tx, link.id, createdBy);
      if (res.seeded) {
        seeded += 1;
        created += res.count;
      }
    }
    await tx.auditEvent.create({
      data: {
        actorId: null,
        actorName: createdBy,
        entity: CUSTOMER_PORTAL_BACKFILL_MARKER.entity,
        entityId: CUSTOMER_PORTAL_BACKFILL_MARKER.entityId,
        action: CUSTOMER_PORTAL_BACKFILL_MARKER.action,
        newValue: {
          eligibleLinks: targets.length,
          skippedAuditManagedLinks,
          seededLinks: seeded,
          createdPermissions: created,
        },
        message: `One-time customer portal default permission backfill seeded ${seeded} active link(s) and skipped ${skippedAuditManagedLinks} audit-managed link(s).`,
      },
    });
    return { seededLinks: seeded, createdPermissions: created };
  });

  return {
    dryRun: false,
    alreadyApplied: false,
    markerWritten: true,
    eligibleLinks: targets.length,
    skippedAuditManagedLinks,
    seededLinks,
    createdPermissions,
    targets,
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const prisma = getPrisma();
  if (!prisma) {
    throw new Error('DATABASE_URL is required to backfill customer portal permissions.');
  }
  const result = await backfillCustomerPortalPermissions(prisma as unknown as BackfillPrismaLike, {
    dryRun,
  });
  console.log(
    `[customer-portal-permissions] alreadyApplied=${result.alreadyApplied} dryRun=${result.dryRun} eligible=${result.eligibleLinks} skippedAuditManaged=${result.skippedAuditManagedLinks} seeded=${result.seededLinks} permissionsCreated=${result.createdPermissions} markerWritten=${result.markerWritten}`
  );
  if (dryRun && result.targets.length > 0) {
    for (const target of result.targets) {
      console.log(`  - ${target.customerUserId} (${target.email || 'no-email'} / ${target.customerCode || 'no-customer'})`);
    }
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/backfillCustomerPortalPermissions.ts');

if (isEntrypoint) {
  main()
    .catch((err) => {
      console.error('[customer-portal-permissions]', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => disconnectPrisma());
}
