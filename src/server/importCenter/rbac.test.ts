// R-5: least-privilege Import Center grants per role, the idempotent seed path, and the 403s.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { signTestToken } from '../auth';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../../domain/permissionCatalog';
import { ensureIdentitySeed } from '../identityService';
import { importCenterRouter } from './routes';

dotenv.config();

const ALL_IMPORT = [
  'MASTER_DATA:IMPORT_BATCH:CREATE',
  'MASTER_DATA:IMPORT_BATCH:VIEW',
  'MASTER_DATA:IMPORT_BATCH:APPROVE',
  'MASTER_DATA:IMPORT_BATCH:EXECUTE',
  'MASTER_DATA:IMPORT_BATCH:ROLLBACK',
  'MASTER_DATA:IMPORT_PROFILE:MANAGE',
];

const EXPECTED: Record<string, string[]> = {
  SYSTEM_ADMINISTRATOR: ALL_IMPORT,
  TECHNICAL_OFFICE_MANAGER: [
    'MASTER_DATA:IMPORT_BATCH:VIEW', 'MASTER_DATA:IMPORT_BATCH:CREATE',
    'MASTER_DATA:IMPORT_BATCH:APPROVE', 'MASTER_DATA:IMPORT_BATCH:EXECUTE', 'MASTER_DATA:IMPORT_PROFILE:MANAGE',
  ],
  TECHNICAL_OFFICE_ENGINEER: ['MASTER_DATA:IMPORT_BATCH:VIEW', 'MASTER_DATA:IMPORT_BATCH:CREATE'],
  COSTING_MANAGER: ['MASTER_DATA:IMPORT_BATCH:VIEW'],
};

function importCodesFromCatalog(roleCode: string): string[] {
  const role = INITIAL_ROLES.find((r) => r.code === roleCode)!;
  const perms = roleCode === 'SYSTEM_ADMINISTRATOR'
    ? PERMISSION_CATALOG
    : PERMISSION_CATALOG.filter((p) => (role.permissionFilter ? role.permissionFilter(p) : false));
  return perms.filter((p) => p.resource === 'IMPORT_BATCH' || p.resource === 'IMPORT_PROFILE').map(permissionCode).sort();
}

describe('Import Center R-5: RBAC matrix (catalog)', () => {
  for (const role of INITIAL_ROLES) {
    it(`${role.code} has exactly the expected Import Center grants`, () => {
      const expected = [...(EXPECTED[role.code] ?? [])].sort();
      assert.deepEqual(importCodesFromCatalog(role.code), expected);
    });
  }
  it('no role other than SYSTEM_ADMINISTRATOR can roll back', () => {
    for (const role of INITIAL_ROLES.filter((r) => r.code !== 'SYSTEM_ADMINISTRATOR')) {
      assert.ok(!importCodesFromCatalog(role.code).includes('MASTER_DATA:IMPORT_BATCH:ROLLBACK'), role.code);
    }
  });
});

describe('Import Center R-5: seed path and HTTP enforcement', () => {
  let server: http.Server;
  let base = '';

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const prisma = getPrisma()!;
    const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    assert.equal(db, 'energya_dev', 'RBAC seed test writes; refuse to run outside energya_dev');
    const app = express();
    app.use(express.json());
    app.use('/api/import-center', importCenterRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        resolve();
      });
    });
  });
  after(async () => {
    server?.close();
    await disconnectPrisma();
  });

  async function dbImportGrants(): Promise<Record<string, string[]>> {
    const prisma = getPrisma()!;
    const rows = await prisma.rolePermission.findMany({
      where: { permission: { module: 'MASTER_DATA', resource: { in: ['IMPORT_BATCH', 'IMPORT_PROFILE'] } } },
      include: { role: true, permission: true },
    });
    const out: Record<string, string[]> = {};
    for (const r of rows) (out[r.role.code] ??= []).push(permissionCode(r.permission));
    for (const k of Object.keys(out)) out[k].sort();
    return out;
  }

  it('ensureIdentitySeed is idempotent and yields exactly the expected grants in the database', async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    const first = await dbImportGrants();
    const countFirst = await prisma.rolePermission.count();
    await ensureIdentitySeed();
    assert.equal(await prisma.rolePermission.count(), countFirst);
    const second = await dbImportGrants();
    assert.deepEqual(second, first);
    for (const [role, codes] of Object.entries(EXPECTED)) {
      assert.deepEqual(second[role] ?? [], [...codes].sort(), role);
    }
    assert.deepEqual(Object.keys(second).sort(), Object.keys(EXPECTED).sort(), 'no other role holds import grants');
  });

  function tokenFor(roleCode: string): string {
    return signTestToken({
      id: `u-rbac-${roleCode}`, name: roleCode, userType: 'internal', permissions: { masterData: true },
      permissionCodes: EXPECTED[roleCode] ?? [],
    } as never);
  }
  async function post(pathSegment: string, token: string, body: unknown = {}) {
    const res = await fetch(`${base}/api/import-center${pathSegment}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return res.status;
  }

  it('TECHNICAL_OFFICE_ENGINEER gets 403 on approve, reject, execute (and can create a batch)', async () => {
    const t = tokenFor('TECHNICAL_OFFICE_ENGINEER');
    assert.equal(await post('/batches/none/approve', t), 403);
    assert.equal(await post('/batches/none/reject', t, { reason: 'x' }), 403);
    assert.equal(await post('/batches/none/execute', t), 403);
    const created = await post('/batches', t, { name: 'rbac-test' });
    assert.equal(created, 201);
    const prisma = getPrisma()!;
    await prisma.importBatch.deleteMany({ where: { importedBy: 'u-rbac-TECHNICAL_OFFICE_ENGINEER' } });
  });

  it('COSTING_MANAGER is read-only; TECHNICAL_OFFICE_MANAGER can approve/execute (not 403)', async () => {
    assert.equal(await post('/batches', tokenFor('COSTING_MANAGER'), {}), 403);
    assert.equal(await post('/batches/none/approve', tokenFor('COSTING_MANAGER')), 403);
    assert.notEqual(await post('/batches/none/approve', tokenFor('TECHNICAL_OFFICE_MANAGER')), 403);
    assert.notEqual(await post('/batches/none/execute', tokenFor('TECHNICAL_OFFICE_MANAGER')), 403);
  });
});
