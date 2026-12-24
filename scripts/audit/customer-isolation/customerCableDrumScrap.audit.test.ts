/**
 * AUDIT (not a product test): customer-specific cables, drum configuration and scrap - cross-customer isolation.
 * Runs ONLY against the DEV database (energya_dev). Aborts otherwise. All records use the AUDIT-<ts>- prefix and are
 * removed in after().
 *
 * Tests named "CAPABILITY GAP:" assert the ABSENCE of a capability on purpose. They PASS when the gap exists and are
 * evidence of the gap, not evidence of a working feature. If the platform later gains the capability they will FAIL,
 * which is the signal to replace them with positive isolation tests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { Prisma } from '@prisma/client';
import { checkDatabase, disconnectPrisma, getPrisma } from '../../../src/server/db';
import { createCable, listCustomerCableProducts } from '../../../src/server/masterDataRepository';
import { createDrum } from '../../../src/server/drumMasterWriteRepository';
import {
  listCustomerCableAssignments,
  listCustomerDrumAssignments,
  removeCustomerCableAssignment,
  removeCustomerDrumAssignment,
  upsertCustomerCableAssignment,
  upsertCustomerDrumAssignment,
} from '../../../src/server/customerCatalogAssignmentRepository';
import { createCostingScrapRule, updateCostingScrapRuleDraft } from '../../../src/server/costingScrapRuleRepository';
import { resolveScrapRate } from '../../../src/server/costingOrchestrationService';

dotenv.config();

const ROOT = path.resolve(process.cwd());
const src = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const PREFIX = `AUDIT-${Date.now()}-`;
const actor = { id: `${PREFIX}actor`, name: 'Audit Actor', email: 'audit@example.invalid' };
const CAB = `${PREFIX}CAB`;
const CAB2 = `${PREFIX}CAB2`;
const D1 = `${PREFIX}D1`;
const D2 = `${PREFIX}D2`;
const D3 = `${PREFIX}D3`;
const custA = { id: `${PREFIX}custA`, code: `${PREFIX}A` };
const custB = { id: `${PREFIX}custB`, code: `${PREFIX}B` };
const auditEntityIds: string[] = [];
let scrapRuleId = '';

const cableSeed = (mat: string) => ({
  id: `mc-${mat}`, itemCode: `${mat}-ITEM`, cableCode: mat, customerCode: 'N2XH', code: `N2XH ${mat}`,
  description: 'Cu / XLPE / LSHF 0.6/1 kV 1X150 mm2', voltageClass: 'LV' as const, conductor: 'Copper', cores: '1',
  crossSectionMm2: 150, outerDiameterMm: 32, approxWeightKgKm: 1800, standardPriceUsdPerM: 88, priceConfigured: true,
  status: 'ACTIVE' as const, family: 'LV', standard: 'IEC 60502-1',
  authorityFields: { family: 'LV', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '150', cores: '1', insulation: 'XLPE', screen: 'NONE', armour: 'NONE', sheath: 'LSHF', standard: 'IEC 60502-1' },
});
const drumSeed = (code: string) => ({
  id: `d-${code}`, drumCode: code, drumType: 'AUDIT', description: 'audit drum', flange: 1000, barrel: 500, barrelWidth: 600,
  innerWidth: 600, outerWidth: 700, usableWidth: 600, capacity: 1500, maxWeight: 1500, clearanceMm: 50, emptyDrumNetWeightKg: 80,
  dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE' as const, capacityUom: 'CONFIGURATION_REQUIRED' as const,
  status: 'ACTIVE' as const, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});

function fieldsOf(model: string): string[] {
  const m = Prisma.dmmf.datamodel.models.find((x) => x.name === model);
  assert.ok(m, `model ${model} missing`);
  return m!.fields.map((f) => f.name);
}

/** Resolve scrap exactly as costingOrchestrationService does: all current rules, no customer input available. */
async function resolveFor(_customer: { id: string }) {
  const prisma = getPrisma()!;
  const row = await prisma.costingScrapRule.findUnique({ where: { id: scrapRuleId } });
  // Rule is DRAFT in DEV (activation is a governed workflow we do not exercise); treat as ACTIVE in-memory only.
  const rules = [{ ...row!, workflowStatus: 'ACTIVE' }];
  // NOTE: resolveScrapRate has no customer parameter - _customer cannot be passed. That is the finding.
  return resolveScrapRate({ scrapPercentage: null, rawMaterialCode: 'AUDIT-RM' }, 'LV', CAB, rules as never, new Date());
}

describe('AUDIT customer x cable x drum x scrap isolation (DEV DB only)', () => {
  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const prisma = getPrisma()!;
    const [{ current_database }] = await prisma.$queryRaw<{ current_database: string }[]>`select current_database()`;
    console.log(`[audit] current_database() = ${current_database}`);
    if (current_database !== 'energya_dev') throw new Error(`ABORT: refusing to run against ${current_database}`);
    for (const c of [custA, custB]) await prisma.customer.create({ data: { id: c.id, code: c.code, name: `${c.code} Audit Customer`, type: 'OTHER' } });
    await createCable(cableSeed(CAB) as never, actor);
    await createCable(cableSeed(CAB2) as never, actor);
    for (const d of [D1, D2, D3]) await createDrum(drumSeed(d) as never, actor);
    const rule = await createCostingScrapRule({ code: `${PREFIX}SCRAP`, name: `${PREFIX}rule`, scopeType: 'CABLE', scopeValue: CAB, scrapRate: 0.02, priority: 10 }, actor);
    scrapRuleId = rule.id;
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.customerCableAssignment.deleteMany({ where: { customerId: { in: [custA.id, custB.id] } } });
      await prisma.customerDrumAssignment.deleteMany({ where: { customerId: { in: [custA.id, custB.id] } } });
      if (scrapRuleId) await prisma.costingScrapRule.deleteMany({ where: { id: scrapRuleId } });
      await prisma.drumMaster.deleteMany({ where: { drumCode: { startsWith: PREFIX } } });
      await prisma.cableMaster.deleteMany({ where: { materialNumber: { startsWith: PREFIX } } });
      await prisma.customer.deleteMany({ where: { id: { in: [custA.id, custB.id] } } });
      await prisma.auditEvent.deleteMany({
        where: { OR: [{ entityId: { startsWith: PREFIX } }, { entityId: { in: [...auditEntityIds, scrapRuleId].filter(Boolean) } }, { actorId: actor.id }] },
      });
      const left = {
        cust: await prisma.customer.count({ where: { id: { startsWith: PREFIX } } }),
        cab: await prisma.cableMaster.count({ where: { materialNumber: { startsWith: PREFIX } } }),
        drum: await prisma.drumMaster.count({ where: { drumCode: { startsWith: PREFIX } } }),
        rule: await prisma.costingScrapRule.count({ where: { code: { startsWith: PREFIX } } }),
      };
      console.log(`[audit] cleanup leftovers: ${JSON.stringify(left)}`);
    }
    await disconnectPrisma();
  });

  describe('Scenario A - same cable, customers A and B, different drum requirements and scrap', () => {
    it('cable<->customer: the same cable carries independent per-customer config (approved/preferred/notes)', async () => {
      const a = await upsertCustomerCableAssignment(actor, { customerId: custA.id, cableMaterialNumber: CAB, available: true, approved: true, preferred: true, technicalNotes: 'A: customer-A drum label spec' });
      const b = await upsertCustomerCableAssignment(actor, { customerId: custB.id, cableMaterialNumber: CAB, available: true, approved: false, preferred: false, technicalNotes: 'B: different note' });
      auditEntityIds.push(a.id, b.id);
      assert.notEqual(a.id, b.id);
      const la = await listCustomerCableAssignments(custA.id);
      const lb = await listCustomerCableAssignments(custB.id);
      assert.equal(la.length, 1); assert.equal(lb.length, 1);
      assert.equal(la[0].approved, true); assert.equal(lb[0].approved, false);
      assert.equal(la[0].technicalNotes, 'A: customer-A drum label spec');
      assert.equal(lb[0].technicalNotes, 'B: different note');
    });

    it('cable<->customer: assigning a non-existent cable/customer is refused (FK/validation)', async () => {
      await assert.rejects(upsertCustomerCableAssignment(actor, { customerId: custA.id, cableMaterialNumber: `${PREFIX}NOPE` }), /not found/i);
      await assert.rejects(upsertCustomerCableAssignment(actor, { customerId: `${PREFIX}nope`, cableMaterialNumber: CAB }), /not found/i);
    });

    it('drum<->customer: different drum allow-lists per customer persist independently', async () => {
      const a = await upsertCustomerDrumAssignment(actor, { customerId: custA.id, drumCode: D1, allowed: true, preferred: true });
      const b = await upsertCustomerDrumAssignment(actor, { customerId: custB.id, drumCode: D2, allowed: true, preferred: false });
      auditEntityIds.push(a.id, b.id);
      assert.deepEqual((await listCustomerDrumAssignments(custA.id)).map((x) => x.drumCode), [D1]);
      assert.deepEqual((await listCustomerDrumAssignments(custB.id)).map((x) => x.drumCode), [D2]);
    });

    it('CAPABILITY GAP: drum assignment is per customer+drum only - no cable dimension, so "same cable, different drum per customer" is not representable', () => {
      const f = fieldsOf('CustomerDrumAssignment');
      assert.ok(!f.includes('cableMaterialNumber'), 'unexpected: drum assignment now has a cable key');
      assert.deepEqual(f.filter((x) => !['id', 'customer', 'drum', 'createdAt', 'updatedAt', 'createdBy', 'customerId', 'drumCode'].includes(x)).sort(), ['allowed', 'preferred']);
    });

    it('CAPABILITY GAP: no per-customer(-cable) drum attributes (max length, tolerance, labelling, lagging) exist on any customer x cable model', () => {
      const f = fieldsOf('CustomerCableAssignment');
      for (const k of ['drumCode', 'drumType', 'maxLength', 'tolerancePercent', 'customerItemCode', 'customerReference', 'customerMaterialNumber', 'scrapPercent'])
        assert.ok(!f.includes(k), `unexpected field ${k}`);
    });

    it('CAPABILITY GAP: scrap cannot be scoped to a customer (no CUSTOMER scope type, no customer column on CostingScrapRule/BOM scrap)', () => {
      const scopes = Prisma.dmmf.datamodel.enums.find((e) => e.name === 'CostingScrapScopeType')!.values.map((v) => v.name);
      assert.deepEqual(scopes.sort(), ['BOM_LINE', 'CABLE', 'FAMILY', 'GLOBAL', 'MATERIAL_CLASS']);
      for (const m of ['CostingScrapRule', 'CostingScrapRulePart', 'CableBomLine', 'GovernedBomLine', 'ManufacturingBomLine'])
        assert.ok(!fieldsOf(m).some((x) => /customer/i.test(x) && x !== 'customerCode'), `${m} has a customer field`);
      // contrast: pricing DOES have customer scopes
      const ps = Prisma.dmmf.datamodel.enums.find((e) => e.name === 'PricingRuleScope')!.values.map((v) => v.name);
      assert.ok(ps.includes('CUSTOMER_CABLE_SPECIFIC'));
    });

    it('CAPABILITY GAP: a customerId passed to createCostingScrapRule is silently ignored; A and B resolve to the same scrap', async () => {
      const extra = await createCostingScrapRule({ code: `${PREFIX}SCRAP-A`, name: `${PREFIX}A`, scopeType: 'CABLE', scopeValue: CAB, scrapRate: 0.09, customerId: custA.id } as never, actor);
      const stored = await getPrisma()!.costingScrapRule.findUnique({ where: { id: extra.id } });
      assert.ok(!('customerId' in (stored as object)), 'stored scrap rule unexpectedly has customerId');
      await getPrisma()!.costingScrapRule.delete({ where: { id: extra.id } });
      await getPrisma()!.auditEvent.deleteMany({ where: { entityId: extra.id } });
      const ra = await resolveFor(custA); const rb = await resolveFor(custB);
      assert.deepEqual(ra, rb);
      assert.equal(ra.rate, 0.02);
      assert.equal(ra.source, 'SCRAP_RULE');
    });
  });

  describe('Scenario B - update A\'s scrap/config -> B unchanged?', () => {
    it('cable config: updating A\'s assignment leaves B\'s assignment byte-identical (PASS: isolated)', async () => {
      const before = JSON.stringify(await listCustomerCableAssignments(custB.id));
      const a = await upsertCustomerCableAssignment(actor, { customerId: custA.id, cableMaterialNumber: CAB, technicalNotes: 'A: changed', preferred: false });
      auditEntityIds.push(a.id);
      assert.equal(JSON.stringify(await listCustomerCableAssignments(custB.id)), before);
      assert.equal((await listCustomerCableAssignments(custA.id))[0].technicalNotes, 'A: changed');
    });

    it('LEAKAGE EVIDENCE: the only scrap an operator can edit for the cable is global - "A\'s scrap" change moves B\'s scrap too', async () => {
      const bBefore = await resolveFor(custB);
      assert.equal(bBefore.rate, 0.02);
      await updateCostingScrapRuleDraft(scrapRuleId, { scrapRate: 0.05 }, actor); // intended as "A's scrap"
      const bAfter = await resolveFor(custB);
      assert.equal(bAfter.rate, 0.05, 'B scrap changed because scrap is not customer-scoped');
      assert.notEqual(bAfter.rate, bBefore.rate);
    });
  });

  describe('Scenario C - change A\'s drum config -> B\'s drum config unchanged?', () => {
    it('A: revoke D1, add D3 -> B still exactly {D2}; A is exactly {D3 allowed, D1 disallowed}', async () => {
      const before = JSON.stringify(await listCustomerDrumAssignments(custB.id));
      const x = await upsertCustomerDrumAssignment(actor, { customerId: custA.id, drumCode: D1, allowed: false });
      const y = await upsertCustomerDrumAssignment(actor, { customerId: custA.id, drumCode: D3, allowed: true });
      auditEntityIds.push(x.id, y.id);
      assert.equal(JSON.stringify(await listCustomerDrumAssignments(custB.id)), before);
      const a = await listCustomerDrumAssignments(custA.id);
      assert.deepEqual(a.filter((r) => r.allowed).map((r) => r.drumCode), [D3]);
      assert.deepEqual(a.filter((r) => !r.allowed).map((r) => r.drumCode), [D1]);
    });

    it('removing A\'s assignment does not remove B\'s (same cable and same drum assigned to both)', async () => {
      const s1 = await upsertCustomerDrumAssignment(actor, { customerId: custB.id, drumCode: D3, allowed: true });
      auditEntityIds.push(s1.id);
      await removeCustomerDrumAssignment(actor, custA.id, D3);
      assert.deepEqual((await listCustomerDrumAssignments(custB.id)).map((r) => r.drumCode).sort(), [D2, D3].sort());
      await removeCustomerCableAssignment(actor, custA.id, CAB);
      assert.equal((await listCustomerCableAssignments(custB.id)).length, 1);
    });

    it('CAPABILITY GAP (static): Drum Schedule PDF reads the global active DrumMaster, with no customer-specific drum configuration', () => {
      const routes = src('src/server/v2InquiryConfigurationRoutes.ts');
      assert.match(routes, /prisma\.drumMaster\.findMany\(\{ where: \{ status: 'ACTIVE' \} \}\)/);
      const start = routes.indexOf("'/:id/drum-schedule/pdf'");
      const end = routes.indexOf('renderDrumSchedulePdf({', start);
      assert.ok(start > 0 && end > start);
      assert.doesNotMatch(routes.slice(start, end), /customerDrumAssignment|drumPolicy|customerAssignments/);
    });

    it('CAPABILITY GAP (static): ASSIGNED_ONLY drum filter in drum selection applies to customer-portal actors only; staff selection is unfiltered', () => {
      const repo = src('src/server/v2DrumPlanRepository.ts');
      assert.match(repo, /if \(actor\?\.userType === 'customer'\) \{[\s\S]{0,400}drumPolicy/);
      // loadActiveDrums is never given the quotation's customer for staff actors
      assert.doesNotMatch(repo, /customerDrumAssignment\./);
    });
  });

  describe('Scenario D - costing / quotation / catalog use each customer\'s own settings?', () => {
    it('CAPABILITY GAP: costing request and scrap loader carry no customer context', () => {
      const engine = src('src/domain/costingEngine.ts');
      const req = engine.slice(engine.indexOf('export interface CostingRequest'), engine.indexOf('export interface MaterialCostLineDetail'));
      assert.doesNotMatch(req, /customer/i);
      const orch = src('src/server/costingOrchestrationService.ts');
      assert.match(orch, /prisma\.costingScrapRule\.findMany\(\{ where: \{ isCurrent: true, status: 'ACTIVE' \} \}\)/);
      assert.doesNotMatch(orch, /customerCableAssignment|pinnedBomVersion/);
    });

    it('CAPABILITY GAP (static): CustomerCableAssignment.pinnedBomVersion/technicalNotes are stored but never consumed outside the repository', () => {
      const hits: string[] = [];
      const walk = (d: string) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && /pinnedBomVersion/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(ROOT, p).replace(/\\/g, '/'));
        }
      };
      walk(path.join(ROOT, 'src'));
      assert.deepEqual(hits, ['src/server/customerCatalogAssignmentRepository.ts']);
    });

    it('catalog: with catalogPolicy=ASSIGNED_ONLY a customer sees only cables that are available AND approved for it (real listCustomerCableProducts)', async () => {
      const prisma = getPrisma()!;
      // Re-create assignments: A approved, B not approved (CAB); only B approved for CAB2.
      const a1 = await upsertCustomerCableAssignment(actor, { customerId: custA.id, cableMaterialNumber: CAB, available: true, approved: true });
      const b1 = await upsertCustomerCableAssignment(actor, { customerId: custB.id, cableMaterialNumber: CAB, available: true, approved: false });
      const b2 = await upsertCustomerCableAssignment(actor, { customerId: custB.id, cableMaterialNumber: CAB2, available: true, approved: true });
      auditEntityIds.push(a1.id, b1.id, b2.id);
      await prisma.customer.updateMany({ where: { id: { in: [custA.id, custB.id] } }, data: { catalogPolicy: 'ASSIGNED_ONLY' } });
      const view = async (c: { id: string }) => {
        const r = await listCustomerCableProducts({ q: PREFIX, customerMasterIds: [c.id], assignedOnlyCustomerIds: [c.id], pageSize: 100 });
        return r.cables.map((x: { materialNumber?: string; cableCode?: string }) => x.materialNumber ?? x.cableCode).sort();
      };
      assert.deepEqual(await view(custA), [CAB]);
      assert.deepEqual(await view(custB), [CAB2]);
    });

    it('CAPABILITY GAP (static): staff quotation/costing paths do not consult CustomerCableAssignment (catalog filter is customer-portal/search only)', () => {
      const used = ['src/server/v2CableSearchRoutes.ts', 'src/server/masterDataRepository.ts'];
      for (const f of ['src/server/costingOrchestrationService.ts', 'src/server/v2InquiryConfigurationRepository.ts', 'src/server/v2DrumPlanRepository.ts', 'src/server/commercialQuotationRepository.ts'])
        if (fs.existsSync(path.join(ROOT, f))) assert.doesNotMatch(src(f), /customerCableAssignment|customerAssignments: \{ some: \{ customerId[\s\S]{0,80}approved/, `${f} consults cable assignment`);
      assert.match(src(used[1]), /customerAssignments: \{ some: \{ customerId: \{ in: options\.assignedOnlyCustomerIds \}, available: true, approved: true/);
    });
  });
});
