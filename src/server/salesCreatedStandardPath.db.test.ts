/**
 * Item 15: the Standard path is "a sales user created the inquiry", not a customer called Standard.
 * - A sales user's new inquiry runs STANDARD_WORKFLOW for every customer, a VIP (Eland-like) one included.
 * - An inquiry the VIP customer creates itself still runs its VIP fast track.
 * - No path is picked from the seeded "Standard" test customer.
 * The PostgreSQL part runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { disconnectPrisma, getPrisma } from './db';
import { createInquiry } from './commercialRepository';
import {
  inquiryProcessForCreator,
  readInquiryProcessFromMetadata,
  formatInquiryProcessSourceLabel,
  type ResolvedInquiryProcess,
} from '../domain/inquiryProcessResolver';
import { canCalculateInquiry, canSubmitInquiry, isVipFastTrackOffer } from '../domain/inquiryProcessCommands';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `SCS-${Date.now().toString(36)}`;
const vipProcess: ResolvedInquiryProcess = { processCode: 'VIP_FAST_TRACK', source: 'CUSTOMER_OVERRIDE' };

describe('item 15: who created the inquiry picks the path', () => {
  it('a staff user always gets the Standard path; a customer keeps its own process', () => {
    assert.deepEqual(inquiryProcessForCreator('internal', vipProcess), { processCode: 'STANDARD_WORKFLOW', source: 'CREATED_BY_SALES' });
    assert.deepEqual(inquiryProcessForCreator('customer', vipProcess), vipProcess);
    assert.deepEqual(readInquiryProcessFromMetadata({ inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' }), {
      processCode: 'STANDARD_WORKFLOW',
      source: 'CREATED_BY_SALES',
    });
    assert.equal(formatInquiryProcessSourceLabel('CREATED_BY_SALES'), 'Created by sales');
  });

  it('the offer PDF treats a sales-created Eland inquiry as Standard (no draft or pre-issue PDF for the customer)', () => {
    const salesCreated = { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' };
    assert.equal(isVipFastTrackOffer({ commercialMetadata: salesCreated, customerNames: ['ELAND Cables'] }), false);
    assert.equal(
      isVipFastTrackOffer({ commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' }, customerNames: ['ELAND Cables'] }),
      true,
      'Eland\'s own inquiry stays VIP'
    );
    assert.equal(isVipFastTrackOffer({ commercialMetadata: {}, customerNames: ['ELAND Cables'] }), true, 'older inquiries with no recorded process keep the old rule');
    assert.equal(isVipFastTrackOffer({ commercialMetadata: {}, customerNames: ['Acme'] }), false);
    const route = readFileSync('src/server/v2InquiryConfigurationRoutes.ts', 'utf8');
    assert.match(route, /const isVip = isVipFastTrackOffer\(/);
    assert.doesNotMatch(route, /includes\('eland'\)/);
  });

  it('no code picks the path from the Standard test customer', () => {
    const allowed = new Set(['src/server/customerMigration.ts', 'src/domain/safeDisplayLabels.ts']);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const rel = full.split(path.sep).join('/');
          if (allowed.has(rel)) continue;
          const text = readFileSync(full, 'utf8');
          if (/STANDARD_TEST_CUSTOMER|TEST-STANDARD-001|Energya Standard Test Customer/.test(text)) offenders.push(rel);
        }
      }
    };
    walk('src');
    assert.deepEqual(offenders, []);
    const create = readFileSync('src/server/commercialRepository.ts', 'utf8');
    assert.match(create, /inquiryProcessForCreator\(actor\.userType, customerProcess\)/);
  });
});

describe('item 15: sales-created and customer-created inquiries (PostgreSQL)', { skip: !hasDb && 'DATABASE_URL is not set' }, () => {
  let vipCustomerId = '';
  let plainCustomerId = '';
  const created: string[] = [];

  before(async () => {
    const prisma = getPrisma()!;
    vipCustomerId = (await prisma.customer.create({ data: { code: `${PREFIX}-VIP`, name: `${PREFIX} Eland-like VIP`, defaultInquiryProcessCode: 'VIP_FAST_TRACK' } })).id;
    plainCustomerId = (await prisma.customer.create({ data: { code: `${PREFIX}-PLAIN`, name: `${PREFIX} Plain customer` } })).id;
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: created } } });
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: created } } });
      await prisma.commercialInquiry.deleteMany({ where: { id: { in: created } } });
      await prisma.customer.deleteMany({ where: { id: { in: [vipCustomerId, plainCustomerId].filter(Boolean) } } });
    }
    await disconnectPrisma();
  });

  const sales = { id: `${PREFIX}-sales`, name: 'Sales User', email: 'sales-scs@example.test', userType: 'internal', permissions: { salesQuotations: true } };

  it('a sales user creating an inquiry for the VIP customer runs the Standard path', async () => {
    const inquiry = await createInquiry({ customerMasterId: vipCustomerId, currency: 'USD' } as never, sales as never);
    created.push(inquiry.id);
    const meta = inquiry.commercialMetadata as Record<string, unknown>;
    assert.equal(meta.inquiryProcessCode, 'STANDARD_WORKFLOW');
    assert.equal(meta.inquiryProcessSource, 'CREATED_BY_SALES');
    assert.equal(meta.originChannel, 'SALES_RFQ');
    assert.equal(canSubmitInquiry(inquiry), true, 'Standard submit is available');
    assert.equal(canCalculateInquiry(inquiry), false, 'VIP calculate is not');
  });

  it('a sales user creating an inquiry for a customer with no classification runs the Standard path too', async () => {
    const inquiry = await createInquiry({ customerMasterId: plainCustomerId, currency: 'USD' } as never, sales as never);
    created.push(inquiry.id);
    assert.equal((inquiry.commercialMetadata as Record<string, unknown>).inquiryProcessCode, 'STANDARD_WORKFLOW');
  });

  it('the VIP customer creating its own inquiry still runs its VIP fast track', async () => {
    const customer = { id: `${PREFIX}-cust`, name: 'Eland-like user', userType: 'customer', customerMasterIds: [vipCustomerId] };
    const inquiry = await createInquiry({ currency: 'USD' } as never, customer as never);
    created.push(inquiry.id);
    const meta = inquiry.commercialMetadata as Record<string, unknown>;
    assert.equal(meta.inquiryProcessCode, 'VIP_FAST_TRACK');
    assert.equal(meta.inquiryProcessSource, 'CUSTOMER_OVERRIDE');
    assert.equal(canCalculateInquiry(inquiry), true);
  });
});
