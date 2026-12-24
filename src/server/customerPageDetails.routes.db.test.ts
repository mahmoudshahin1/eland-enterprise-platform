import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { CustomerContainerStudyVisibility } from '../domain/financialOfferCustomerProjection';
import { createCostFixture, type CompanyRecords, type CostFixture } from '../testSupport/customerCostFixture';
import { doorsOf, readableAnswer, type Door } from '../testSupport/routeDoors';
import type { RequestActor } from './auth';
import { activityWithoutStaff, containerWorkspaceFor, OUR_TEAM, shipmentStatusFor } from './customerPageDetails';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

const internal: RequestActor = { id: 'u', userType: 'internal', roles: ['SALES_MANAGER'] };
const ordinary: RequestActor = { id: 'c', userType: 'customer', roles: ['CUSTOMER_USER'] };
const vip: RequestActor = { ...ordinary, vipCustomer: true };

describe('The shipping rate on the container study page (3F question 8)', () => {
  const view = {
    inquiryId: 'i', processCode: 'STANDARD_WORKFLOW', containerStudyOptional: false, shipmentCalculationRequired: true,
    groups: [{ shipmentGroupId: 'g', destination: 'ROTTERDAM', shipmentTotal: '5600', currency: 'USD', missingChargeCount: 0, containers: [{ containerType: '40HQ', quantity: 2, rate: '2800', total: '5600' }] }],
  } as unknown as CustomerContainerStudyVisibility;
  const workspace = { options: [{ typeCode: '40HQ' }], shippingCostFinancial: { amount: 2800, currency: 'USD', shippingRateVersion: 3 } };

  it('an ordinary customer, or an account whose type is not known, reads the containers and no rate', () => {
    for (const actor of [ordinary, { id: 'x', name: 'Someone' }]) {
      const shown = shipmentStatusFor(actor, view);
      assert.deepEqual(shown.groups[0].containers, [{ containerType: '40HQ', quantity: 2, rate: null, total: null }]);
      assert.equal(shown.groups[0].shipmentTotal, '5600', 'the shipping charge of their offer');
      assert.equal(shown.groups[0].destination, 'ROTTERDAM');
      assert.deepEqual(containerWorkspaceFor(actor, workspace), { options: [{ typeCode: '40HQ' }], shippingCostFinancial: null });
    }
  });

  it('a VIP customer and staff read it as before', () => {
    for (const actor of [vip, internal]) {
      assert.equal(shipmentStatusFor(actor, view), view);
      assert.equal(containerWorkspaceFor(actor, workspace), workspace);
    }
  });
});

describe('The activity list of a customer (3F question 10)', () => {
  it('their own acts keep their name; ours lose it; our own work and the files we attached are not told', () => {
    const event = (action: string, actorId: string | null, actorName: string | null, message = action) => ({ action, actorId, actorName, message });
    const own = event('UPDATE', 'buyer', 'Buyer One');
    const shown = activityWithoutStaff(
      [
        own, event('UPDATE', 'rep', 'Sales Person'), event('UPDATE', null, 'Old Name'), event('CREATE', 'buyer', 'Buyer One', 'Attached plan.pdf to INQ-1'), event('CREATE', 'rep', 'Sales Person', 'Attached internal.xlsx to INQ-1'),
        event('SALES_OWNER_CHANGED', 'rep', 'Sales Person', 'Sales owner changed to Someone'), event('STANDARD_WORKFLOW_BLOCKED', 'buyer', 'Buyer One'), event('SOMETHING_NEW', 'rep', 'Sales Person'),
      ],
      new Set(['buyer'])
    );
    assert.deepEqual(shown.map((e) => [e.actorName, e.message]), [['Buyer One', 'UPDATE'], [OUR_TEAM, 'UPDATE'], [OUR_TEAM, 'UPDATE'], ['Buyer One', 'Attached plan.pdf to INQ-1']]);
    assert.equal(shown[0], own);
    assert.deepEqual(shown.slice(1, 3).map((e) => e.actorId), [null, null]);
  });

  it('a submission is told without our status, and a decision or an approval without its stored values', () => {
    const shown = activityWithoutStaff(
      [
        { action: 'V2_SUBMIT', actorId: 'buyer', actorName: 'Buyer', message: 'Submitted V2 inquiry INQ-1 → UNDER_REVIEW', oldValue: { status: 'DRAFT' }, newValue: { status: 'UNDER_REVIEW' } },
        { action: 'CANCEL_REQUEST_DECLINED', actorId: 'rep', actorName: 'Sales Person', message: 'Sales declined it', newValue: { cancelRequest: { decidedBy: 'Sales Person' } } },
        { action: 'INQUIRY_APPROVED', actorId: 'buyer', actorName: 'Buyer', message: 'Approved V1', newValue: { quotationNumber: 'QUO-RESERVED' } },
      ],
      new Set(['buyer'])
    );
    assert.deepEqual(shown, [
      { action: 'V2_SUBMIT', actorId: 'buyer', actorName: 'Buyer', message: 'Submitted V2 inquiry INQ-1' },
      { action: 'CANCEL_REQUEST_DECLINED', actorId: null, actorName: OUR_TEAM, message: 'Sales declined it' },
      { action: 'INQUIRY_APPROVED', actorId: 'buyer', actorName: 'Buyer', message: 'Approved V1' },
    ]);
  });
});

/** The routes are read from the running application, so one added later is tried here too. The database is left as it is: run it on a throw-away copy. */
describe('What the customer pages receive before an offer is issued (3F questions 9 and 10)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  let fixture: CostFixture;
  let server: Server;
  let base = '';
  let doors: Door[] = [];
  /** The support case about each inquiry. */
  const cases: Record<string, string> = {};
  const STAFF = 'Staffname Hiddenperson';
  const previousVercel = process.env.VERCEL;
  const numberOf = (company: CompanyRecords) => `RESERVED-${company.ids.v2Quotation}`.toUpperCase();

  before(async () => {
    process.env.VERCEL = '1';
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    fixture = await createCostFixture(prisma);
    const category = await prisma.complaintCategory.create({ data: { code: `CAT-${fixture.stamp}`, name: 'Offer' } });
    for (const company of [fixture.a, fixture.vip]) {
      const buyer = company.userId;
      await prisma.commercialQuotation.update({ where: { id: company.ids.v2Quotation }, data: { issuedAt: null, status: 'DRAFT', quotationNumber: numberOf(company) } });
      const stored = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: company.ids.v2Inquiry } })).commercialMetadata as object;
      await prisma.commercialInquiry.update({ where: { id: company.ids.v2Inquiry }, data: { commercialMetadata: { ...stored, sourceQuotationNumber: numberOf(company), costSheetBomScrap: { [company.ids.v2Line]: { [`RM-${numberOf(company)}`]: { rule: null, drum: true } } } } } });
      cases[company.ids.v2Inquiry] = (await prisma.customerServiceCase.create({
        data: { caseNumber: `CASE-${company.ids.v2Inquiry}`, customerId: company.customerId, subject: 'Question', description: 'About the offer', categoryId: category.id, inquiryId: company.ids.v2Inquiry, quotationId: company.ids.v2Quotation },
      })).id;
      const row = { entity: 'CommercialInquiry', entityId: company.ids.v2Inquiry };
      await prisma.auditEvent.createMany({
        data: [
          { ...row, action: 'UPDATE', actorId: buyer, actorName: 'Buyer', message: 'Their own change' },
          { ...row, action: 'UPDATE', actorId: 'staff-id', actorName: STAFF, message: 'Our change', newValue: { a: 1 } },
          { ...row, action: 'SALES_OWNER_CHANGED', actorId: 'staff-id', actorName: STAFF, message: `Sales owner changed to ${STAFF}` },
          { ...row, action: 'STANDARD_WORKFLOW_BLOCKED', actorId: buyer, actorName: 'Buyer', message: 'STANDARD_WORKFLOW stopped at lineage gate' },
        ],
      });
    }
    const { app } = await import('../../server');
    doors = doorsOf(app).filter((d) => d.method === 'GET' && !/stream|\*/.test(d.path));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server?.closeAllConnections?.();
    server?.close();
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    await disconnectPrisma();
  });

  async function get(path: string, token: string) {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    return { status: res.status, text: await readableAnswer(type, Buffer.from(await res.arrayBuffer())) };
  }

  for (const key of ['a', 'vip'] as const) {
    it(`every GET route, as the ${key === 'vip' ? 'VIP' : 'ordinary'} customer: the reserved number is not in any answer`, async () => {
      const company = fixture[key];
      const reserved = new RegExp(numberOf(company), 'i');
      const leaks: string[] = [];
      const opened = new Set<string>();
      for (const door of doors) {
        const path = door.path.replace(/:(\w+)/g, (_all, name: string) => encodeURIComponent(name === 'lineId' ? company.ids.v2Line : /\/quotations\/:/.test(door.path) ? company.ids.v2Quotation : /customer-service\/cases/.test(door.path) ? cases[company.ids.v2Inquiry] : company.ids.v2Inquiry));
        // A route that reads its record from the query finds it there; the others ignore it.
        const answer = await get(`${path}?inquiryId=${company.ids.v2Inquiry}`, company.token);
        if (answer.status < 400) opened.add(door.path);
        if (reserved.test(answer.text)) leaks.push(door.path);
      }
      assert.deepEqual(leaks, []);
      for (const path of ['/api/customer-service/references/resolve', '/api/customer-service/cases/:id', '/api/quotations', '/api/quotations/:id', '/api/inquiries/:id']) assert.ok(opened.has(path), `${path} opens`);
      const listed = JSON.parse((await get('/api/quotations', company.token)).text).quotations as Array<{ id: string; quotationNumber: string }>;
      assert.equal(listed.find((q) => q.id === company.ids.v2Quotation)?.quotationNumber, 'Draft');
      assert.equal(listed.find((q) => q.id === company.ids.legacyQuotation)?.quotationNumber, company.legacyQuotationNumber, 'an issued offer keeps its number');
      assert.equal(JSON.parse((await get(`/api/quotations/${company.ids.v2Quotation}`, company.token)).text).quotation.quotationNumber, 'Draft');
    });

    it(`the activity list of the ${key === 'vip' ? 'VIP' : 'ordinary'} customer names no one of ours`, async () => {
      const company = fixture[key];
      const answer = await get(`/api/inquiries/${company.ids.v2Inquiry}/activity`, company.token);
      assert.equal(answer.status, 200);
      assert.doesNotMatch(answer.text, new RegExp(`${STAFF}|staff-id|SALES_OWNER|STANDARD_WORKFLOW_BLOCKED|lineage gate`));
      const events = JSON.parse(answer.text).events as Array<{ message: string; actorName?: string; newValue?: unknown }>;
      const named = (message: string) => events.find((e) => e.message === message);
      assert.equal(named('Their own change')?.actorName, 'Buyer');
      assert.equal(named('Our change')?.actorName, OUR_TEAM);
      assert.equal(Boolean(named('Our change')?.newValue), key === 'vip', 'the stored values: the VIP customer only, as before');
    });
  }

  it('staff read the reserved number and every event with its name', async () => {
    const { ids } = fixture.a;
    assert.match((await get(`/api/quotations/${ids.v2Quotation}`, fixture.staff.SALES_MANAGER)).text, new RegExp(numberOf(fixture.a)));
    const activity = (await get(`/api/inquiries/${ids.v2Inquiry}/activity`, fixture.staff.SALES_MANAGER)).text;
    for (const word of [STAFF, 'SALES_OWNER_CHANGED', 'STANDARD_WORKFLOW_BLOCKED']) assert.match(activity, new RegExp(word));
  });
});
