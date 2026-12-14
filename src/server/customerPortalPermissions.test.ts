import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import {
  CUSTOMER_PORTAL_PERMISSION_CODES,
  DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES,
  assertCustomerPortalPermission,
  assertCustomerPortalPermissionCode,
  ensureDefaultCustomerPortalPermissions,
} from './customerPortalPermissions';
import {
  CUSTOMER_PORTAL_BACKFILL_MARKER,
  backfillCustomerPortalPermissions,
  type BackfillPrismaLike,
} from '../../scripts/backfillCustomerPortalPermissions';
import { DomainError } from '../platform/errors/domainError';
import { signTestToken } from './auth';
import { v2CableSearchRouter } from './v2CableSearchRoutes';

describe('customer portal permission boundary', () => {
  it('only accepts registered CUSTOMER_PORTAL codes', () => {
    for (const code of CUSTOMER_PORTAL_PERMISSION_CODES) {
      assert.doesNotThrow(() => assertCustomerPortalPermissionCode(code));
    }
  });

  it('rejects internal permission codes from the customer grant path', () => {
    assert.throws(
      () => assertCustomerPortalPermissionCode('ADMIN:ROLE:MANAGE'),
      /Unsupported customer portal permission/,
    );
  });

  it('throws 403 FORBIDDEN (never UNAUTHORIZED) when an authenticated customer lacks a permission', async () => {
    await assert.rejects(
      () => assertCustomerPortalPermission({ id: 'nonexistent-cust', userType: 'customer' }, 'CUSTOMER_PORTAL:CATALOG:VIEW'),
      (err: unknown) => err instanceof DomainError && err.code === 'FORBIDDEN',
    );

    const app = express();
    app.use('/api/v2/cables', v2CableSearchRouter);
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    try {
      const token = signTestToken({
        id: `u-noperm-${Date.now()}`,
        email: 'noperm@test.local',
        name: 'No Perm Customer',
        userType: 'customer',
        roles: ['CUSTOMER_USER'],
      });
      const res = await fetch(`http://127.0.0.1:${port}/api/v2/cables/products`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();
      assert.equal(res.status, 403);
      assert.equal(body.code, 'FORBIDDEN');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it('F-008 backfill: dry-run writes nothing, 1st run seeds eligible and writes marker while skipping audit-emptied users, 2nd run is a no-op', async () => {
    const store = new Map<string, Array<{ permissionCode: string; active: boolean }>>();
    store.set('cu-new', []);
    store.set('cu-narrowed', [{ permissionCode: 'CUSTOMER_PORTAL:INQUIRY:VIEW', active: true }]);
    store.set('cu-emptied-owner', []);
    store.set('cu-emptied-admin', []);

    const auditEvents: Array<{ id: string; entity: string; entityId: string; action: string }> = [
      { id: 'aud-1', entity: 'CustomerUser', entityId: 'cu-emptied-owner', action: 'UPDATE_PORTAL_PERMISSIONS' },
      { id: 'aud-2', entity: 'CustomerUserPermission', entityId: 'cu-emptied-admin', action: 'UPDATE_CUSTOMER_PORTAL_PERMISSIONS' },
    ];

    const fakePrisma: BackfillPrismaLike = {
      customerUser: {
        findMany: async () =>
          Array.from(store.entries())
            .filter(([, perms]) => perms.length === 0)
            .map(([id]) => ({
              id,
              customer: { code: 'C-TEST' },
              userAccount: { email: `${id}@test.local` },
            })),
      },
      auditEvent: {
        findFirst: async (args: unknown) => {
          const where = (args as { where?: { entity?: string; action?: string } }).where;
          const hit = auditEvents.find(
            (row) => row.entity === where?.entity && row.action === where?.action
          );
          return hit ? { id: hit.id } : null;
        },
        findMany: async (args: unknown) => {
          const where = (args as {
            where?: { entityId?: { in?: string[] }; OR?: Array<{ entity?: string; action?: string }> };
          }).where;
          const ids = new Set(where?.entityId?.in || []);
          const filters = where?.OR || [];
          return auditEvents
            .filter(
              (row) =>
                ids.has(row.entityId) &&
                filters.some((f) => f.entity === row.entity && f.action === row.action)
            )
            .map((row) => ({ entityId: row.entityId }));
        },
      },
      $transaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> =>
        fn({
          customerUserPermission: {
            count: async ({ where }: { where: { customerUserId: string } }) =>
              (store.get(where.customerUserId) || []).length,
            createMany: async ({
              data,
            }: {
              data: Array<{ customerUserId: string; permissionCode: string }>;
            }) => {
              for (const row of data) {
                const list = store.get(row.customerUserId) || [];
                if (!list.some((p) => p.permissionCode === row.permissionCode)) {
                  list.push({ permissionCode: row.permissionCode, active: true });
                }
                store.set(row.customerUserId, list);
              }
            },
          },
          auditEvent: {
            create: async ({ data }: { data: { entity: string; entityId: string; action: string } }) => {
              const row = {
                id: `aud-${auditEvents.length + 1}`,
                entity: data.entity,
                entityId: data.entityId,
                action: data.action,
              };
              auditEvents.push(row);
              return row;
            },
          },
        }),
    };

    // (d) dry-run lists eligible target only and writes nothing, including no marker
    const dryRun = await backfillCustomerPortalPermissions(fakePrisma, { dryRun: true });
    assert.equal(dryRun.alreadyApplied, false);
    assert.equal(dryRun.markerWritten, false);
    assert.equal(dryRun.eligibleLinks, 1);
    assert.equal(dryRun.skippedAuditManagedLinks, 2);
    assert.deepEqual(dryRun.targets.map((t) => t.customerUserId), ['cu-new']);
    assert.equal(dryRun.seededLinks, 0);
    assert.equal(store.get('cu-new')!.length, 0);
    assert.equal(
      auditEvents.some((e) => e.action === CUSTOMER_PORTAL_BACKFILL_MARKER.action),
      false
    );

    // (a) + (c) first run seeds cu-new, skips owner- and admin-emptied links, writes marker
    const first = await backfillCustomerPortalPermissions(fakePrisma, { dryRun: false });
    assert.equal(first.alreadyApplied, false);
    assert.equal(first.markerWritten, true);
    assert.equal(first.eligibleLinks, 1);
    assert.equal(first.skippedAuditManagedLinks, 2);
    assert.equal(first.seededLinks, 1);
    assert.equal(first.createdPermissions, DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES.length);
    assert.ok(store.get('cu-new')!.some((p) => p.permissionCode === 'CUSTOMER_PORTAL:CATALOG:VIEW'));
    assert.deepEqual(store.get('cu-emptied-owner'), []);
    assert.deepEqual(store.get('cu-emptied-admin'), []);
    assert.deepEqual(store.get('cu-narrowed'), [
      { permissionCode: 'CUSTOMER_PORTAL:INQUIRY:VIEW', active: true },
    ]);
    assert.equal(
      auditEvents.some(
        (e) =>
          e.entity === CUSTOMER_PORTAL_BACKFILL_MARKER.entity &&
          e.action === CUSTOMER_PORTAL_BACKFILL_MARKER.action
      ),
      true
    );

    // (b) second run is a complete no-op even if another empty user is introduced later
    store.set('cu-later-empty', []);
    const second = await backfillCustomerPortalPermissions(fakePrisma, { dryRun: false });
    assert.equal(second.alreadyApplied, true);
    assert.equal(second.markerWritten, false);
    assert.equal(second.eligibleLinks, 0);
    assert.equal(second.seededLinks, 0);
    assert.equal(second.createdPermissions, 0);
    assert.deepEqual(store.get('cu-later-empty'), []);

    // Direct call on a user with narrowed perms stays no-op.
    const direct = await fakePrisma.$transaction((tx) =>
      ensureDefaultCustomerPortalPermissions(tx, 'cu-narrowed', 'test')
    );
    assert.deepEqual(direct, { seeded: false, count: 0 });
  });

  it('wires ensureDefaultCustomerPortalPermissions in every customer creation/seed path and only on create for admin assign', () => {
    for (const file of [
      'src/server/customerPortalRoutes.ts',
      'src/server/customerAdminRepository.ts',
      'src/server/customerMigration.ts',
      'scripts/seedTestAccounts.ts',
    ]) {
      assert.match(readFileSync(file, 'utf8'), /ensureDefaultCustomerPortalPermissions/);
    }
    assert.match(
      readFileSync('src/server/customerAdminRepository.ts', 'utf8'),
      /if\s*\(!existing\)\s*\{\s*await ensureDefaultCustomerPortalPermissions/
    );
  });
});
