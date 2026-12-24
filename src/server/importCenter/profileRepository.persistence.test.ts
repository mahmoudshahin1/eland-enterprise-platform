import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import {
  archiveProfile,
  ensureBuiltInProfiles,
  getProfile,
  listProfiles,
  saveProfile,
} from './profileRepository';
import { proposeMapping } from './columnMatcher';
import type { ColumnProfile } from './discovery';

dotenv.config();

function col(header: string, index: number): ColumnProfile {
  return {
    key: header || `Column ${index + 1}`,
    header,
    index,
    nonEmpty: 1,
    distinctSample: 1,
    inferredType: 'text',
    samples: [header],
  };
}

describe('Import Center Task 5: Import Profiles (persistence)', () => {
  const actor = { id: 'u-import-profile-test', name: 'Import Profile Test', email: 'profile-test@import.center' };
  const createdProfileIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && createdProfileIds.length) {
      await prisma.importProfile.deleteMany({ where: { id: { in: createdProfileIds } } });
    }
    await disconnectPrisma();
  });

  it('ensureBuiltInProfiles creates all 8 built-in profiles and is idempotent after an admin edit', async () => {
    await ensureBuiltInProfiles();
    const first = await listProfiles();
    const builtIns = first.filter((p) => p.isBuiltIn);
    assert.equal(builtIns.length, 8, builtIns.map((p) => p.code).join(','));

    const prisma = getPrisma()!;
    const target = builtIns.find((p) => p.dataType === 'c2_cable')!;
    await prisma.importProfile.update({ where: { id: target.id }, data: { name: 'Admin-renamed Cable Master profile' } });

    await ensureBuiltInProfiles();
    const second = await listProfiles();
    const sameProfile = second.find((p) => p.id === target.id)!;
    assert.equal(sameProfile.name, 'Admin-renamed Cable Master profile', 'ensureBuiltInProfiles must not overwrite an admin edit');
    assert.equal(sameProfile.version, target.version, 'version must not bump from a no-op re-run');
    assert.equal(second.filter((p) => p.isBuiltIn).length, 8, 'no duplicate built-ins should be created');
  });

  it('a saved profile mapping is reused for a renamed sheet (PROFILE match, confidence 1)', async () => {
    const saved = await saveProfile(actor, {
      name: 'Test: German-labeled cable export',
      dataType: 'c2_cable',
      sheetNamePatterns: ['Kabel.*'],
      headerAliases: {},
      mapping: { Werkstoff: 'materialNumber' },
      valueMaps: {},
    });
    createdProfileIds.push(saved.id);

    const [proposal] = proposeMapping('c2_cable', [col('Werkstoff', 0)], saved);
    assert.equal(proposal.targetField, 'materialNumber');
    assert.equal(proposal.confidence, 1);
    assert.equal(proposal.matchReason, 'PROFILE');
  });

  it('saveProfile rejects a mapping to a target field that does not exist for the data type', async () => {
    await assert.rejects(
      saveProfile(actor, {
        name: 'Bad profile',
        dataType: 'c2_cable',
        sheetNamePatterns: [],
        headerAliases: {},
        mapping: { Foo: 'notARealField' },
        valueMaps: {},
      }),
      /unknown target field/
    );
  });

  it('saveProfile refuses to overwrite a built-in profile\'s own code', async () => {
    const builtIns = await listProfiles('c2_cable');
    const builtIn = builtIns.find((p) => p.isBuiltIn)!;
    await assert.rejects(
      saveProfile(actor, {
        code: builtIn.code,
        name: 'Hijacked name',
        dataType: 'c2_cable',
        sheetNamePatterns: [],
        headerAliases: {},
        mapping: {},
        valueMaps: {},
      }),
      /built-in profile/
    );
  });

  it('saving under the same code twice bumps the version instead of duplicating the row', async () => {
    const code = `TEST-VERSION-${Date.now()}`;
    const v1 = await saveProfile(actor, {
      code,
      name: 'Versioned profile',
      dataType: 'c2_cable',
      sheetNamePatterns: [],
      headerAliases: {},
      mapping: { A: 'materialNumber' },
      valueMaps: {},
    });
    createdProfileIds.push(v1.id);
    assert.equal(v1.version, 1);

    const v2 = await saveProfile(actor, {
      code,
      name: 'Versioned profile',
      dataType: 'c2_cable',
      sheetNamePatterns: [],
      headerAliases: {},
      mapping: { A: 'materialNumber', B: 'description' },
      valueMaps: {},
    });
    assert.equal(v2.id, v1.id);
    assert.equal(v2.version, 2);

    const all = await listProfiles('c2_cable');
    assert.equal(all.filter((p) => p.code === code).length, 1);
  });

  it('archiveProfile hides a profile from listProfiles but keeps the row for audit', async () => {
    const saved = await saveProfile(actor, {
      name: 'To be archived',
      dataType: 'c2_cable',
      sheetNamePatterns: [],
      headerAliases: {},
      mapping: {},
      valueMaps: {},
    });
    createdProfileIds.push(saved.id);

    const archived = await archiveProfile(saved.id, actor);
    assert.ok(archived.archivedAt);

    const listed = await listProfiles('c2_cable');
    assert.ok(!listed.some((p) => p.id === saved.id));

    const stillThere = await getProfile(saved.id);
    assert.ok(stillThere);
    assert.ok(stillThere!.archivedAt);
  });

  it('archiveProfile refuses to archive a built-in profile', async () => {
    const builtIns = await listProfiles('c2_cable');
    const builtIn = builtIns.find((p) => p.isBuiltIn)!;
    await assert.rejects(archiveProfile(builtIn.id, actor), /Built-in profiles cannot be archived/);
  });
});
