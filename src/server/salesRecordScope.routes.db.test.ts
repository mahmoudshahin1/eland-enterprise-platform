import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { createCostFixture, type CostFixture } from '../testSupport/customerCostFixture';
import { signTestToken, type RequestActor } from './auth';
import { recordsNamedBy } from './accessGate';
import { deleteSalesTeams, joinSalesTeam, testPerson } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

/**
 * Every record made from a quotation, asked for by its own id, on the running application: Sales of another region gets none of it, by any name
 * or spelling, and changes nothing; the region reads it; the owner and the other departments keep what they had. A new kind of record that the
 * gate does not know has to be added to RECORDS here.
 */
describe('A quotation\'s records are closed to Sales of another region', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `RS${Date.now().toString(36)}`;
  const tokens: Record<string, string> = {};
  const people: Record<string, RequestActor> = {};
  const id: Record<string, string> = {};
  let fixture: CostFixture;
  let server: Server;
  let base = '';
  const previousVercel = process.env.VERCEL;

  async function signedIn(key: string, role: string) {
    const person = await testPerson(stamp, key, role);
    const session = await getPrisma()!.userSession.create({ data: { userId: person.id!, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[key] = signTestToken({ ...person, sessionId: session.id });
    people[key] = person;
  }
  const ask = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };

  before(async () => {
    process.env.VERCEL = '1';
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    fixture = await createCostFixture(prisma);
    for (const [key, role] of [['rep', 'SALES_REPRESENTATIVE'], ['mate', 'SALES_REPRESENTATIVE'], ['euroRep', 'SALES_REPRESENTATIVE'], ['euroManager', 'SALES_MANAGER'], ['manager', 'SALES_MANAGER'], ['finance', 'FINANCE_MANAGER'], ['engineer', 'TECHNICAL_OFFICE_ENGINEER'], ['costing', 'COSTING_USER'], ['admin', 'SYSTEM_ADMINISTRATOR']] as const) await signedIn(key, role);
    const local = await joinSalesTeam(stamp, people.manager, 'LOCAL');
    for (const key of ['rep', 'mate']) await prisma.orgTeamMember.create({ data: { teamId: local, userId: people[key].id!, position: 'MEMBER' } });
    const europe = await joinSalesTeam(stamp, people.euroManager, 'EXPORT_EUROPE');
    await prisma.orgTeamMember.create({ data: { teamId: europe, userId: people.euroRep.id!, position: 'MEMBER' } });

    const { ids } = fixture.a;
    const v2 = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.v2Inquiry } });
    await prisma.commercialInquiry.updateMany({ where: { id: { in: [ids.v2Inquiry, ids.legacyInquiry] } }, data: { marketRegion: 'LOCAL', createdBy: people.rep.name, salesAssigneeUserId: people.rep.id } });
    const group = await prisma.containerShipmentGroup.create({ data: { inquiryId: v2.id, groupCode: stamp } });
    const study = await prisma.containerStudy.create({ data: { studyNumber: stamp, inquiryId: v2.id, shipmentGroupId: group.id, customerId: v2.customerId, customerMasterId: v2.customerMasterId, stuffingMethod: 'Rolling', region: 'Africa', deliveryAllocationMode: 'ENTIRE_INQUIRY' } });
    const cableRequest = await prisma.technicalOfficeRequest.create({ data: { requestNumber: `TOR-${stamp}`, canonicalStatus: 'SUBMITTED', displayStatus: 'Submitted', configuration: {}, reason: stamp, inquiryId: v2.id, customCableState: 'SUBMITTED_TO_TO', customerId: v2.customerMasterId } });
    const category = await prisma.complaintCategory.upsert({ where: { code: stamp }, create: { code: stamp, name: stamp }, update: {} });
    const serviceCase = await prisma.customerServiceCase.create({ data: { caseNumber: `CS-${stamp}`, customerId: v2.customerMasterId!, subject: stamp, description: 'd', categoryId: category.id, inquiryId: v2.id } });
    await prisma.customerServiceCase.create({ data: { caseNumber: `CS2-${stamp}`, customerId: v2.customerMasterId!, subject: `${stamp} by quotation`, description: 'd', categoryId: category.id, quotationId: ids.v2Quotation } });
    const template = (await prisma.workflowTemplate.findFirst()) ?? (await prisma.workflowTemplate.create({ data: { code: stamp, name: stamp, version: 1 } as never }));
    const instance = await prisma.workflowInstance.create({ data: { templateId: template.id, templateCode: template.code, templateVersion: template.version, entityType: 'CommercialInquiry', entityId: v2.id, currentStepCode: 'SALES_REVIEW' } });
    const task = await prisma.workflowTask.create({ data: { instanceId: instance.id, stepCode: 'SALES_REVIEW', title: stamp } as never });
    const opportunity = await prisma.crmOpportunity.create({ data: { number: `OPP-${stamp}`, name: stamp, customerId: v2.customerMasterId!, inquiryId: v2.id } as never });
    Object.assign(id, ids, { opportunity: opportunity.id, group: group.id, study: study.id, cableRequest: cableRequest.id, case: serviceCase.id, instance: instance.id, task: task.id, number: v2.inquiryNumber });

    const { app } = await import('../../server');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await deleteSalesTeams(stamp).catch(() => undefined);
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    await disconnectPrisma();
  });

  /** One page per kind of record. */
  const RECORDS = (): Array<[string, string]> => [
    ['/inquiries', id.v2Inquiry], ['/inquiries', id.number], ['/v2/inquiries', id.v2Inquiry], ['/quotation-flow/quotations', id.v2Inquiry],
    ['/quotations', id.v2Quotation], ['/commercial-commitments', id.commitment], ['/sales-orders', id.salesOrder], ['/order-release', id.salesOrder],
    ['/sales-agreements', id.agreement], ['/agreement-releases', id.release], ['/v2/customer-financial-offers', id.offer], ['/v2/financial-offer-snapshots', id.offer],
    ['/v2/shipment-groups', id.group], ['/v2/container-studies', id.study], ['/custom-cable-requests', id.cableRequest], ['/customer-service/cases', id.case], ['/crm/opportunities', id.opportunity], ['/crm/opportunities', `OPP-${stamp}`],
    ['/v2/workflows/instances', id.instance], ['/v2/workflows/by-entity/CommercialInquiry', id.v2Inquiry], ['/inquiry-lifecycle', id.v2Inquiry], ['/customer-service/references/inquiries', `${id.v2Inquiry}/lines`],
  ];

  it('reading: refused to another region under every spelling of the path, open to the region', async () => {
    const wrong: string[] = [];
    for (const [page, record] of RECORDS()) {
      for (const path of [`${page}/${record}`, `${page}//${record}`, `${page.replace('/', '//')}///${record}`, `${page.toUpperCase()}/${record}/`, `${page}/${encodeURIComponent(record[0]).replace(/^(.)$/, (c) => `%${c.charCodeAt(0).toString(16)}`)}${record.slice(1)}`]) {
        for (const who of ['euroRep', 'euroManager']) {
          const { status } = await ask(who, 'GET', path);
          // The kind of record in capital letters names nothing: not found.
          if (status !== 403 && !(status === 404 && path.includes('COMMERCIALINQUIRY'))) wrong.push(`${who} GET ${path}: ${status}`);
        }
      }
      for (const who of ['rep', 'mate', 'admin']) {
        const { status } = await ask(who, 'GET', `${page}/${record}`);
        if (status === 403 || status >= 500) wrong.push(`${who} GET ${page}/${record}: ${status}`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  it('changing: another region changes nothing, whatever name the quotation is given in the body', async () => {
    const before = JSON.stringify(await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: id.v2Inquiry } }));
    const commitments = await getPrisma()!.commercialCommitment.count();
    const tries: Array<[string, string, unknown]> = [
      ['POST', `/inquiries/${id.v2Inquiry}/cancel`, { reason: 'x' }], ['POST', `/inquiries//${id.v2Inquiry}/cancel`, { reason: 'x' }],
      ['POST', '/commercial-commitments', { quotationId: id.v2Quotation }], ['POST', '/commercial-commitments', { quotationRevisionId: id.v2Quotation }],
      ['POST', '/v2/container-studies', { inquiryId: id.v2Inquiry }], ['POST', '/v2/shipment-cost-snapshots', { shipmentGroupId: id.group }],
      ['POST', '/v2/financial-offer-snapshots', { inquiryId: [id.v2Inquiry] }], ['POST', '/customer-service/cases', { inquiryLineId: id.v2Line }],
      ['POST', `/customer-service/cases/${id.case}/comments`, { body: 'x' }], ['PATCH', `/crm/opportunities/${id.opportunity}`, { stage: 'LOST' }], ['POST', `/crm/opportunities/${id.opportunity}/create-inquiry`, {}],
      ['POST', `/custom-cable-requests/${id.cableRequest}/comments`, { body: 'x' }],
      ['POST', `/commercial/clarifications/threads/${id.thread}/messages`, { body: 'x' }],
      ['POST', `/v2/workflows/tasks/${id.task}/complete`, {}], ['POST', `/v2/workflows/instances/${id.instance}/cancel`, {}],
      ['POST', '/v2/workflows/start', { templateCode: 'STANDARD', entityType: 'CommercialInquiry', entityId: id.v2Inquiry }],
    ];
    const wrong: string[] = [];
    for (const [method, path, body] of tries) for (const who of ['euroRep', 'euroManager']) {
      const { status, text } = await ask(who, method, path, body);
      if (status !== 403) wrong.push(`${who} ${path} ${JSON.stringify(body)}: ${status} ${text.slice(0, 80)}`);
    }
    assert.deepEqual(wrong, []);
    assert.equal(JSON.stringify(await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: id.v2Inquiry } })), before);
    assert.equal(await getPrisma()!.commercialCommitment.count(), commitments);
    assert.equal((await getPrisma()!.workflowInstance.findUniqueOrThrow({ where: { id: id.instance } })).status, 'ACTIVE');
    // A colleague of the region answers the customer's case; the quotation itself stays with its owner.
    assert.notEqual((await ask('mate', 'POST', `/customer-service/cases/${id.case}/comments`, { body: 'x' })).status, 403);
    assert.equal((await ask('mate', 'POST', `/inquiries/${id.v2Inquiry}/cancel`, { reason: 'x' })).status, 403);
  });

  it('the lists show another region nothing of it', async () => {
    const lists: Array<[string, () => string]> = [
      ['/quotations', () => id.v2Quotation], ['/commercial-commitments', () => id.commitment], ['/sales-orders', () => id.salesOrder], ['/sales-agreements', () => id.agreement],
      ['/order-release', () => id.salesOrder], ['/customer-service/cases?pageSize=50', () => id.case], ['/customer-service/cases?pageSize=50', () => `CS2-${stamp}`],
      [`/customer-service/references/inquiries?q=${encodeURIComponent(id.number)}`, () => id.v2Inquiry], [`/crm/accounts/${fixture.a.customerId}`, () => id.number], ['/v2/workflows/my-tasks', () => id.task], ['/crm/opportunities', () => id.opportunity], [`/crm/accounts/${fixture.a.customerId}`, () => id.opportunity],
      [`/customer-service/cases?pageSize=50&q=${stamp}`, () => id.case],
    ];
    const wrong: string[] = [];
    for (const [path, mark] of lists) {
      const other = await ask('euroRep', 'GET', path);
      if (other.status !== 200 || other.text.includes(mark())) wrong.push(`euroRep ${path}: ${other.status}, shows it: ${other.text.includes(mark())}`);
      const region = await ask('mate', 'GET', path);
      if (!region.text.includes(mark())) wrong.push(`mate ${path}: ${region.status}, does not show it`);
    }
    assert.deepEqual(wrong, []);
  });

  it('Finance reads offers and orders without costs and margins; Sales and Costing keep them', async () => {
    await getPrisma()!.commercialInquiryLine.updateMany({ where: { inquiryId: { in: [id.v2Inquiry, id.legacyInquiry] } }, data: { materialCost: 98765.43 } });
    const pages = [`/inquiries/${id.v2Inquiry}`, `/quotations/${id.v2Quotation}`, `/v2/inquiries/${id.v2Inquiry}/quotation`, `/sales-orders/${id.salesOrder}`, `/sales-agreements/${id.agreement}`, `/commercial-commitments/${id.commitment}`, `/agreement-releases/${id.release}`, '/quotations', '/sales-orders'];
    const costsIn = async (who: string, path: string) => {
      const { status, text } = await ask(who, 'GET', path);
      assert.ok(status < 500, `${path}: ${status}`);
      return [...new Set(text.match(/"\w*(cost|margin|markup)\w*":\s*"?-?\d[^,}]*/gi) ?? [])].filter((m) => !/freight|shipping|shipment|delivery|date/i.test(m));
    };
    const wrong: string[] = [];
    for (const path of pages) {
      const found = await costsIn('finance', path);
      if (found.length > 0) wrong.push(`${path}: ${found.slice(0, 5).join(' ')}`);
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(await costsIn('engineer', pages[0]), []);
    // The margin under its other names: a percentage, the price before it, the reasons written beside it.
    for (const path of pages) assert.doesNotMatch((await ask('finance', 'GET', path)).text, /"(percentageValue|baseSellingPrice|resolutionReason|approvalReason|freightAtCost)":(?!null)/, path);
    for (const who of ['rep', 'admin']) assert.ok((await Promise.all(pages.slice(0, 7).map((path) => costsIn(who, path)))).flat().length > 0, who);
  });

  it('a customer who searches the service cases finds only their own company\'s', async () => {
    tokens.owner = fixture.a.token;
    tokens.stranger = fixture.b.token;
    tokens.vip = fixture.vip.token;
    const total = async (who: string) => (JSON.parse((await ask(who, 'GET', `/customer-service/cases?q=${stamp}`)).text) as { total: number }).total;
    assert.deepEqual([await total('owner'), await total('stranger'), await total('vip')], [2, 0, 0]);
  });

  it('every name and every kind of page is one the gate knows', () => {
    const kinds = (path: string, body: object = {}) => recordsNamedBy(path, {}, body).map((r) => r.kind);
    for (const [name, kind] of Object.entries({ inquiryId: 'inquiry', sourceInquiryId: 'inquiry', inquiryLineIds: 'line', quotationId: 'quotation', quotationRevisionId: 'quotation', hostQuotationId: 'quotation', salesOrderId: 'order', agreementId: 'agreement', salesAgreementId: 'agreement', commitmentId: 'commitment', containerStudyId: 'study', containerStudyResultId: 'studyResult', shipmentGroupId: 'group', shipmentCostSnapshotIds: 'shipmentCost', technicalOfficeRequestId: 'cableRequest' })) {
      assert.deepEqual(kinds('/x', { [name]: 'a' }), [kind], name);
      assert.deepEqual(kinds('/x', { [name]: ['a', 'b'] }), [kind, kind], name);
    }
    for (const [path, kind] of Object.entries({ '/sales-orders/by-inquiry/a': 'inquiry', '/rfq-intake/inquiries/a/commit': 'inquiry', '/custom-cable-requests/inquiry/a/status': 'inquiry', '/sales-orders/from-quotation/a': 'quotation', '/sales-agreements/from-quotation/a': 'quotation', '/v2/shipment-cost-snapshots/a': 'shipmentCost', '/v2/container-study-results/a/shipment-cost-snapshot': 'studyResult', '/commercial/clarifications/threads/a/messages': 'thread' })) assert.deepEqual(kinds(path), [kind], path);
  });

  it('the file of material prices is for Costing and Procurement, a role made in Administration opens nothing more to a department', async () => {
    assert.equal((await ask('engineer', 'GET', '/master/export/raw-material-prices')).status, 403);
    assert.equal((await ask('rep', 'GET', '/master/export/cable-boms')).status, 403);
    assert.equal((await ask('costing', 'GET', '/master/export/raw-material-prices')).status, 200);
    const prisma = getPrisma()!;
    const role = await prisma.role.create({ data: { code: `EXTRA_${stamp}`.toUpperCase(), name: stamp, userType: 'internal' } as never });
    await prisma.userRole.create({ data: { userId: people.mate.id!, roleId: role.id } });
    assert.equal((await ask('mate', 'GET', '/costing')).status, 403);
    assert.equal((await ask('mate', 'GET', '/master/raw-material-prices')).status, 403);
  });
});
