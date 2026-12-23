/**
 * R13-10B (rule 11): lists the Sales Orders that were replaced by a later order of the same quotation under the earlier rules (each superseded order
 * and the order that replaced it). READ ONLY: nothing is converted into revisions and nothing is changed: every such order has its own Rev.0 and its
 * own number, and a person decides which chains, if any, to merge. Uses DATABASE_URL.
 *
 *   npx tsx scripts/listSupersededSalesOrderChains.ts
 */
import { getPrisma, disconnectPrisma } from '../src/server/db';

async function main() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');
  const replaced = await prisma.epcSalesOrder.findMany({
    where: { OR: [{ status: 'SUPERSEDED' }, { supersedesSalesOrderId: { not: null } }] },
    select: { id: true, salesOrderNumber: true, status: true, revisionNo: true, supersedesSalesOrderId: true, quotation: { select: { quotationNumber: true, versionNo: true } } },
    orderBy: { createdAt: 'asc' },
  });
  console.log(`${replaced.length} Sales Order(s) are part of a chain made under the earlier rules.`);
  for (const o of replaced) {
    const prev = o.supersedesSalesOrderId ? replaced.find((r) => r.id === o.supersedesSalesOrderId)?.salesOrderNumber ?? o.supersedesSalesOrderId : null;
    console.log(`  ${o.salesOrderNumber} (${o.status}, old revisionNo ${o.revisionNo}, ${o.quotation ? `${o.quotation.quotationNumber} V${o.quotation.versionNo}` : 'no quotation'})${prev ? ` replaced ${prev}` : ''}`);
  }
}

main()
  .then(() => disconnectPrisma())
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
