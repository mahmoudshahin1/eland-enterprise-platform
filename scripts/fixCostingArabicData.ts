/**
 * Idempotent Gate 3C cleanup script for legacy Arabic-script / CP1256 mojibake
 * values in CostingComponent.description (MATERIAL) and CostingCurrency.symbol (cc-aed).
 *
 * Usage:
 *   npx tsx scripts/fixCostingArabicData.ts --dry-run
 *   npx tsx scripts/fixCostingArabicData.ts
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';

dotenv.config();

const TARGET_MATERIAL_DESC = 'Increment 10 BOM x price layer';
const TARGET_AED_SYMBOL = 'AED';

export interface FixCostingArabicDataResult {
  dryRun: boolean;
  materialUpdated: boolean;
  aedUpdated: boolean;
}

type CostingFixPrisma = {
  costingComponent: {
    findMany: (args: unknown) => Promise<Array<{ id: string; code: string; description: string | null }>>;
    update: (args: unknown) => Promise<unknown>;
  };
  costingCurrency: {
    findMany: (args: unknown) => Promise<Array<{ id: string; code: string; symbol: string | null }>>;
    update: (args: unknown) => Promise<unknown>;
  };
};

const HAS_NON_ASCII_ARABIC_OR_MOJIBAKE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export async function fixCostingArabicData(
  prisma: CostingFixPrisma,
  options?: { dryRun?: boolean }
): Promise<FixCostingArabicDataResult> {
  const dryRun = options?.dryRun === true;
  let materialUpdated = false;
  let aedUpdated = false;

  const materialRows = await prisma.costingComponent.findMany({
    where: { code: 'MATERIAL' },
    select: { id: true, code: true, description: true },
  });
  for (const row of materialRows) {
    if (row.description && HAS_NON_ASCII_ARABIC_OR_MOJIBAKE.test(row.description) && row.description !== TARGET_MATERIAL_DESC) {
      if (!dryRun) {
        await prisma.costingComponent.update({
          where: { id: row.id },
          data: { description: TARGET_MATERIAL_DESC },
        });
      }
      materialUpdated = true;
    }
  }

  const aedRows = await prisma.costingCurrency.findMany({
    where: { OR: [{ id: 'cc-aed' }, { code: 'AED' }] },
    select: { id: true, code: true, symbol: true },
  });
  for (const row of aedRows) {
    if (row.symbol && HAS_NON_ASCII_ARABIC_OR_MOJIBAKE.test(row.symbol) && row.symbol !== TARGET_AED_SYMBOL) {
      if (!dryRun) {
        await prisma.costingCurrency.update({
          where: { id: row.id },
          data: { symbol: TARGET_AED_SYMBOL },
        });
      }
      aedUpdated = true;
    }
  }

  return { dryRun, materialUpdated, aedUpdated };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required.');
  const res = await fixCostingArabicData(prisma as unknown as CostingFixPrisma, { dryRun });
  console.log(
    `[gate-3c] dryRun=${res.dryRun} materialUpdated=${res.materialUpdated} aedUpdated=${res.aedUpdated}`
  );
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('fixCostingArabicData.ts');

if (isEntrypoint) {
  main()
    .catch((err) => {
      console.error('[gate-3c] failed', err);
      process.exitCode = 1;
    })
    .finally(() => disconnectPrisma());
}
