// B1: one Sales quotation that nobody owns, in the Local region (an _e2e database only), for the salesTakeOwnership
// step. It is made as a customer's inquiry copied to the Sales path is: a draft on the Sales path, created by a name
// that is no Sales user, with no assignee. Prints its number. Running it again adds another. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const number = `E2E-UNOWNED-${stamp}`;
const row = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number,
    inquiryGroupKey: number,
    customerId: 'E2E-UNOWNED',
    customerName: 'Energya Standard Test Customer',
    projectName: `E2E unowned ${stamp}`,
    createdBy: 'E2E customer portal',
    status: 'DRAFT',
    marketRegion: 'LOCAL',
    commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES', transactionType: 'Customer Request' },
    lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 0.6/1kV 4x50 sqmm Cu PVC', requestedLengthMeters: 1000 }] },
  },
});
console.log(JSON.stringify({ id: row.id, number }));
await disconnectPrisma();
