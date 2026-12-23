/**
 * R13-14.4 on the database: Costing's screen has both metals, the exchange rates and every cable's BOM with the price
 * state of each material, whether or not a cable can be costed; the figures are the costing engine's own; a line pinned
 * to an older cable version shows that version's BOM.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { applyLegacyBomToExistingCable } from '../cableLibrary/cableImportApply';
import { getCostingPreview } from '../costingPreviewService';
import { loadQuotationRates } from './quotationCostingRates';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('R13-14.4: metals, rates and BOM prices on Costing\'s screen', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CR${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: masters.altMaterial } });
    // The guard keeps the BOM link of a cable version for good; this test's own cable is let go of here (isolated test database only).
    await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" DISABLE TRIGGER "CableVersion_r13_guard_upd"');
    try {
      await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: masters.altMaterial }, data: { bomVersionId: null } });
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" ENABLE TRIGGER "CableVersion_r13_guard_upd"');
    }
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: masters.altMaterial } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  const drums = () => [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }];
  async function setHeader(inquiryId: string, metals: Record<string, unknown>) {
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { ...(row.commercialMetadata as Record<string, unknown>), ...metals } as object } });
  }
  const COPPER = { copperPriceRate: 9000, copperPriceUom: 'MT', copperPriceCurrency: 'USD', copperPriceSource: 'INQUIRY_OVERRIDE', metalPriceDate: '2026-12-10' };
  const ALUMINIUM = { aluminiumPriceRate: 2600, aluminiumPriceUom: 'MT', aluminiumPriceCurrency: 'USD', aluminiumPriceSource: 'INQUIRY_OVERRIDE' };

  it('no cable can be costed: both metals, the rate and every BOM still show', async () => {
    const { inquiryId } = await quotationWithCosting(stamp, 'BLOCKED', [{ materialNumber: masters.copperMaterial, drums: null }, { materialNumber: masters.unpricedMaterial, drums: null }], people as never);
    await setHeader(inquiryId, { ...COPPER, ...ALUMINIUM });
    const preview = await getCostingPreview(inquiryId, people.costing);
    assert.ok(preview.lines.every((l) => l.blocker && l.lineTotal === null));
    assert.equal(preview.costingDoneWouldPass, false);
    assert.deepEqual(preview.metals, [], 'the engine did not run');
    assert.deepEqual(preview.rates!.metals, [
      { metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10', used: true, note: null },
      { metal: 'Aluminium', usdPerTonne: 2600, source: 'Set on the quotation', quoteDate: '2026-12-10', used: false, note: null },
    ]);
    const usd = preview.rates!.exchangeRates.find((r) => r.currency === 'USD')!;
    assert.ok(usd.rate! > 0 && usd.source && usd.date);
    const [copper, unpriced] = preview.lines;
    assert.equal(copper.bomCosted, false);
    assert.deepEqual(copper.bom!.map((b) => [b.materialCode, b.kgPerKm, b.price!.state, b.price!.price, b.price!.per]).sort(), [
      [`RM-CUM-${up}`, 2.69, 'LME', 9000, 'tonne'],
      [`RM-INS-${up}`, 0.42, 'APPROVED', 1.6, 'kg'],
    ]);
    assert.equal(unpriced.bom!.find((b) => b.materialCode === `RM-NOPRICE-${up}`)!.price!.state, 'MISSING');
  });

  it('the strip worked out from the quotation equals what the engine used', async () => {
    const { inquiryId } = await quotationWithCosting(stamp, 'EQUAL', [{ materialNumber: masters.copperMaterial, drums: drums() }], people as never);
    await setHeader(inquiryId, COPPER);
    const preview = await getCostingPreview(inquiryId, people.costing);
    assert.equal(preview.lines[0].blocker, null);
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    const own = await loadQuotationRates({
      metadata: row.commercialMetadata as Record<string, unknown>,
      currency: 'USD',
      costingDate: new Date((row.inquiryDate ?? new Date()).toISOString().slice(0, 10)),
      usedMetals: new Set(['CU']),
      priceCurrencies: [],
    });
    assert.deepEqual(preview.metals.map((m) => own.metals.find((o) => o.metal === m.metal)).map(({ used: _used, note: _note, ...m }: any) => m), preview.metals);
    assert.ok(preview.exchangeRates.length > 0);
    for (const rate of preview.exchangeRates) assert.deepEqual(own.exchangeRates.find((r) => r.currency === rate.currency), rate);
    assert.deepEqual(own.metals, preview.rates!.metals);
    const insulation = preview.lines[0].bom!.find((b) => b.materialCode === `RM-INS-${up}`)!;
    assert.equal(insulation.costPerKg, 1.6 * preview.exchangeRates.find((r) => r.currency === 'USD')!.rate, 'the cost used per kg, in LE');
  });

  it('a metal with no price is null, never 0; Costing done stays allowed', async () => {
    const prisma = getPrisma()!;
    const published = await prisma.marketMetalPrice.count({ where: { status: 'PUBLISHED', instrument: { costingUsage: 'CABLE_ALUMINIUM' } } });
    const { inquiryId } = await quotationWithCosting(stamp, 'NOAL', [{ materialNumber: masters.copperMaterial, drums: drums() }], people as never);
    await setHeader(inquiryId, COPPER);
    const preview = await getCostingPreview(inquiryId, people.costing);
    const aluminium = preview.rates!.metals[1];
    assert.equal(aluminium.used, false);
    if (published === 0) assert.equal(aluminium.usdPerTonne, null);
    assert.equal(preview.costingDoneWouldPass, true);
  });

  it('says why a price is not used: expired, two that overlap, a unit that cannot be used, one that starts later, one waiting', async () => {
    const prisma = getPrisma()!;
    const code = `RM-SH-${up}`;
    const { inquiryId } = await quotationWithCosting(stamp, 'STATES', [{ materialNumber: masters.material, drums: drums() }], people as never);
    const saved = await prisma.rawMaterialPrice.findFirstOrThrow({ where: { rawMaterialCode: code } });
    const state = async () => (await getCostingPreview(inquiryId, people.costing)).lines[0].bom!.find((b) => b.materialCode === code)!;
    const change = (data: object) => prisma.rawMaterialPrice.update({ where: { id: saved.id }, data });

    assert.equal((await state()).price!.state, 'APPROVED');
    await change({ effectiveTo: new Date('2026-02-01') });
    const expired = await state();
    assert.deepEqual([expired.price!.state, expired.price!.price, expired.price!.date, expired.costPerKg], ['EXPIRED', 1.4, '2026-02-01', 0]);
    await change({ effectiveTo: null, uom: 'm' });
    assert.equal((await state()).price!.state, 'UNIT_NOT_USABLE');
    await change({ uom: 'kg', effectiveFrom: new Date('2099-01-01') });
    const later = await state();
    assert.equal(later.price!.state, 'MISSING');
    assert.match(later.price!.note ?? '', /starts on 2099-01-01/);
    await change({ effectiveFrom: saved.effectiveFrom, workflowStatus: 'SUBMITTED' });
    const waiting = await state();
    assert.equal(waiting.price!.state, 'MISSING', 'a price waiting on the prices screen is not used');
    assert.match(waiting.price!.note ?? '', /waiting for approval/);
    await change({ workflowStatus: 'APPROVED' });
    const { id: _id, createdAt: _c, updatedAt: _u, price, ...rest } = saved;
    const second = await prisma.rawMaterialPrice.create({ data: { ...rest, price } });
    assert.deepEqual((await state()).price, { state: 'OVERLAP', price: null, currency: null, per: null, source: null, date: null, note: null });
    await prisma.rawMaterialPrice.delete({ where: { id: second.id } });
  });

  it('a line pinned to an older cable version shows that version\'s BOM, costed or not', async () => {
    const prisma = getPrisma()!;
    const m = masters.altMaterial;
    const first = [[`RM-CU-${up}`, 2.69], [`RM-INS-${up}`, 0.42], [`RM-SH-${up}`, 0.55]];
    // The lines are made with version 1; then the Technical Office loads another BOM for the cable, which opens version 2.
    const old = await quotationWithCosting(stamp, 'PINNED', [{ materialNumber: m, drums: null }, { materialNumber: m, drums: drums() }], people as never);
    await prisma.$transaction((tx) =>
      applyLegacyBomToExistingCable(tx, m, [{ rawMaterialCode: `RM-INS-${up}`, consumption: 9, uom: 'kg' }], { id: `batch-${stamp}`, fileName: 'bom.xlsx' }, { name: 'test', id: people.engineer.id ?? null })
    );
    const fresh = await quotationWithCosting(stamp, 'LATEST', [{ materialNumber: m, drums: null }], people as never);
    const bomOf = async (id: string) => (await getCostingPreview(id, people.costing)).lines.map((l) => ({ refused: Boolean(l.blocker), kg: l.bom!.map((b) => [b.materialCode, b.kgPerKm]).sort() }));
    assert.deepEqual(await bomOf(old.inquiryId), [
      { refused: true, kg: first },
      { refused: false, kg: first },
    ]);
    assert.deepEqual(await bomOf(fresh.inquiryId), [{ refused: true, kg: [[`RM-INS-${up}`, 9]] }]);
  });
});
