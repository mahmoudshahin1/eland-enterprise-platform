import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction, QuotationFlowError } from './quotationFlowService';
import { COST_PREVIEW_NOT_AT_COSTING, COST_PREVIEW_NOT_V2, COST_PREVIEW_ONLY_COSTING, getCostingPreview } from './costingPreviewService';
import { costPreviewParts } from '../domain/costing/costPreview';
import type { CostSheetEstimateInput, CostSheetEstimateResult } from '../domain/costing/costSheetTypes';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/** A fingerprint of every row of every table: any write anywhere changes it. */
async function databaseFingerprint(): Promise<Map<string, string>> {
  const prisma = getPrisma()!;
  const tables = await prisma.$queryRaw<Array<{ name: string }>>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' ORDER BY table_name`;
  const out = new Map<string, string>();
  for (const { name } of tables) {
    const rows = await prisma.$queryRawUnsafe<Array<{ h: string | null }>>(
      `SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${name.replace(/"/g, '""')}" t`
    );
    out.set(name, rows[0]?.h ?? '');
  }
  return out;
}

function changedTables(before: Map<string, string>, after: Map<string, string>): string[] {
  return Array.from(after.keys()).filter((k) => before.get(k) !== after.get(k));
}

/**
 * Costing's cost preview runs the Costing done checks and the V2 costing engine as a dry run: it shows what Costing
 * done then locks, writes nothing anywhere, and names every line that would stop Costing done.
 */
describe('Costing cost preview before Costing done', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CP${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.costingManager = await testPerson(stamp, 'costmgr', 'COSTING_MANAGER');
    people.toManager = await testPerson(stamp, 'tomgr', 'TECHNICAL_OFFICE_MANAGER');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  async function withCopperRate(inquiryId: string) {
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await prisma.commercialInquiry.update({
      where: { id: inquiryId },
      data: {
        commercialMetadata: {
          ...(row.commercialMetadata as Record<string, unknown>),
          copperPriceRate: 9000,
          copperPriceUom: 'MT',
          copperPriceCurrency: 'USD',
          copperPriceSource: 'INQUIRY_OVERRIDE',
          metalPriceDate: '2026-12-10',
        },
      },
    });
  }

  it('shows each cable and the total, and equals what Costing done then locks; it writes nothing', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'SAME',
      [
        { materialNumber: m.copperMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        {
          materialNumber: m.altMaterial,
          drums: [
            { drumCode: m.drums.small, noOfDrums: 2, cuttingLengthM: 400 },
            { drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 900 },
          ],
          tolerancePercent: 2,
        },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    await withCopperRate(inquiryId);
    // Neither cable has an engineering mapping yet: Costing done creates and approves it; the preview only works it out.
    assert.equal(await prisma.cableEngineeringMapping.count({ where: { materialNumber: { in: [m.copperMaterial, m.altMaterial] } } }), 0);

    const flowBefore = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId } });
    const inquiryBefore = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    const auditBefore = await prisma.auditEvent.count();
    const fingerprint = await databaseFingerprint();

    const preview = await getCostingPreview(inquiryId, people.costing);
    // Twice: Refresh preview gives the same numbers and still writes nothing.
    const again = await getCostingPreview(inquiryId, people.costing);

    assert.deepEqual(changedTables(fingerprint, await databaseFingerprint()), [], 'the preview wrote nothing');
    assert.equal(await prisma.auditEvent.count(), auditBefore, 'no audit entry');
    assert.equal(await prisma.cableEngineeringMapping.count({ where: { materialNumber: { in: [m.copperMaterial, m.altMaterial] } } }), 0, 'no mapping created');
    const flowAfter = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId } });
    assert.deepEqual(flowAfter, flowBefore, 'status and holder unchanged');
    const inquiryAfter = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    assert.deepEqual(inquiryAfter, inquiryBefore, 'version, lock and header unchanged');

    assert.equal(preview.complete, true);
    assert.equal(preview.costingDoneWouldPass, true, 'Costing done would pass, and below it does');
    assert.equal(preview.quotationBlocker, null);
    assert.equal(preview.currency, 'USD');
    assert.equal(preview.lines.length, 2);
    assert.deepEqual(preview.lines.map((l) => [l.lineNumber, l.materialNumber, l.metres, l.drums, l.blocker]), [
      [1, m.copperMaterial, 1000, 1, null],
      [2, m.altMaterial, 1700, 3, null],
    ]);
    for (const line of preview.lines) {
      assert.ok(line.lineTotal! > 0 && line.costPerMetre! > 0 && line.parts, `line ${line.lineNumber} is priced`);
      assert.ok(Math.abs(line.costPerMetre! - line.lineTotal! / line.metres) <= 0.00005, `cost per metre of line ${line.lineNumber}`);
      assert.ok(Math.abs(line.costPerKm! - (line.lineTotal! * 1000) / line.metres) <= 0.005, `cost per km of line ${line.lineNumber}`);
      assert.ok(Array.isArray(line.warnings), `warnings of line ${line.lineNumber}`);
      assert.ok(!line.warnings.some((w) => /^Logistics and packing come from the CostSheet estimate/.test(w)), 'no standing engine note as a warning');
    }
    assert.ok(preview.lines[0].parts!.metal > 0, 'copper is costed as metal');
    assert.equal(preview.lines[1].parts!.metal, 0, 'no metal in the PVC cable BOM');
    assert.ok(preview.lines[1].parts!.drums > 0, 'drums are costed');
    assert.equal(preview.total, Math.round((preview.lines[0].lineTotal! + preview.lines[1].lineTotal!) * 100) / 100);
    assert.deepEqual(preview.metals, [{ metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10' }]);
    const usd = preview.exchangeRates.find((r) => r.currency === 'USD');
    assert.ok(usd && usd.rate > 0 && usd.toCurrency === 'LE' && usd.source === 'Exchange rate table' && /^\d{4}-\d{2}-\d{2}$/.test(usd.date ?? ''), JSON.stringify(preview.exchangeRates));
    assert.deepEqual(again.lines, preview.lines);
    assert.equal(again.total, preview.total);

    // Costing done locks exactly these numbers.
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    for (const [i, lineId] of lineIds.entries()) {
      const calc = await prisma.costingCalculation.findFirstOrThrow({ where: { inquiryLineId: lineId, workflowChannel: 'V2_CONFIGURATION' }, orderBy: { createdAt: 'desc' } });
      assert.equal(calc.status, 'LOCKED');
      const output = calc.outputSnapshot as unknown as { totals: { lineTotal: string }; costSheet: { input: CostSheetEstimateInput; result: CostSheetEstimateResult } };
      assert.equal(Number(output.totals.lineTotal), preview.lines[i].lineTotal, `line ${i + 1} total is what Costing done locked`);
      assert.deepEqual(costPreviewParts(output.costSheet), preview.lines[i].parts, `line ${i + 1} parts`);
      assert.equal(output.costSheet.result.km * 1000, preview.lines[i].metres);
    }
    assert.ok(await prisma.cableEngineeringMapping.count({ where: { materialNumber: m.copperMaterial, status: 'APPROVED' } }), 'Costing done approved the mapping');

    // After Costing done the quotation is with Sales: no preview any more.
    await assert.rejects(getCostingPreview(inquiryId, people.costing), (e: unknown) => e instanceof QuotationFlowError && e.code === 'INVALID_STATE' && e.message === COST_PREVIEW_NOT_AT_COSTING);
  });

  it('names what stops Costing done and what is only missing, never makes up a cost, and marks the total incomplete', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'MISSING',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.noBomMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: null },
        { materialNumber: m.unpricedMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: [{ drumCode: m.drums.unpriced, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const fingerprint = await databaseFingerprint();
    const preview = await getCostingPreview(inquiryId, people.costingManager);
    assert.deepEqual(changedTables(fingerprint, await databaseFingerprint()), [], 'the preview wrote nothing');

    assert.equal(preview.complete, false);
    assert.equal(preview.costingDoneWouldPass, false, 'Costing done would refuse, and below it does');
    const [ok, noBom, noDrums, noPrice, drumNoPrice] = preview.lines;
    assert.equal(ok.blocker, null);
    assert.ok(ok.lineTotal! > 0);
    // Only the cable without drums stops Costing done. A missing BOM or price is an alarm (owner decision, 24 Dec) that Issue waits for.
    assert.match(noDrums.blocker ?? '', /saved no drums/);
    assert.equal(noDrums.metres, 0);
    for (const line of [noBom, noPrice, drumNoPrice]) assert.equal(line.blocker, null, `line ${line.lineNumber}`);
    assert.ok(noBom.warnings.includes('The cable has no BOM.'), JSON.stringify(noBom.warnings));
    for (const line of [noBom, noDrums]) {
      assert.equal(line.lineTotal, null, `line ${line.lineNumber} has no made-up cost`);
      assert.equal(line.parts, null);
    }
    // What has no price counts as 0 and is named; everything else on the line is costed.
    assert.ok(noPrice.warnings.some((w) => w.startsWith(`Missing price: RM-NOPRICE-${stamp.toUpperCase()}. Costed at 0`)), JSON.stringify(noPrice.warnings));
    assert.ok(noPrice.lineTotal! > 0 && noPrice.lineTotal! < ok.lineTotal!, 'less than the same cable with every price');
    assert.ok(drumNoPrice.warnings.includes(`No drum price for ${m.drums.unpriced}; packing was treated as 0.`), JSON.stringify(drumNoPrice.warnings));
    assert.equal(drumNoPrice.parts?.drums, 0);
    assert.equal(drumNoPrice.parts?.otherMaterials, ok.parts?.otherMaterials);
    const sum = [ok, noPrice, drumNoPrice].reduce((n, l) => n + l.lineTotal!, 0);
    assert.equal(preview.total, Math.round(sum * 100) / 100, 'the total adds the lines that have a cost');

    // The cable without drums refuses Costing done.
    const err = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing).then(() => null, (e: unknown) => e);
    assert.ok(err instanceof QuotationFlowError);
    const flow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId } });
    assert.equal(flow.stage, 'COSTING');
  });

  it('is for Costing only, on a V2 quotation with Costing', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'ACCESS',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    for (const who of [people.sales, people.engineer, people.toManager]) {
      await assert.rejects(getCostingPreview(inquiryId, who), (e: unknown) => e instanceof QuotationFlowError && e.code === 'FORBIDDEN' && e.message === COST_PREVIEW_ONLY_COSTING);
      // The same people cannot press Costing done either: the preview is for exactly those who can.
      await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, who), (e: unknown) => e instanceof QuotationFlowError);
    }
    // Both Costing roles can (the preview runs; Costing done is pressed in the first test).
    for (const who of [people.costing, people.costingManager]) {
      const preview = await getCostingPreview(inquiryId, who);
      assert.equal(preview.inquiryId, inquiryId);
    }
    const versionA = await quotationWithCosting(
      stamp,
      'VERSIONA',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer },
      { versionA: true }
    );
    await assert.rejects(getCostingPreview(versionA.inquiryId, people.costing), (e: unknown) => e instanceof QuotationFlowError && e.message === COST_PREVIEW_NOT_V2);
  });
});
