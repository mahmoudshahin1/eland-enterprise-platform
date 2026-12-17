import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import http from 'node:http';
import { signTestToken } from './auth';
import { customCableRouter } from './customCableRequestRoutes';
import { technicalOfficeRouter } from './cableAuthorityRoutes';
import { computeStageSla, STAGE_TARGETS } from '../domain/stageTargets';
import { transitionCustomCable, type CustomCableActor } from '../domain/customCableWorkflow';
import { technicalOfficeRequestWhere, requestIsInScope } from './technicalOfficeVisibilityWhere';
import { assertNoReportingCycleTx } from './orgHierarchyConcurrency';

async function listen(app: express.Express) {
  return new Promise<{ server: http.Server; base: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

describe('Phase 4 authorization, Option A take, B1 delegation, SLA targets & cycle guards', () => {
  it('STAGE_TARGETS keeps Planning reserved/inactive and computes TO 24h / Costing 48h SLAs', () => {
    assert.equal(STAGE_TARGETS.TECHNICAL_OFFICE.targetHours, 24);
    assert.equal(STAGE_TARGETS.COSTING.targetHours, 48);
    assert.equal(STAGE_TARGETS.PRE_QUOTATION_PLANNING_RESERVED.targetHours, 48);
    assert.equal(STAGE_TARGETS.PRE_QUOTATION_PLANNING_RESERVED.activeInPreQuotationWorkflow, false);

    const now = new Date('2026-12-15T12:00:00Z');
    const breached = computeStageSla('2026-12-14T10:00:00Z', 'TO_IN_REVIEW', now);
    assert.equal(breached.status, 'BREACHED');
    assert.equal(breached.targetHours, 24);
    const inactive = computeStageSla('2026-12-14T10:00:00Z', 'SALES_READY', now);
    assert.equal(inactive.status, 'INACTIVE');
  });

  it('Option A visibility removes unassigned pool for plain engineers and includes active delegations only', () => {
    const ownVis = { kind: 'own' as const, userId: 'eng-1' };
    const delScope = { allOwnerIds: ['eng-2'], singleRequestIds: ['req-3'] };

    // Unassigned pool row is invisible to plain engineer
    assert.equal(
      requestIsInScope(ownVis, { id: 'req-pool', teamId: null, assignedToUserId: null, customerId: null, customCableState: 'SUBMITTED_TO_TO' }, delScope),
      false
    );
    // Own assigned row is visible
    assert.equal(
      requestIsInScope(ownVis, { id: 'req-own', teamId: null, assignedToUserId: 'eng-1', customerId: null, customCableState: 'TO_IN_REVIEW' }, delScope),
      true
    );
    // All-owner delegated row & single-request delegated row are visible
    assert.equal(
      requestIsInScope(ownVis, { id: 'req-all', teamId: null, assignedToUserId: 'eng-2', customerId: null, customCableState: 'CABLE_CREATED' }, delScope),
      true
    );
    assert.equal(
      requestIsInScope(ownVis, { id: 'req-3', teamId: null, assignedToUserId: 'eng-9', customerId: null, customCableState: 'TO_IN_REVIEW' }, delScope),
      true
    );
    const where = technicalOfficeRequestWhere(ownVis, undefined, delScope);
    assert.ok(where.OR && where.OR.length === 3);
  });

  it('B1 delegation allows Path 2 mark_cable_created while preserving Work Owner as holderUserId and denying Path 1 & approve', () => {
    const delegateActor: CustomCableActor = {
      userId: 'eng-delegate',
      canWorkTechnicalOffice: true,
      canDistributeWork: false,
      canApproveCustomCable: false,
      canWorkCosting: false,
      canWorkSales: false,
      canApproveCosting: false,
    };
    const b1Context = {
      delegationId: 'del-1',
      workOwnerUserId: 'eng-owner',
      delegateUserId: 'eng-delegate',
      createdByUserId: 'mgr-1',
      policyMode: 'OPTION_B1' as const,
    };

    // Path 2 allowed under B1, holder stays eng-owner
    const submitted = transitionCustomCable(
      { state: 'TO_IN_REVIEW', holderUserId: 'eng-owner' },
      'mark_cable_created',
      delegateActor,
      {},
      b1Context
    );
    assert.equal(submitted.ok, true);
    if (submitted.ok) {
      assert.equal(submitted.next.state, 'CABLE_CREATED');
      assert.equal(submitted.next.holderUserId, 'eng-owner');
    }

    // Path 1 (unassigned) denied for delegate
    const path1 = transitionCustomCable(
      { state: 'SUBMITTED_TO_TO', holderUserId: null },
      'mark_cable_created',
      delegateActor,
      {},
      b1Context
    );
    assert.equal(path1.ok, false);

    // Approve denied for delegate
    const approved = transitionCustomCable(
      { state: 'CABLE_CREATED', holderUserId: 'eng-owner' },
      'approve',
      delegateActor,
      {},
      b1Context
    );
    assert.equal(approved.ok, false);
    if (!approved.ok) assert.equal(approved.code, 'FORBIDDEN');
  });

  it('assertNoReportingCycleTx rejects self-reporting and multi-hop cycles with VALIDATION_FAILED (422)', async () => {
    const map = new Map<string, string | null>([
      ['u-mgr', null],
      ['u-lead', 'u-mgr'],
      ['u-eng', 'u-lead'],
    ]);
    const tx = {
      userAccount: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          map.has(where.id) ? { id: where.id, reportToUserId: map.get(where.id) ?? null } : null,
      },
    };
    await assert.rejects(() => assertNoReportingCycleTx(tx, 'u-mgr', 'u-mgr'), { code: 'VALIDATION_FAILED' });
    await assert.rejects(() => assertNoReportingCycleTx(tx, 'u-mgr', 'u-eng'), { code: 'VALIDATION_FAILED' });
    await assert.doesNotReject(() => assertNoReportingCycleTx(tx, 'u-eng', 'u-mgr'));
  });

  it('HTTP endpoints give a plain engineer their own VIP list and 403 on the section-head dashboard (Option A)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, async () => {
    const { getPrisma } = await import('./db');
    const { ensureIdentitySeed } = await import('./identityService');
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    const stamp = `P4${Date.now().toString(36)}`;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: 'TECHNICAL_OFFICE_ENGINEER' } });
    const makeEngineer = (key: string) =>
      prisma.userAccount.create({
        data: {
          username: `${key}-${stamp}`.toLowerCase(),
          email: `${key}-${stamp}@test.local`.toLowerCase(),
          fullName: `${key} ${stamp}`,
          passwordHash: 'x',
          userType: 'internal',
          roles: { create: { roleId: roleRow.id } },
        },
      });
    const eng = await makeEngineer('eng');
    const other = await makeEngineer('other');
    const request = (n: number, assignedToUserId: string | null, state: string) =>
      prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `TCR-${stamp}-${n}`,
          canonicalStatus: 'IN_PROGRESS',
          displayStatus: 'In progress',
          configuration: {},
          reason: `cable ${stamp}`,
          freeTextSpecification: `cable ${stamp}`,
          customer: `Customer ${stamp}`,
          customCableState: state,
          assignedToUserId,
        },
      });
    const mine = await request(1, eng.id, 'TO_IN_REVIEW');
    const pool = await request(2, null, 'SUBMITTED_TO_TO');
    const theirs = await request(3, other.id, 'TO_IN_REVIEW');
    const sessionId = `s-${stamp}`;
    await prisma.userSession.create({ data: { id: sessionId, userId: eng.id, refreshTokenHash: `${sessionId}-refresh`, expiresAt: new Date(Date.now() + 3600_000) } });

    const app = express();
    app.use(express.json());
    app.use('/api/custom-cable-requests', customCableRouter);
    app.use('/api/technical-office', technicalOfficeRouter);
    const { server, base } = await listen(app);
    try {
      const engToken = signTestToken({
        id: eng.id,
        sessionId,
        name: eng.fullName,
        email: eng.email,
        userType: 'internal',
        role: 'TECHNICAL_OFFICE_ENGINEER',
        roles: ['TECHNICAL_OFFICE_ENGINEER'],
        permissions: { technicalOffice: true },
        permissionCodes: ['TECHNICAL_OFFICE:REQUEST:VIEW', 'TECHNICAL_OFFICE:REQUEST:PROCESS'],
      });
      const headers = { Authorization: `Bearer ${engToken}`, 'Content-Type': 'application/json' };

      // VIP Custom Cables (WP-G, item 21): a plain engineer gets their own list, never the unassigned pool.
      const s2Res = await fetch(`${base}/api/custom-cable-requests?stage=technical_office`, { headers });
      assert.equal(s2Res.status, 200);
      const s2Body = (await s2Res.json()) as { requests: Array<{ id: string; holderUserId: string | null }> };
      const ids = s2Body.requests.map((r) => r.id);
      assert.ok(ids.includes(mine.id), 'their own request is listed');
      assert.ok(!ids.includes(pool.id), 'the unassigned pool is not');
      assert.ok(!ids.includes(theirs.id), "another engineer's request is not");
      assert.ok(s2Body.requests.length > 0);
      assert.ok(s2Body.requests.every((r) => r.holderUserId === eng.id), 'every listed request is held by this engineer');

      // S1 Dashboard -> 403 FORBIDDEN for plain engineer
      const s1Res = await fetch(`${base}/api/technical-office/dashboard/section-head`, { headers });
      assert.equal(s1Res.status, 403);
      const s1Body = await s1Res.json();
      assert.equal(s1Body.code, 'FORBIDDEN');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      const ids = [mine.id, pool.id, theirs.id];
      await prisma.technicalOfficeRequestEvent.deleteMany({ where: { requestId: { in: ids } } });
      await prisma.technicalOfficeRequest.deleteMany({ where: { id: { in: ids } } });
      await prisma.userNotification.deleteMany({ where: { userAccountId: { in: [eng.id, other.id] } } });
      await prisma.userSession.deleteMany({ where: { userId: { in: [eng.id, other.id] } } });
      await prisma.userAccount.deleteMany({ where: { id: { in: [eng.id, other.id] } } });
      const { disconnectPrisma } = await import('./db');
      await disconnectPrisma();
    }
  });
});
