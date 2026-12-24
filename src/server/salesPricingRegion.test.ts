/**
 * B4 on the server without a database: Approve pricing (V2, legacy approve-pricing and approve-commercial all ask
 * salesPricingApprovalFor) is limited to the Sales managers of the quotation's region (salesManagersInRegion, no
 * fallback); the bell (salesManagersForRegion) builds on the same query and falls back to every Sales manager.
 * A fake reader stands in for the tables the rule reads.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Prisma } from '@prisma/client';
import {
  SalesPricingApprovalError,
  assertCanApproveSalesPricing,
  salesManagersForRegion,
  salesManagersInRegion,
  salesPricingApprovalFor,
  salesPricingRegionRefusalFor,
  type SalesManagerReader,
} from './salesPricingApproval';
import type { RequestActor } from './auth';

type Region = 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA';

/** Active Sales managers and the region of their Sales team (null: in no Sales team). */
const MANAGERS: Array<{ id: string; email: string; region: Region | null }> = [
  { id: 'mgr-local', email: 'local@x', region: 'LOCAL' },
  { id: 'mgr-europe', email: 'europe@x', region: 'EXPORT_EUROPE' },
  { id: 'mgr-noteam', email: 'noteam@x', region: null },
];

interface ManagerQuery {
  where: { roles?: unknown; orgTeamMemberships?: { some: { team: { marketRegion: Region } } } };
}

/** userAccount.findMany as salesManagersForRegion asks it (the managers of a region, or every manager). */
function managersAnswer(args: ManagerQuery) {
  const region = args.where.orgTeamMemberships?.some.team.marketRegion;
  return MANAGERS.filter((m) => !region || m.region === region).map(({ id, email }) => ({ id, email }));
}

const managerReader = (asked: ManagerQuery[] = []): SalesManagerReader =>
  ({
    userAccount: {
      findMany: async (args: ManagerQuery) => {
        asked.push(args);
        return managersAnswer(args);
      },
    },
  }) as unknown as SalesManagerReader;

/** The tables salesPricingApprovalFor reads, for one Sales quotation owned by rep-owner and priced by rep-owner. */
function quotationReader(region: Region | null, metadata: Record<string, unknown> = { inquiryProcessSource: 'CREATED_BY_SALES' }) {
  const inquiry = { id: 'inq-1', inquiryNumber: 'QUO26-00020', inquiryGroupKey: null, customerId: 'cust', commercialMetadata: metadata, marketRegion: region };
  return {
    commercialInquiry: {
      findFirst: async () => inquiry,
      findMany: async () => [{ id: 'inq-1', versionNo: 1, salesAssigneeUserId: 'rep-owner', createdBy: null, commercialMetadata: metadata }],
    },
    quotationFlowEvent: { findMany: async () => [] },
    auditEvent: { findFirst: async () => null },
    userAccount: {
      // The owner rules ask for users by id (none needed here); salesManagersForRegion asks for the Sales managers.
      findMany: async (args: ManagerQuery) => (args.where.roles ? managersAnswer(args) : []),
    },
  } as unknown as Prisma.TransactionClient;
}

const quotation = {
  id: 'q-1',
  quotationNumber: 'QUO26-00020',
  versionNo: 1,
  sellingPrice: 100,
  commercialPricingStatus: 'PRICING_CALCULATED',
  commercialOfferSnapshot: { salesPricedBy: { userId: 'rep-owner', name: 'Owner', at: '2026-12-20T00:00:00Z' } },
};

const who = (id: string, role: string): RequestActor => ({ id, name: id, roles: [role] });
const localManager = who('mgr-local', 'SALES_MANAGER');
const europeManager = who('mgr-europe', 'SALES_MANAGER');
const noTeamManager = who('mgr-noteam', 'SALES_MANAGER');
const admin = who('adm', 'SYSTEM_ADMINISTRATOR');
const owner = who('rep-owner', 'SALES_REPRESENTATIVE');

describe('salesManagersInRegion (the approval) and salesManagersForRegion (the bell)', () => {
  it("salesManagersInRegion: only the region's active, unlocked Sales managers in an active Sales team; none: none", async () => {
    const asked: ManagerQuery[] = [];
    assert.deepEqual((await salesManagersInRegion('LOCAL', managerReader(asked))).map((u) => u.id), ['mgr-local']);
    const where = asked[0].where as Record<string, unknown>;
    assert.deepEqual(where.isActive, true);
    assert.deepEqual(where.isLocked, false);
    assert.deepEqual(where.roles, { some: { role: { code: 'SALES_MANAGER' } } });
    assert.deepEqual(where.orgTeamMemberships, {
      some: { isActive: true, team: { isActive: true, marketRegion: 'LOCAL', department: { code: 'SALES' } } },
    });
    assert.deepEqual(await salesManagersInRegion('EXPORT_AFRICA', managerReader()), [], 'no fallback to every Sales manager');
    assert.deepEqual(await salesManagersInRegion('LOCAL', null), [], 'no database: nobody');
  });

  it("salesManagersForRegion (the bell): the region's Sales managers; every Sales manager when the region has none or there is no region", async () => {
    const asked: ManagerQuery[] = [];
    assert.deepEqual((await salesManagersForRegion('LOCAL', managerReader(asked))).map((u) => u.id), ['mgr-local']);
    assert.equal(asked.length, 1, 'the bell builds on the same in-region query');
    assert.deepEqual((asked[0].where as Record<string, unknown>).orgTeamMemberships, {
      some: { isActive: true, team: { isActive: true, marketRegion: 'LOCAL', department: { code: 'SALES' } } },
    });
    assert.deepEqual((await salesManagersForRegion('EXPORT_AFRICA', managerReader())).map((u) => u.id), ['mgr-local', 'mgr-europe', 'mgr-noteam']);
    assert.deepEqual((await salesManagersForRegion(null, managerReader())).length, 3);
    assert.deepEqual(await salesManagersForRegion('LOCAL', null), [], 'no database: nobody');
  });
});

describe('B4: salesPricingRegionRefusalFor', () => {
  it('same-region manager allowed, other-region manager refused', async () => {
    assert.equal(await salesPricingRegionRefusalFor(localManager, 'LOCAL', managerReader()), null);
    assert.equal((await salesPricingRegionRefusalFor(europeManager, 'LOCAL', managerReader()))?.refusedCode, 'OTHER_REGION');
    assert.equal((await salesPricingRegionRefusalFor(noTeamManager, 'LOCAL', managerReader()))?.refusedCode, 'OTHER_REGION');
  });

  it('a region without its own Sales manager: every Sales manager is refused (REGION_NO_MANAGER), an administrator is not', async () => {
    for (const actor of [localManager, europeManager, noTeamManager]) {
      const refused = await salesPricingRegionRefusalFor(actor, 'EXPORT_AFRICA', managerReader());
      assert.deepEqual(refused, {
        refusedCode: 'REGION_NO_MANAGER',
        refusedReason: 'No Sales manager of the Export Africa region is set up. An administrator approves it.',
      });
    }
    assert.equal(await salesPricingRegionRefusalFor(admin, 'EXPORT_AFRICA', managerReader()), null);
  });

  it('unknown region refused for a Sales manager, without reading anyone; an administrator is not limited', async () => {
    const asked: ManagerQuery[] = [];
    for (const region of [null, undefined, 'NOWHERE']) {
      assert.equal((await salesPricingRegionRefusalFor(localManager, region, managerReader(asked)))?.refusedCode, 'REGION_UNKNOWN');
    }
    assert.equal(asked.length, 0);
    assert.equal(await salesPricingRegionRefusalFor(admin, null, managerReader(asked)), null);
    assert.equal(asked.length, 0);
  });
});

describe('B4 with D2: salesPricingApprovalFor and assertCanApproveSalesPricing', () => {
  it('same-region Sales manager approves', async () => {
    const view = await salesPricingApprovalFor('inq-1', quotation, localManager, quotationReader('LOCAL'));
    assert.deepEqual(view, { applies: true, canApprove: true, refusedReason: null });
    await assertCanApproveSalesPricing('inq-1', quotation, localManager, quotationReader('LOCAL'));
  });

  it('other-region Sales manager refused with 403 and the region in the words', async () => {
    const view = await salesPricingApprovalFor('inq-1', quotation, europeManager, quotationReader('LOCAL'));
    assert.deepEqual([view.applies, view.canApprove, view.refusedCode], [true, false, 'OTHER_REGION']);
    assert.match(String(view.refusedReason), /Only a Sales manager of the Local region approves its pricing/);
    await assert.rejects(assertCanApproveSalesPricing('inq-1', quotation, europeManager, quotationReader('LOCAL')), (err: unknown) => {
      assert.ok(err instanceof SalesPricingApprovalError);
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /Local region/);
      return true;
    });
  });

  it('unknown region refused for every Sales manager; an administrator approves', async () => {
    for (const actor of [localManager, europeManager, noTeamManager]) {
      const view = await salesPricingApprovalFor('inq-1', quotation, actor, quotationReader(null));
      assert.deepEqual([view.canApprove, view.refusedCode], [false, 'REGION_UNKNOWN']);
    }
    assert.equal((await salesPricingApprovalFor('inq-1', quotation, admin, quotationReader(null))).canApprove, true);
  });

  it('a region with no Sales manager of its own: every Sales manager refused with 403, an administrator approves', async () => {
    for (const actor of [localManager, europeManager, noTeamManager]) {
      const view = await salesPricingApprovalFor('inq-1', quotation, actor, quotationReader('EXPORT_AFRICA'));
      assert.deepEqual([view.canApprove, view.refusedCode], [false, 'REGION_NO_MANAGER']);
      await assert.rejects(assertCanApproveSalesPricing('inq-1', quotation, actor, quotationReader('EXPORT_AFRICA')), (err: unknown) => {
        assert.ok(err instanceof SalesPricingApprovalError);
        assert.equal(err.statusCode, 403);
        assert.equal(err.message, 'No Sales manager of the Export Africa region is set up. An administrator approves it.');
        return true;
      });
    }
    assert.equal((await salesPricingApprovalFor('inq-1', quotation, admin, quotationReader('EXPORT_AFRICA'))).canApprove, true);
  });

  it('D2 still comes first: the owner and pricer is refused as the owner, a representative as not a Sales manager', async () => {
    const ownerView = await salesPricingApprovalFor('inq-1', quotation, owner, quotationReader('LOCAL'));
    assert.equal(ownerView.refusedCode, 'OWNER');
    const rep = await salesPricingApprovalFor('inq-1', quotation, who('rep-2', 'SALES_REPRESENTATIVE'), quotationReader('LOCAL'));
    assert.equal(rep.refusedCode, 'NOT_SALES_MANAGER');
    // A same-region Sales manager who priced it is still refused as the pricer.
    const pricedByManager = { ...quotation, commercialOfferSnapshot: { salesPricedBy: { userId: 'mgr-local', name: 'M', at: '' } } };
    assert.equal((await salesPricingApprovalFor('inq-1', pricedByManager, localManager, quotationReader('LOCAL'))).refusedCode, 'PRICER');
  });

  it('an Eland (VIP) inquiry is not covered: no region rule', async () => {
    const view = await salesPricingApprovalFor('inq-1', quotation, europeManager, quotationReader('LOCAL', { inquiryProcessCode: 'VIP_FAST_TRACK' }));
    assert.deepEqual([view.applies, view.canApprove], [false, true]);
  });
});
