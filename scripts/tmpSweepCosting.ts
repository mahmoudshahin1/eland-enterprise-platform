import { getPrisma } from '../src/server/db';
import { buildCostingRequestFromInquiryLine } from '../src/services/costingRequestService';
import { executeCostingForInquiryLine } from '../src/server/costingOrchestrationService';
async function main() {
  const prisma = getPrisma()!;
  const inq = await prisma.commercialInquiry.findFirst({ where: { inquiryNumber: 'INQ-26-12-000057' } });
  const cables = await prisma.cableMaster.findMany({ where: { approvalStatus: 'APPROVED', status: 'ACTIVE' }, select: { materialNumber: true }, orderBy: { materialNumber: 'asc' } });
  const byReason = new Map<string, string[]>();
  let ready = 0, blocked = 0, crashed = 0;
  for (const c of cables) {
    try {
      const built: any = buildCostingRequestFromInquiryLine({ materialNumber: c.materialNumber, requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: null, drumType: null, cableTolerancePercent: null, drumSchedule: null } as any, { currency: inq!.currency, inquiryDate: inq!.inquiryDate, incoterms: inq!.incoterms, commercialMetadata: inq!.commercialMetadata } as any, { previewOnly: true });
      if ('error' in built) { blocked++; const k = 'BUILD: ' + built.error; byReason.set(k, [...(byReason.get(k) ?? []), c.materialNumber]); continue; }
      const res: any = await executeCostingForInquiryLine({ ...built, tolerateMissingRawMaterials: true }, { name: 'sweep' }, { persist: false });
      if (res.status === 'READY' && !(res.blockingReasons ?? []).length) { ready++; continue; }
      blocked++;
      for (const r of res.blockingReasons ?? [`status ${res.status}`]) {
        const k = String(r).replace(/: [A-Z0-9][A-Z0-9_\-.]*$/i, ': <code>').replace(/\d+(\.\d+)?/g, 'N').slice(0, 140);
        byReason.set(k, [...(byReason.get(k) ?? []), c.materialNumber]);
      }
    } catch (e: any) {
      crashed++; const k = 'THROW: ' + String(e?.message ?? e).replace(/\d+(\.\d+)?/g, 'N').slice(0, 140);
      byReason.set(k, [...(byReason.get(k) ?? []), c.materialNumber]);
    }
  }
  console.log(`total=${cables.length} ready=${ready} blocked=${blocked} crashed=${crashed}`);
  for (const [k, v] of [...byReason].sort((a, b) => b[1].length - a[1].length)) console.log(`${v.length}x  ${k}  e.g. ${v.slice(0, 3).join(', ')}`);
  await prisma.$disconnect();
}
main().catch((e) => { console.error('FAILED', e?.message ?? e); process.exit(1); });