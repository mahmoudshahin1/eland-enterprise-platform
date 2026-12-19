import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ORG_HIERARCHY_BACKFILL_MARKER,
  PHASE3B_ORG_ACCOUNT_MATRIX,
  backfillOrgHierarchy,
} from '../../scripts/backfillOrgHierarchy';
import { DEV_PERSONA_ACCOUNTS } from './devPersonaAccounts';

describe('Phase 3B org hierarchy matrix & backfill', () => {
  it('matrix has 24 unique accounts, zero reporting cycles, same-department manager links, and isTechnicalOfficeDepartmentHead=false', () => {
    assert.equal(PHASE3B_ORG_ACCOUNT_MATRIX.length, 24);
    const byEmail = new Map(PHASE3B_ORG_ACCOUNT_MATRIX.map((a) => [a.email.toLowerCase(), a]));
    assert.equal(byEmail.size, 24);

    for (const acc of PHASE3B_ORG_ACCOUNT_MATRIX) {
      assert.equal(acc.isTechnicalOfficeDepartmentHead, false);
      if (acc.reportToEmail) {
        const mgr = byEmail.get(acc.reportToEmail.toLowerCase());
        assert.ok(mgr, `Missing manager ${acc.reportToEmail}`);
        assert.equal(
          mgr.department,
          acc.department,
          `${acc.email} (${acc.department}) and manager ${mgr.email} (${mgr.department}) must share canonical department`
        );
      }
      // Cycle detection
      const seen = new Set<string>();
      let cur: typeof acc | undefined = acc;
      while (cur?.reportToEmail) {
        assert.equal(seen.has(cur.email), false, `Cycle detected at ${cur.email}`);
        seen.add(cur.email);
        cur = byEmail.get(cur.reportToEmail.toLowerCase());
      }
    }
  });

  it('backfillOrgHierarchy supports --dry-run, writes one-time marker, and is no-op on 2nd run', async () => {
    const users = PHASE3B_ORG_ACCOUNT_MATRIX.map((spec, idx) => ({
      id: `u-${idx + 1}`,
      email: spec.email,
      fullName: `Old ${spec.email}`,
      department: 'Legacy',
      section: null as string | null,
      company: null as string | null,
      reportToUserId: null as string | null,
      isTechnicalOfficeDepartmentHead: false,
      passwordHash: `hash-${idx + 1}`,
    }));
    let demoTeamName = 'Demo Technical Office';
    const auditEvents: Array<{ id: string; entity: string; action: string }> = [];

    const fakePrisma = {
      auditEvent: {
        findFirst: async (args: any) =>
          auditEvents.find((e) => e.entity === args.where.entity && e.action === args.where.action) || null,
        create: async (args: any) => {
          const row = { id: `aud-${auditEvents.length + 1}`, ...args.data };
          auditEvents.push(row);
          return row;
        },
      },
      userAccount: {
        findMany: async () => users.map((u) => ({ ...u })),
        update: async (args: any) => {
          const row = users.find((u) => u.id === args.where.id)!;
          Object.assign(row, args.data);
          return row;
        },
      },
      orgTeam: {
        findUnique: async () => ({ id: 'team-1', name: demoTeamName }),
        update: async (args: any) => {
          demoTeamName = args.data.name;
        },
      },
      $transaction: async (fn: (tx: any) => Promise<any>) => fn(fakePrisma),
    };

    const dry = await backfillOrgHierarchy(fakePrisma, { dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.alreadyApplied, false);
    assert.equal(dry.updatedAccounts, 24);
    assert.equal(dry.renamedDemoTeam, true);
    assert.equal(auditEvents.length, 0);
    assert.equal(demoTeamName, 'Demo Technical Office');

    const first = await backfillOrgHierarchy(fakePrisma, { dryRun: false });
    assert.equal(first.alreadyApplied, false);
    assert.equal(first.markerWritten, true);
    assert.equal(first.updatedAccounts, 24);
    assert.equal(demoTeamName, 'Technical Office Design Team');
    assert.equal(
      auditEvents.some((e) => e.entity === ORG_HIERARCHY_BACKFILL_MARKER.entity && e.action === ORG_HIERARCHY_BACKFILL_MARKER.action),
      true
    );
    // Passwords untouched
    users.forEach((u, idx) => assert.equal(u.passwordHash, `hash-${idx + 1}`));
    // Karim reports to Hany
    const hany = users.find((u) => u.email === 'to.manager@energya.local')!;
    const karim = users.find((u) => u.email === 'to.engineer@energya.local')!;
    assert.equal(karim.reportToUserId, hany.id);
    assert.equal(hany.isTechnicalOfficeDepartmentHead, false);

    const second = await backfillOrgHierarchy(fakePrisma, { dryRun: false });
    assert.equal(second.alreadyApplied, true);
    assert.equal(second.markerWritten, false);
    assert.equal(second.updatedAccounts, 0);
  });

  it('the development personas the test-account seed lists keep the name and department of this matrix', () => {
    const byEmail = new Map(PHASE3B_ORG_ACCOUNT_MATRIX.map((a) => [a.email.toLowerCase(), a]));
    for (const persona of DEV_PERSONA_ACCOUNTS) {
      const spec = byEmail.get(persona.email.toLowerCase());
      assert.ok(spec, persona.email);
      assert.deepEqual([persona.fullName, persona.department], [spec.fullName, spec.department], persona.email);
    }
  });
});
