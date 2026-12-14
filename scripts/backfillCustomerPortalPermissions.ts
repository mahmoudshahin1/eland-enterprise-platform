/**
 * Idempotent backfill granting DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES
 * to ACTIVE CustomerUser links that have zero CustomerUserPermission rows.
 *
 * Intentionally leaves users who already have at least one permission row untouched
 * (an owner or admin may have deliberately narrowed their permissions).
 *
 * Usage:
 *   npx tsx scripts/backfillCustomerPortalPermissions.ts --dry-run
 *   npx tsx scripts/backfillCustomerPortalPermissions.ts
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import {
  ensureDefaultCustomerPortalPermissions,
  type CustomerPermissionDbClient,
} from '../src/server/customerPortalPermissions';

dotenv.config();

export interface BackfillCustomerPortalPermissionsResult {
  dryRun: boolean;
  eligibleLinks: number;
  seededLinks: number;
  createdPermissions: number;
  targets: Array<{ customerUserId: string; email: string | null; customerCode: string | null }>;
}

type BackfillPrismaLike = {
  customerUser: {
    findMany: (args: unknown) => Promise<
      Array<{
        id: string;
        customer?: { code?: string | null } | null;
        userAccount?: { email?: string | null } | null;
      }>
    >;
  };
  $transaction: <T>(fn: (tx: CustomerPermissionDbClient) => Promise<T>) => Promise<T>;
};

export async function backfillCustomerPortalPermissions(
  prisma: BackfillPrismaLike,
  options?: { dryRun?: boolean; createdBy?: string }
): Promise<BackfillCustomerPortalPermissionsResult> {
  const dryRun = options?.dryRun === true;
  const createdBy = options?.createdBy || 'backfill-customer-portal-permissions';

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

  const targets = missingLinks.map((link) => ({
    customerUserId: link.id,
    email: link.userAccount?.email ?? null,
    customerCode: link.customer?.code ?? null,
  }));

  if (dryRun || missingLinks.length === 0) {
    return {
      dryRun,
      eligibleLinks: targets.length,
      seededLinks: 0,
      createdPermissions: 0,
      targets,
    };
  }

  let seededLinks = 0;
  let createdPermissions = 0;
  for (const link of missingLinks) {
    const res = await prisma.$transaction((tx) =>
      ensureDefaultCustomerPortalPermissions(tx, link.id, createdBy)
    );
    if (res.seeded) {
      seededLinks += 1;
      createdPermissions += res.count;
    }
  }

  return {
    dryRun,
    eligibleLinks: targets.length,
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
    `[customer-portal-permissions] dryRun=${result.dryRun} eligible=${result.eligibleLinks} seeded=${result.seededLinks} permissionsCreated=${result.createdPermissions}`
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
