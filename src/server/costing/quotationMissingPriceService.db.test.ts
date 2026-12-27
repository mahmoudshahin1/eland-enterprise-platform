/**
 * R13-14.5 on the database: Costing types a missing raw material or drum price inside the quotation and a Costing
 * manager approves or rejects it. Who may, what is refused, one waiting price per material, the days it applies, the
 * audit and the notice. (That a typed price counts in the total is in quotationTypedPriceCounts.db.test.ts.)
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { processPriceWorkflowAction } from '../governanceRepository';
import { getCostingPreview } from '../costingPreviewService';
import { QuotationFlowError } from '../quotationFlowService';
import { TYPED_PRICE_EVENT, decideQuotationMaterialPrice, typeQuotationDrumPrice, typeQuotationMaterialPrices } from './quotationMissingPriceService';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('R13-14.5: a missing price typed inside the quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `MP${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const missing = `RM-NOPRICE-${up}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.toManager = await testPerson(stamp, 'tom', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.second = await testPerson(stamp, 'cost2', 'COSTING_USER');
    people.manager = await testPerson(stamp, 'mona', 'COSTING_MANAGER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    // What a signed-in request carries: the permissions of the person's role (hydrateActorFromDatabase).
    for (const who of Object.values(people)) {
      const role = await getPrisma()!.role.findUniqueOrThrow({ where: { code: who.roles![0] }, include: { permissions: { include: { permission: true } } } });
      who.permissionCodes = role.permissions.map(({ permission: p }) => `${p.module}:${p.resource}:${p.action}`);
    }
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const prices = await prisma.rawMaterialPrice.findMany({ where: { rawMaterialCode: { in: masters.rawMaterials } }, select: { id: true } });
    const drums = await prisma.drumMaster.findMany({ where: { drumCode: { in: Object.values(masters.drums) } }, select: { id: true } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...prices, ...drums].map((r) => r.id) } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: users.map((u) => u.id) } }, { eventCode: TYPED_PRICE_EVENT, message: { contains: up } }] } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  let n = 0;
  /** A quotation with the cable whose sheath has no price, with Costing; no other test's price is left waiting or approved. */
  async function fresh(over: { drum?: string; material?: string; date?: string } = {}) {
    const prisma = getPrisma()!;
    await prisma.rawMaterialPrice.updateMany({ where: { rawMaterialCode: missing }, data: { status: 'INACTIVE', workflowStatus: 'CANCELLED' } });
    const { inquiryId } = await quotationWithCosting(
      stamp,
      `Q${++n}`,
      [{ materialNumber: over.material ?? masters.unpricedMaterial, drums: [{ drumCode: over.drum ?? masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      people as never
    );
    if (over.date) await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { inquiryDate: new Date(over.date) } });
    return inquiryId;
  }
  const typed = (over: Record<string, unknown> = {}) => ({ materialCode: missing, price: '2150', currency: 'USD', per: 'tonne', ...over });
  const type = (id: string, actor = people.costing, over: Record<string, unknown> = {}, approve = false) => typeQuotationMaterialPrices(id, { prices: [typed(over)], approve }, actor);
  const priceOf = async (id: string, actor = people.costing) => (await getCostingPreview(id, actor)).lines[0].bom!.find((b) => b.materialCode === missing)!.price!;
  const waitingRows = () => getPrisma()!.rawMaterialPrice.findMany({ where: { rawMaterialCode: missing, workflowStatus: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } });
  const refused = async (work: Promise<unknown>, code: string, words: RegExp) => {
    const err = await work.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof QuotationFlowError, `refused with ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    assert.match(err.message, words);
  };

  it('a Costing user saves it: waiting, from the costing date, with the audit naming the quotation and the manager told', async () => {
    const prisma = getPrisma()!;
    const id = await fresh({ date: '2026-12-01' });
    assert.equal((await priceOf(id)).state, 'MISSING');
    const { saved, notApproved } = await type(id);
    assert.deepEqual([saved[0].materialCode, saved[0].approved, notApproved], [missing, false, []]);
    const row = await prisma.rawMaterialPrice.findUniqueOrThrow({ where: { id: saved[0].priceId } });
    assert.deepEqual([row.workflowStatus, Number(row.price), row.currency, row.uom, row.effectiveFrom?.toISOString().slice(0, 10), row.effectiveTo], ['SUBMITTED', 2150, 'USD', 'MT', '2026-12-01', null]);
    assert.match(row.source!, new RegExp(`^Typed in quotation .*Q${n}`));
    const shown = await priceOf(id);
    assert.deepEqual([shown.state, shown.price, shown.per, shown.date, shown.waiting?.priceId, shown.waiting?.typedBy], ['NOT_APPROVED', 2150, 'tonne', '2026-12-01', row.id, people.costing.name]);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entity: 'RawMaterialPrice', entityId: row.id } });
    assert.equal(audit.actorId, people.costing.id);
    assert.match(audit.message!, new RegExp(`${missing}: 2,150 USD per tonne typed in quotation .*Q${n}`));
    const notice = await prisma.userNotification.findFirstOrThrow({ where: { userAccountId: people.manager.id, eventCode: TYPED_PRICE_EVENT, entityId: id } });
    assert.match(notice.message, /2,150 USD per tonne in quotation/);
    // The prices page: it still lists the waiting price after the quotation has left Costing.
    assert.match(notice.link!, /tab=raw_material_prices/);
    const mail = await prisma.emailOutbox.findFirstOrThrow({ where: { eventCode: TYPED_PRICE_EVENT, entityId: id, toAddress: people.manager.email! } });
    assert.match(mail.bodyText, /tab=raw_material_prices/);
    assert.doesNotMatch(`${mail.subject} ${mail.bodyText}`, /2,150|USD/, 'no amount in a mail');
    assert.equal(await prisma.userNotification.count({ where: { userAccountId: people.costing.id!, eventCode: TYPED_PRICE_EVENT } }), 0);
  });

  it('another quotation does not see it before it is approved, and uses it after', async () => {
    const id = await fresh();
    const other = (await quotationWithCosting(stamp, `OTHER${n}`, [{ materialNumber: masters.unpricedMaterial, drums: null }], people as never)).inquiryId;
    const { saved } = await type(id);
    assert.equal((await priceOf(other)).state, 'MISSING');
    await decideQuotationMaterialPrice(id, saved[0].priceId, { decision: 'approve' }, people.manager);
    assert.deepEqual([(await priceOf(id)).state, (await priceOf(other)).state, (await priceOf(other)).price], ['APPROVED', 'APPROVED', 2150]);
    const row = await getPrisma()!.rawMaterialPrice.findUniqueOrThrow({ where: { id: saved[0].priceId } });
    assert.deepEqual([row.approvedBy, Boolean(row.approvedAt)], [people.manager.name, true]);
    await refused(type(id), 'INVALID_STATE', /has an approved price\. Change it in Raw Material Prices/);
  });

  it('the next version of the same quotation keeps it; another customer with the same group key does not', async () => {
    const prisma = getPrisma()!;
    const id = await fresh();
    await type(id);
    const group = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id } })).inquiryGroupKey;
    const next = (await quotationWithCosting(stamp, `NEXT${n}`, [{ materialNumber: masters.unpricedMaterial, drums: null }], people as never)).inquiryId;
    await prisma.commercialInquiry.update({ where: { id }, data: { isCurrent: false } });
    await prisma.commercialInquiry.update({ where: { id: next }, data: { inquiryGroupKey: group, versionNo: 2 } });
    assert.equal((await priceOf(next)).state, 'NOT_APPROVED');
    await prisma.commercialInquiry.update({ where: { id: next }, data: { customerId: `C2-${stamp}` } });
    assert.equal((await priceOf(next)).state, 'MISSING');
  });

  it('rejected: missing again, with who and why; a reason is needed; it cannot be decided twice', async () => {
    const id = await fresh();
    const { saved } = await type(id);
    const { priceId } = saved[0];
    await refused(decideQuotationMaterialPrice(id, priceId, { decision: 'reject', reason: '  ' }, people.manager), 'REASON_REQUIRED', /Say why/);
    await refused(decideQuotationMaterialPrice(id, priceId, { decision: 'maybe' }, people.manager), 'VALIDATION_FAILED', /Approve or Reject/);
    await decideQuotationMaterialPrice(id, priceId, { decision: 'reject', reason: 'Old supplier offer' }, people.manager);
    const shown = await priceOf(id);
    assert.deepEqual([shown.state, shown.price], ['MISSING', null]);
    assert.equal(shown.note, `2,150 USD per tonne was rejected by ${people.manager.name}: Old supplier offer`);
    await refused(decideQuotationMaterialPrice(id, priceId, { decision: 'approve' }, people.manager), 'CONFLICT', /already decided or replaced/);
    await type(id, people.costing, { price: '2000' });
    assert.deepEqual([(await priceOf(id)).state, (await priceOf(id)).price, (await priceOf(id)).note], ['NOT_APPROVED', 2000, null]);
  });

  it('decided on the Raw Material Prices screen, it is the same here', async () => {
    const id = await fresh();
    const { saved } = await type(id);
    await processPriceWorkflowAction(saved[0].priceId, 'REVIEW', {}, people.manager);
    assert.equal((await priceOf(id)).state, 'NOT_APPROVED', 'under review still counts here');
    await processPriceWorkflowAction(saved[0].priceId, 'REJECT', { comment: 'Wrong unit' }, people.manager);
    assert.match((await priceOf(id)).note!, /was rejected by .*: Wrong unit$/);
  });

  it('a price waiting from the Raw Material Prices screen counts nowhere', async () => {
    const id = await fresh();
    await getPrisma()!.rawMaterialPrice.create({ data: { rawMaterialCode: missing, price: 5, currency: 'USD', uom: 'kg', workflowStatus: 'SUBMITTED', effectiveFrom: new Date('2026-01-01'), sourceBatch: stamp } });
    const shown = await priceOf(id);
    assert.equal(shown.state, 'MISSING');
    assert.match(shown.note!, /waiting for approval in Raw Material Prices/);
  });

  it('a manager saves and approves in one press; a user cannot', async () => {
    const id = await fresh();
    await refused(type(id, people.costing, {}, true), 'FORBIDDEN', /not authorized to approve/);
    assert.equal((await waitingRows()).length, 0, 'nothing saved by the refused press');
    const { saved } = await type(id, people.manager, { price: '1.8', per: 'kg' }, true);
    assert.equal(saved[0].approved, true);
    const shown = await priceOf(id);
    assert.deepEqual([shown.state, shown.price, shown.per], ['APPROVED', 1.8, 'kg']);
    const entry = async (who: RequestActor) => (await getCostingPreview(id, who)).priceEntry!;
    assert.deepEqual([(await entry(people.costing)).canType, (await entry(people.costing)).canApprove, (await entry(people.manager)).canApprove], [true, false, true]);
  });

  it('an approval that would overlap is refused in words, and the price stays waiting and counting', async () => {
    const prisma = getPrisma()!;
    const id = await fresh();
    const { saved } = await type(id);
    // Approved elsewhere since, for days after this costing date: they overlap once the typed price has no end.
    await prisma.rawMaterialPrice.create({ data: { rawMaterialCode: missing, price: 2400, currency: 'EUR', uom: 'MT', workflowStatus: 'APPROVED', effectiveFrom: new Date('2099-01-01'), revision: 50, sourceBatch: stamp } });
    const err = await decideQuotationMaterialPrice(id, saved[0].priceId, { decision: 'approve' }, people.manager).then(() => null, (e: Error) => e);
    assert.match(err!.message, /already has an approved price for these days \(2,400 EUR per tonne, from 2099-01-01 to no end\)/);
    assert.doesNotMatch(err!.message, /[a-z0-9]{25}/, 'no record id');
    assert.equal((await priceOf(id)).state, 'NOT_APPROVED');
    // Typed again, it ends the day before the later price, so it can be approved.
    const again = await type(id, people.manager, { replaces: saved[0].priceId }, true);
    assert.deepEqual([again.notApproved, again.saved[0].approved], [[], true]);
    assert.equal((await prisma.rawMaterialPrice.findUniqueOrThrow({ where: { id: again.saved[0].priceId } })).effectiveTo?.toISOString().slice(0, 10), '2098-12-31');
  });

  it('an expired price can be entered again', async () => {
    const prisma = getPrisma()!;
    const id = await fresh({ date: '2026-12-10' });
    await prisma.rawMaterialPrice.create({ data: { rawMaterialCode: missing, price: 3, currency: 'USD', uom: 'kg', workflowStatus: 'APPROVED', effectiveFrom: new Date('2026-01-01'), effectiveTo: new Date('2026-06-30'), sourceBatch: stamp } });
    assert.equal((await priceOf(id)).state, 'EXPIRED');
    const { saved } = await type(id, people.manager, {}, true);
    assert.equal(saved[0].approved, true);
    assert.deepEqual([(await priceOf(id)).state, (await priceOf(id)).price], ['APPROVED', 2.15], 'kept per kg, as the price it follows');
  });

  it('two people typing the same material leave one waiting price; Change replaces the one that was seen', async () => {
    const id = await fresh();
    const both = await Promise.allSettled([type(id, people.costing), type(id, people.second, { price: '1900' })]);
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const lost = both.find((r): r is PromiseRejectedResult => r.status === 'rejected')!.reason as QuotationFlowError;
    assert.equal(lost.code, 'CONFLICT');
    const [only, ...more] = await waitingRows();
    assert.equal(more.length, 0);
    await refused(type(id, people.second, { price: '1' }), 'CONFLICT', /changed by someone else/);
    await type(id, people.second, { price: '2222', replaces: only.id });
    await refused(type(id, people.costing, { price: '3', replaces: only.id }), 'CONFLICT', /changed by someone else/);
    const left = await waitingRows();
    assert.deepEqual(left.map((r) => Number(r.price)), [2222]);
    assert.equal((await getPrisma()!.rawMaterialPrice.findUniqueOrThrow({ where: { id: only.id } })).workflowStatus, 'CANCELLED', 'kept, not deleted');
  });

  it('refused: nothing typed, zero, negative, text, a material of no cable here, a metal; one bad price saves none', async () => {
    const id = await fresh({ material: masters.unpricedMaterial });
    for (const price of ['0', '-5', 'abc', '', '2,150']) await refused(type(id, people.costing, { price }), 'VALIDATION_FAILED', /above zero/);
    await refused(typeQuotationMaterialPrices(id, {}, people.costing), 'VALIDATION_FAILED', /at least one price/);
    await refused(type(id, people.costing, { materialCode: `RM-CUM-${up}` }), 'VALIDATION_FAILED', /not in the BOM of a cable of this quotation/);
    await refused(typeQuotationMaterialPrices(id, { prices: [typed(), typed({ materialCode: `RM-INS-${up}` })] }, people.costing), 'INVALID_STATE', /RM-INS.* has an approved price/);
    assert.equal((await waitingRows()).length, 0);
    const copper = await fresh({ material: masters.copperMaterial });
    await refused(type(copper, people.costing, { materialCode: `RM-CUM-${up}` }), 'INVALID_STATE', /priced from the LME/);
    // The code is found whatever its case.
    await type(id, people.costing, { materialCode: missing.toLowerCase() });
    assert.equal((await waitingRows())[0].rawMaterialCode, missing);
  });

  it('Sales and the Technical Office cannot type or decide, and a price of another quotation is not found', async () => {
    const id = await fresh();
    const { saved } = await type(id);
    for (const who of [people.sales, people.engineer, people.toManager]) {
      await refused(type(id, who, { replaces: saved[0].priceId }), 'FORBIDDEN', /./);
      await refused(decideQuotationMaterialPrice(id, saved[0].priceId, { decision: 'approve' }, who), 'FORBIDDEN', /./);
      await refused(typeQuotationDrumPrice(id, { drumCode: masters.drums.unpriced, price: '5', currency: 'USD' }, who), 'FORBIDDEN', /./);
    }
    await refused(decideQuotationMaterialPrice(id, saved[0].priceId, { decision: 'approve' }, people.costing), 'FORBIDDEN', /not authorized to approve/);
    const other = (await quotationWithCosting(stamp, `ELSE${n}`, [{ materialNumber: masters.unpricedMaterial, drums: null }], people as never)).inquiryId;
    await refused(decideQuotationMaterialPrice(other, saved[0].priceId, { decision: 'approve' }, people.manager), 'NOT_FOUND', /not typed in this quotation/);
    // Admin keeps the rights the prices screen gives today.
    await decideQuotationMaterialPrice(id, saved[0].priceId, { decision: 'approve' }, people.admin);
  });

  it('a drum with no price: entered here, works at once, only once, with its audit entry', async () => {
    const prisma = getPrisma()!;
    const id = await fresh({ drum: masters.drums.unpriced });
    const code = masters.drums.unpriced;
    const drums = async () => (await getCostingPreview(id, people.manager)).priceEntry!.drums;
    assert.deepEqual(await drums(), [{ drumCode: code, lineNumbers: [1] }]);
    const canPrice = (await getCostingPreview(id, people.costing)).priceEntry!.canPriceDrums;
    await refused(typeQuotationDrumPrice(id, { drumCode: code, price: '0', currency: 'USD' }, people.manager), 'VALIDATION_FAILED', /above zero/);
    await refused(typeQuotationDrumPrice(id, { drumCode: masters.drums.small, price: '5', currency: 'USD' }, people.manager), 'VALIDATION_FAILED', /not on a cable of this quotation/);
    if (!canPrice) await refused(typeQuotationDrumPrice(id, { drumCode: code, price: '275', currency: 'USD' }, people.costing), 'FORBIDDEN', /not authorized/);
    const before = (await getCostingPreview(id, people.manager)).lines[0].parts!.drums;
    await typeQuotationDrumPrice(id, { drumCode: code, price: '275', currency: 'USD' }, people.manager);
    const after = await getCostingPreview(id, people.manager);
    assert.equal(before, 0);
    assert.ok(after.lines[0].parts!.drums > 0);
    assert.deepEqual(after.priceEntry!.drums, []);
    const drum = await prisma.drumMaster.findUniqueOrThrow({ where: { drumCode: code } });
    assert.deepEqual([Number(drum.unitPrice), drum.priceCurrency], [275, 'USD']);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entity: 'DrumMaster', entityId: drum.id } });
    assert.match(audit.message!, new RegExp(`price 275 USD typed in quotation .*Q${n}`));
    await refused(typeQuotationDrumPrice(id, { drumCode: code, price: '9', currency: 'USD' }, people.manager), 'CONFLICT', /already has a price/);
  });
});
