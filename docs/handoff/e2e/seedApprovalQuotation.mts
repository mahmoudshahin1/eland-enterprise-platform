// R13-4 review fix 1: one Local Sales quotation that waits for a pricing approval (an _e2e database only), for the
// "Waiting for my approval" chip of the Sales manager pilot (step r13ManagerPilots). It is a priced draft owned and priced by
// the Local Sales representative sales.local.1, with an approval-required alarm on its line and no stored approval, so
// the Local Sales manager may approve it (not the owner, not who priced it) and the Export Europe manager may not.
// Prints its id and number. Running it again adds another. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { ALARM_FALLBACK_0PCT_MARGIN } = await appImport('src/domain/pricingAlarms.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');
const rep = await prisma.userAccount.findFirstOrThrow({ where: { username: 'sales.local.1' } });
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const number = `E2E-APPROVAL-${stamp}`;
const inquiry = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number,
    inquiryGroupKey: number,
    customerId: customer.id,
    customerName: customer.name,
    projectName: `E2E approval ${stamp}`,
    status: 'DRAFT',
    marketRegion: 'LOCAL',
    salesAssigneeUserId: rep.id,
    createdBy: rep.fullName,
    commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' },
  },
});
await prisma.commercialQuotation.create({
  data: {
    quotationNumber: number,
    inquiryId: inquiry.id,
    customerId: customer.id,
    customerName: customer.name,
    status: 'DRAFT',
    sellingPrice: 1000,
    commercialPricingStatus: 'PRICING_APPROVAL_REQUIRED',
    commercialOfferSnapshot: { salesPricedBy: { userId: rep.id, name: rep.fullName, at: new Date().toISOString() } },
    lines: { create: [{ lineNumber: 1, itemDescription: 'NYY 0.6/1kV 4x16 sqmm Cu PVC', alarmCodes: [ALARM_FALLBACK_0PCT_MARGIN] }] },
  },
});
console.log(JSON.stringify({ id: inquiry.id, number }));
await disconnectPrisma();
