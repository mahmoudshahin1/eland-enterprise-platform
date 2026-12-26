/** D7 on the database: Costing asks Procurement for a missing price, Procurement answers or says why not. */
import { listInquiryActivity } from '../commercialRepository';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { getCostingPreview } from '../costingPreviewService';
import { QuotationFlowError, runQuotationFlowAction } from '../quotationFlowService';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { PRICE_ANSWERED_EVENT, PRICE_ASKED_EVENT, answerPriceRequests, askForPrices, declinePriceRequest, listPriceRequests } from './materialPriceRequestService';
import { typeQuotationMaterialPrices } from './quotationMissingPriceService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('a price asked from Procurement', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PR${Date.now().toString(36)}`;
  const missing = `RM-NOPRICE-${stamp.toUpperCase()}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters;
  let n = 0;

  before(async () => {
    await ensureIdentitySeed();
    const roles = { sales: 'SALES_REPRESENTATIVE', engineer: 'TECHNICAL_OFFICE_ENGINEER', costing: 'COSTING_USER', manager: 'COSTING_MANAGER', buyer: 'PROCUREMENT_USER' };
    for (const [key, role] of Object.entries(roles)) {
      people[key] = await testPerson(stamp, key, role);
      const row = await getPrisma()!.role.findUniqueOrThrow({ where: { code: role }, include: { permissions: { include: { permission: true } } } });
      people[key].permissionCodes = row.permissions.map(({ permission: p }) => `${p.module}:${p.resource}:${p.action}`);
    }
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

  async function fresh() {
    await getPrisma()!.rawMaterialPrice.updateMany({ where: { rawMaterialCode: missing }, data: { status: 'INACTIVE', workflowStatus: 'CANCELLED' } });
    return (await quotationWithCosting(stamp, `Q${++n}`, [{ materialNumber: masters.unpricedMaterial, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], people as never)).inquiryId;
  }
  const mine = async (id: string) => {
    const open = await getPrisma()!.materialPriceRequest.findMany({ where: { inquiryId: id, status: 'OPEN' }, select: { id: true } });
    return (await listPriceRequests(people.buyer)).requests.filter((r) => open.some((o) => o.id === r.id));
  };
  const seen = async (id: string) => {
    const p = await getCostingPreview(id, people.costing);
    return { price: p.lines[0].bom!.find((b) => b.materialCode === missing)!.price!, request: p.priceEntry!.requests!.find((r) => r.materialCode === missing) };
  };
  const refused = async (work: Promise<unknown>, code: string, words: RegExp) => {
    const err = await work.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof QuotationFlowError, `refused with ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    assert.match(err.message, words);
  };
  const bells = (who: RequestActor, id: string, eventCode: string) => getPrisma()!.userNotification.count({ where: { userAccountId: who.id, eventCode, entityId: id } });
  const answer = (requestId: string, over = {}) => ({ requestId, price: '1800', currency: 'USD', per: 'tonne', supplier: 'Supplier Z', ...over });

  it('is asked once, seen by Procurement without any figure, and answered into this quotation only', async () => {
    const prisma = getPrisma()!;
    const id = await fresh();
    const other = await fresh();
    assert.deepEqual(await askForPrices(id, { materialCodes: [missing.toLowerCase(), missing], note: 'Needed today' }, people.costing), { asked: [missing], alreadyAsked: [] });
    assert.deepEqual(await askForPrices(id, { materialCodes: [missing] }, people.costing), { asked: [], alreadyAsked: [missing] });
    assert.equal(await bells(people.buyer, id, PRICE_ASKED_EVENT), 1);
    const [request] = await mine(id);
    assert.deepEqual(Object.keys(request).sort(), ['appliesFrom', 'askedAt', 'askedBy', 'description', 'id', 'materialCode', 'note', 'quotation']);
    assert.deepEqual([request.materialCode, request.note, request.askedBy], [missing, 'Needed today', people.costing.name]);
    assert.equal((await seen(id)).request!.status, 'OPEN');

    assert.deepEqual(await answerPriceRequests({ answers: [answer(request.id)] }, people.buyer), { answered: [missing], notNeeded: [] });
    const after1 = await seen(id);
    assert.deepEqual([after1.price.state, after1.price.price, after1.request!.status, after1.request!.answeredBy], ['NOT_APPROVED', 1800, 'ANSWERED', people.buyer.name]);
    assert.equal((await seen(other)).price.state, 'MISSING', 'no other quotation reads it before approval');
    const row = await prisma.rawMaterialPrice.findFirstOrThrow({ where: { rawMaterialCode: missing, workflowStatus: 'SUBMITTED' } });
    assert.deepEqual([row.supplier, row.createdBy], ['Supplier Z', people.buyer.name]);
    assert.match(row.source!, /^Given by Procurement for quotation/);
    assert.deepEqual([await bells(people.costing, id, PRICE_ANSWERED_EVENT), await bells(people.manager, id, 'RAW_MATERIAL_PRICE_PENDING')], [1, 1]);
    await refused(answerPriceRequests({ answers: [answer(request.id)] }, people.buyer), 'CONFLICT', /answered or cancelled/);
    await refused(askForPrices(id, { materialCodes: [missing] }, people.costing), 'INVALID_STATE', /already has a price/);
  });

  it('declined with a reason: Costing reads it and may ask again', async () => {
    const id = await fresh();
    await askForPrices(id, { materialCodes: [missing] }, people.costing);
    const [request] = await mine(id);
    await refused(declinePriceRequest(request.id, { reason: ' ' }, people.buyer), 'REASON_REQUIRED', /why/);
    await declinePriceRequest(request.id, { reason: 'No supplier this month' }, people.buyer);
    const now = await seen(id);
    assert.deepEqual([now.request!.status, now.request!.reason, now.price.state], ['DECLINED', 'No supplier this month', 'MISSING']);
    assert.equal(await bells(people.costing, id, PRICE_ANSWERED_EVENT), 1);
    assert.ok(!JSON.stringify(await listInquiryActivity(id, people.sales)).includes(missing), 'Sales reads no material in the activity');
    assert.deepEqual((await askForPrices(id, { materialCodes: [missing] }, people.costing)).asked, [missing]);
    assert.equal((await seen(id)).request!.status, 'OPEN');
  });

  it('Costing types the price itself: Procurement is no longer asked', async () => {
    const id = await fresh();
    await askForPrices(id, { materialCodes: [missing] }, people.costing);
    const [request] = await mine(id);
    await typeQuotationMaterialPrices(id, { prices: [{ materialCode: missing, price: '2000', currency: 'USD', per: 'tonne' }] }, people.costing);
    assert.deepEqual(await mine(id), []);
    assert.equal((await seen(id)).request, undefined);
    await refused(answerPriceRequests({ answers: [answer(request.id)] }, people.buyer), 'CONFLICT', /answered or cancelled/);
    assert.equal((await seen(id)).price.price, 2000);
  });

  it('who may, what is refused, and nothing half saved', async () => {
    const id = await fresh();
    for (const who of [people.sales, people.engineer, people.buyer]) await refused(askForPrices(id, { materialCodes: [missing] }, who), 'FORBIDDEN', /Costing/);
    await refused(askForPrices(id, { materialCodes: [] }, people.costing), 'VALIDATION_FAILED', /at least one/);
    await refused(askForPrices(id, { materialCodes: ['NOT-IN-BOM'] }, people.costing), 'VALIDATION_FAILED', /not in the BOM/);
    await refused(askForPrices(id, { materialCodes: [`RM-CU-${stamp.toUpperCase()}`] }, people.costing), 'INVALID_STATE', /already has a price/);
    await askForPrices(id, { materialCodes: [missing] }, people.costing);
    const [request] = await mine(id);
    for (const who of [people.sales, people.engineer, people.costing]) await refused(answerPriceRequests({ answers: [answer(request.id)] }, who), 'FORBIDDEN', /Procurement/);
    await refused(listPriceRequests(people.sales), 'FORBIDDEN', /Procurement/);
    await refused(answerPriceRequests({ answers: [answer(request.id, { price: '1,800' })] }, people.buyer), 'VALIDATION_FAILED', /above zero/);
    await refused(answerPriceRequests({ answers: [answer(request.id), answer('nope')] }, people.buyer), 'NOT_FOUND', /not found/);
    assert.equal((await mine(id)).length, 1, 'still open');
    // The quotation left Costing: the answer is still kept for it.
    await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    await refused(askForPrices(id, { materialCodes: [missing] }, people.costing), 'INVALID_STATE', /./);
    assert.deepEqual((await answerPriceRequests({ answers: [answer(request.id)] }, people.buyer)).answered, [missing]);
  });

  it('priced in Raw Material Prices meanwhile: the request is closed and does not hold back the other answers', async () => {
    const id = await fresh();
    await askForPrices(id, { materialCodes: [missing] }, people.costing);
    const [request] = await mine(id);
    await getPrisma()!.rawMaterialPrice.create({ data: { rawMaterialCode: missing, price: 3, currency: 'USD', uom: 'kg', priceBasis: 'PER_KG', workflowStatus: 'APPROVED', isCurrent: true, temporalStatus: 'EFFECTIVE', effectiveFrom: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date(), sourceBatch: stamp } });
    assert.deepEqual(await answerPriceRequests({ answers: [answer(request.id)] }, people.buyer), { answered: [], notNeeded: [missing] });
    assert.deepEqual([await mine(id), (await seen(id)).price.state], [[], 'APPROVED']);
  });

  it('two people answer at the same moment: one price', async () => {
    const id = await fresh();
    await askForPrices(id, { materialCodes: [missing] }, people.costing);
    const [request] = await mine(id);
    const results = await Promise.allSettled([answerPriceRequests({ answers: [answer(request.id)] }, people.buyer), answerPriceRequests({ answers: [answer(request.id, { price: '1900' })] }, people.buyer)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(await getPrisma()!.rawMaterialPrice.count({ where: { rawMaterialCode: missing, workflowStatus: 'SUBMITTED' } }), 1);
  });
});
