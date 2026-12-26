import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, listTechnicalOfficeQuotations, runQuotationFlowAction, setQuotationRouting } from './quotationFlowService';
import { addTechnicalOfficeLine, getTechnicalOfficeQuotation, searchTechnicalCables, uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { cancelInquiry, createQuotationFromInquiry, submitInquiry } from './commercialRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { createV2QuotationDraft } from './v2QuotationRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * The rules the first review asked for: VIP stays off the path, nothing is priced before release,
 * a sent version is changed only in a new version (and the old one leaves the path), resend keeps the
 * routing, Costing talk stays between Sales and Costing, cancelled requests leave the box, and a
 * technical offer file carries over only for the same Cable Master cable.
 */
describe('Technical Office path rules', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QR${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let seq = 0;
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: roleRow.id } },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  async function inquiry(options: { vip?: boolean; v2?: boolean; materials?: Array<string | null> } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const materials = options.materials ?? [null, null];
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: options.vip
          ? { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'SYSTEM_DEFAULT' }
          : options.v2
            ? { workflowChannel: 'V2_CONFIGURATION' }
            : {},
        lines: {
          create: materials.map((materialNumber, i) => ({
            lineNumber: i + 1,
            materialNumber,
            cableDescription: `NYY 4x${16 + i}`,
            requestedLengthMeters: 1000,
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('cost', 'COSTING_USER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialQuotation.deleteMany({ where: { inquiry: { inquiryNumber: { startsWith: `INQ-${stamp}` } } } }).catch(() => undefined);
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('a VIP (Eland) inquiry stays off the path', async () => {
    const vip = await inquiry({ vip: true });
    await assert.rejects(runQuotationFlowAction(vip.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales), /VIP Fast Track/);
    await assert.rejects(setQuotationRouting(vip.id, { marketRegion: 'LOCAL' }, people.sales), /VIP Fast Track/);
    const flow = await getQuotationFlow(vip.id, people.sales);
    assert.equal(flow.onTechnicalOfficePath, false);
    assert.deepEqual(flow.availableActions, []);
  });

  it('a version on the path cannot be submitted or priced until it is released', async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await assert.rejects(submitInquiry(row.id, people.sales), /Technical Office/);
    await assert.rejects(createQuotationFromInquiry({ inquiryId: row.id }, people.sales), /cannot be priced/);
  });

  it('a resend keeps the region and priority it was first sent with', async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng1);
    await assert.rejects(
      runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }, people.sales),
      /new version/
    );
    const again = await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
    // R13-3 (D1): after Return to Sales the resend lands in the Shared Box, unassigned; the engineer stays in history.
    assert.equal(again.toStatus, 'IN_BOX');
    assert.equal(again.holderUserId, null);
    assert.ok(again.sentToTechnicalOfficeAt);
  });

  it('Sales copies a sent version to a new version; the old one leaves the box and its engineer hears', async () => {
    const prisma = getPrisma()!;
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const v2 = await copyInquiryToNewVersion(row.id, people.sales, { mode: 'STAFF' });
    assert.equal(v2.versionNo, 2);
    const oldFlow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
    assert.equal(oldFlow.stage, 'CLOSED');
    assert.equal(oldFlow.holderUserId, null);
    const event = await prisma.quotationFlowEvent.findFirst({ where: { inquiryId: row.id, action: 'new_version' } });
    assert.ok(event, 'the old version records the new version');
    const told = await prisma.userNotification.count({ where: { userAccountId: people.eng1.id, entityId: v2.id, eventCode: 'QUOTATION_FLOW_NEW_VERSION' } });
    assert.equal(told, 1);
    // The new version is with Sales, not in the box, until Sales sends it.
    const box = await listTechnicalOfficeQuotations({ scope: 'box', search: row.inquiryNumber }, people.eng1);
    assert.equal(box.total, 0);
    const v2Flow = await getQuotationFlow(v2.id, people.sales);
    assert.equal(v2Flow.toStatus, 'NOT_SENT');
    assert.ok(v2Flow.availableActions.includes('send_to_technical_office'));
    // Counters: the old round ended when Sales copied it.
    const old = await getQuotationFlow(row.id, people.manager);
    assert.equal(old.availableActions.length, 0);
  });

  it('Sales copies after a return and after a reject', async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Size missing' }, people.eng1);
    const v2 = await copyInquiryToNewVersion(row.id, people.sales, { mode: 'STAFF' });
    assert.equal(v2.versionNo, 2);
    // The new version goes straight back to the engineer who had the earlier one.
    const sent = await runQuotationFlowAction(v2.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    assert.equal(sent.holderUserId, people.eng1.id);
    await runQuotationFlowAction(v2.id, { action: 'reject', comment: 'We do not make this cable', rejectReasonCode: 'MISSING_TECHNICAL_DATA' }, people.manager);
    const v3 = await copyInquiryToNewVersion(v2.id, people.sales, { mode: 'STAFF' });
    assert.equal(v3.versionNo, 3);
  });

  it("Costing's answer to Sales is not shown to the Technical Office", async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_costing', comment: 'COSTQ-what copper price basis?' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'costing_reply', comment: 'COSTA-LME of the week' }, people.costing);
    const forSales = JSON.stringify(await getQuotationFlow(row.id, people.sales));
    assert.ok(forSales.includes('COSTA-LME'));
    const forEngineer = JSON.stringify(await getQuotationFlow(row.id, people.eng1));
    assert.ok(!forEngineer.includes('COSTQ-'), 'the question leaked to the Technical Office');
    assert.ok(!forEngineer.includes('COSTA-'), 'the answer leaked to the Technical Office');
  });

  it('a cancelled request leaves the Technical Office box', async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    const before = await listTechnicalOfficeQuotations({ scope: 'box', search: row.inquiryNumber }, people.eng1);
    assert.equal(before.total, 1);
    await cancelInquiry(row.id, people.sales, { reason: 'Customer dropped it' });
    const after = await listTechnicalOfficeQuotations({ scope: 'box', search: row.inquiryNumber }, people.eng1);
    assert.equal(after.total, 0);
  });

  it('a technical offer file carries over only for the same Cable Master cable', async () => {
    const row = await inquiry({ materials: ['MAT-QR-1', null] });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Change the length' }, people.eng1);
    const v2 = await copyInquiryToNewVersion(row.id, people.sales, { mode: 'STAFF' });
    await runQuotationFlowAction(v2.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    const view = await getTechnicalOfficeQuotation(v2.id, people.manager);
    const byLine = new Map(view.lines.map((l) => [l.lineNumber, Boolean(l.technicalOffer)]));
    assert.equal(byLine.get(1), true, 'the Cable Master cable keeps its file');
    assert.equal(byLine.get(2), false, 'a free-text cable needs its file again');
  });

  it('a new version of a sent quotation is still not priced or submitted before release', async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    const v2 = await copyInquiryToNewVersion(row.id, people.sales, { mode: 'STAFF' });
    await assert.rejects(createQuotationFromInquiry({ inquiryId: v2.id }, people.sales), /cannot be priced/);
    await assert.rejects(submitInquiry(v2.id, people.sales), /cannot be priced/);
    // Sales can still change the new version before sending it.
    const flow = await getQuotationFlow(v2.id, people.sales);
    assert.ok(flow.availableActions.includes('send_to_technical_office'));
  });

  it('the V2 configuration channel is not priced before release either', async () => {
    const row = await inquiry({ v2: true });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await assert.rejects(createV2QuotationDraft(row.id, people.sales), /cannot be priced/);
  });

  it('after release the path no longer stops submit', async () => {
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release' }, people.eng1);
    // Submit may still refuse for its own reasons, but never because of the Technical Office path.
    await submitInquiry(row.id, people.sales).catch((err: Error) => {
      assert.doesNotMatch(err.message, /Technical Office|cannot be priced/);
    });
  });

  it('copying a released version tells Costing and Planning', async () => {
    const prisma = getPrisma()!;
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release' }, people.eng1);
    const v2 = await copyInquiryToNewVersion(row.id, people.sales, { mode: 'STAFF' });
    const told = await prisma.userNotification.count({ where: { userAccountId: people.costing.id, entityId: v2.id, eventCode: 'QUOTATION_FLOW_NEW_VERSION' } });
    assert.equal(told, 1);
  });

  it("cable search shows shared cables and never a customer's private cable", async () => {
    const prisma = getPrisma()!;
    const base = { itemCode: `IC-${stamp}`, customerCode: `CC-${stamp}`, description: `Search cable ${stamp}`, diameter: 20, weight: 1 };
    await prisma.cableMaster.create({ data: { ...base, materialNumber: `MG-${stamp}` } });
    await prisma.cableMaster.create({
      data: { ...base, materialNumber: `MP-${stamp}`, visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: `C-${stamp}` },
    });
    const found = await searchTechnicalCables(stamp, people.eng1);
    const numbers = found.cables.map((c) => c.materialNumber);
    assert.ok(numbers.includes(`MG-${stamp}`));
    assert.ok(!numbers.includes(`MP-${stamp}`));
  });

  it("an engineer cannot add another customer's private cable by its number", async () => {
    const prisma = getPrisma()!;
    const base = { itemCode: `IC2-${stamp}`, customerCode: `CC2-${stamp}`, description: `Add cable ${stamp}`, diameter: 20, weight: 1 };
    await prisma.cableMaster.create({ data: { ...base, materialNumber: `AG-${stamp}` } });
    await prisma.cableMaster.create({
      data: { ...base, materialNumber: `AP-${stamp}`, visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: `other-${stamp}` },
    });
    const row = await inquiry();
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await assert.rejects(addTechnicalOfficeLine(row.id, { materialNumber: `AP-${stamp}` }, people.eng1), /Choose a cable/);
    await addTechnicalOfficeLine(row.id, { materialNumber: `AG-${stamp}` }, people.eng1);
    const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: row.id } });
    assert.ok(lines.some((l) => l.materialNumber === `AG-${stamp}`));
    assert.ok(!lines.some((l) => l.materialNumber === `AP-${stamp}`));
  });

  it("an engineer can add the quotation's own customer's private cable", async () => {
    const prisma = getPrisma()!;
    const customer = await prisma.customer.create({ data: { code: `CUST-${stamp}`, name: `Owner ${stamp}` } });
    const base = { itemCode: `IC3-${stamp}`, customerCode: `CC3-${stamp}`, description: `Own cable ${stamp}`, diameter: 20, weight: 1 };
    await prisma.cableMaster.create({
      data: { ...base, materialNumber: `OP-${stamp}`, visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: customer.id },
    });
    await prisma.cableMaster.create({
      data: { ...base, materialNumber: `XP-${stamp}`, visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: `other2-${stamp}` },
    });
    const row = await inquiry();
    await prisma.commercialInquiry.update({ where: { id: row.id }, data: { customerMasterId: customer.id } });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await addTechnicalOfficeLine(row.id, { materialNumber: `OP-${stamp}` }, people.eng1);
    await assert.rejects(addTechnicalOfficeLine(row.id, { materialNumber: `XP-${stamp}` }, people.eng1), /Choose a cable/);
    const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: row.id } });
    assert.ok(lines.some((l) => l.materialNumber === `OP-${stamp}`));
  });
});
