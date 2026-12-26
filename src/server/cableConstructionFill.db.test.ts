import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { repinLinesToLatest } from './cableVersions/cableVersionTestSupport';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import {
  advancedSearchCables,
  backfillCableConstructionFromDescriptions,
  createCable,
  listCableSearchFacets,
  persistImportTransaction,
  updateCable,
} from './masterDataRepository';
import { getTechnicalOfficeQuotation, searchTechnicalCables } from './quotationFlowTechnicalRepository';
import { runQuotationFlowAction } from './quotationFlowService';
import { parseAdvancedCableSearchQuery } from '../domain/v2AdvancedCableSearch';
import type { RequestActor } from './auth';
import { CABLE_DERIVED_ENTITY_TYPE, readCableDerivedRecord } from './cableDerivedFields';
import type { ImportBatchRecord, MasterCableCatalogItem } from '../types';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Cable Master construction (conductor, size, cores, colour coding …) is filled from the description:
 * on create/import, by the one-off backfill, and as a display fallback on the Technical Office grid,
 * the Add Cable search, the advanced search and its facets.
 */
describe('Cable construction filled from the description', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CF${Date.now().toString(36).toUpperCase()}`;
  const mat = (n: string) => `${stamp}-${n}`;
  // A standard unique to this run keeps the colour family away from every other cable in the database.
  const standard = `BS 7870-${stamp}`;
  const lv = (cores: number, size: string) => `Cu / XLPE / LSHF 0.6/1 kV ${cores}X${size} mm2 RMC ${standard}`;
  const actor = { id: 'u-cf-test', name: 'CF Test' };
  const people: Record<string, RequestActor> = {};

  const item = (cableCode: string, description: string, extra: Partial<MasterCableCatalogItem> = {}): MasterCableCatalogItem => ({
    id: `mc-${cableCode}`,
    itemCode: `I-${cableCode}`,
    cableCode,
    customerCode: `C-${cableCode}`,
    code: `C-${cableCode} ${cableCode}`,
    description,
    voltageClass: 'LV',
    conductor: 'Copper',
    cores: '1C',
    crossSectionMm2: 0,
    outerDiameterMm: 20,
    approxWeightKgKm: 500,
    standardPriceUsdPerM: 0,
    priceConfigured: false,
    status: 'ACTIVE',
    ...extra,
  });
  /** The official sheet has no construction columns: every authority field is "not provided". */
  const sheetRow = (cableCode: string, description: string, authority: MasterCableCatalogItem['authorityFields'] = {}) =>
    item(cableCode, description, {
      authorityFields: {
        family: null,
        voltage: null,
        conductor: null,
        conductorSize: null,
        cores: null,
        insulation: null,
        screen: null,
        armour: null,
        sheath: null,
        sheathColour: null,
        coreColour: null,
        standard: null,
        uom: null,
        ...authority,
      },
    });

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: roleRow.id } },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.auditEvent.deleteMany({ where: { entity: 'QuotationTechnical', entityId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.importRecordLink.deleteMany({ where: { sourceKey: { startsWith: stamp } } }).catch(() => undefined);
    await prisma.importBatch.deleteMany({ where: { batchNumber: { startsWith: `IMP-${stamp}` } } }).catch(() => undefined);
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { startsWith: stamp } } });
    await prisma.masterSourceAttribute.deleteMany({ where: { entityType: CABLE_DERIVED_ENTITY_TYPE, entityKey: { startsWith: stamp } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('create fills blank columns from the description and keeps every value the sheet gives', async () => {
    await createCable(sheetRow(mat('NEW'), lv(4, '25')), actor);
    await createCable(sheetRow(mat('SHEET'), 'Al / XLPE / MDPE 6/10 kV CWs 1X240/25 mm2 RMC IEC 60502-2', { conductor: 'Aluminuim', armour: 'unarmoured' }), actor);
    const prisma = getPrisma()!;
    const created = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('NEW') } });
    assert.deepEqual(
      [created.conductor, created.conductorSize, created.cores, created.insulation, created.sheath, created.armour, created.standard, created.voltage],
      ['Copper', '25', '4', 'XLPE', 'LSHF', 'Unarmoured', standard, '0.6/1 kV']
    );
    const sheet = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('SHEET') } });
    assert.equal(sheet.conductor, 'Aluminuim', 'the sheet spelling is kept');
    assert.equal(sheet.armour, 'unarmoured');
    assert.equal(sheet.conductorSize, '240');
    assert.equal(sheet.screen, 'CWS');
  });

  it('a re-import keeps stored values and fills only what is still blank', async () => {
    const prisma = getPrisma()!;
    await prisma.cableMaster.create({
      data: { materialNumber: mat('REIMP'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: lv(3, '50'), conductorSize: '50', cores: '3C' },
    });
    const batch = {
      batchNumber: `IMP-${stamp}-1`,
      dataType: 'cables',
      sourceFile: 'cf-test.xlsx',
      status: 'COMMITTED',
      importedBy: actor.name,
      importedDate: new Date().toISOString(),
      rowCount: 1,
      successCount: 1,
      errorCount: 0,
      warningCount: 0,
      skippedCount: 0,
      errors: [],
      warnings: [],
    } as ImportBatchRecord;
    await persistImportTransaction({ kind: 'cables', batch, cables: [sheetRow(mat('REIMP'), lv(3, '50'))], actor });
    const row = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('REIMP') } });
    assert.equal(row.cores, '3C', 'stored value kept');
    assert.equal(row.conductor, 'Copper');
    assert.equal(row.sheath, 'LSHF');
  });

  it('the backfill fills blank rows, copies sibling colour coding, and a second run changes nothing', async () => {
    const prisma = getPrisma()!;
    // Raw rows as an older import left them: no construction columns at all.
    await prisma.cableMaster.createMany({
      data: [
        { materialNumber: mat('SIB'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: lv(5, '150'), coreColour: 'Blue,Brown,Black,Grey,Y/G', sheathColour: 'Black' },
        { materialNumber: mat('OLD1'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: lv(5, '35') },
        { materialNumber: mat('OLD2'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: `Cu / XLPE / SWA / PVC 0.6/1 kV 3X240+120 mm2 SM ${standard}`, conductor: 'Copper' },
        { materialNumber: mat('NODESC'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: 'Workflow test cable' },
      ],
    });
    const dry = await backfillCableConstructionFromDescriptions({ dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('OLD1') } })).conductor, null, 'a dry run writes nothing');

    const first = await backfillCableConstructionFromDescriptions({ actor });
    assert.ok(first.updatedCables >= 2);
    assert.ok(first.after.conductor >= first.before.conductor + 1);
    const old1 = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('OLD1') } });
    assert.deepEqual(
      [old1.conductor, old1.conductorSize, old1.cores, old1.coreColour, old1.sheathColour],
      ['Copper', '35', '5', 'Blue,Brown,Black,Grey,Y/G', 'Black']
    );
    const old2 = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('OLD2') } });
    assert.deepEqual([old2.cores, old2.conductorSize, old2.armour, old2.coreColour], ['4', '240+120', 'SWA', null]);
    const sib = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('SIB') } });
    assert.equal(sib.coreColour, 'Blue,Brown,Black,Grey,Y/G', 'stored colours are never changed');
    const nodesc = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('NODESC') } });
    assert.equal(nodesc.conductor, null, 'nothing is invented for a description that states nothing');

    const second = await backfillCableConstructionFromDescriptions({ actor });
    assert.equal(second.updatedCables, 0, 'idempotent');
    assert.deepEqual(second.before, second.after);
  });

  it('an edit changes only what it sends and keeps the filled columns', async () => {
    await updateCable(mat('OLD1'), { description: lv(5, '35') + ' rev', outerDiameterMm: 21 } as Parameters<typeof updateCable>[1], actor);
    const row = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('OLD1') } });
    assert.deepEqual(
      [row.conductor, row.conductorSize, row.cores, row.insulation, row.sheath, row.coreColour, row.sheathColour, Number(row.diameter)],
      ['Copper', '35', '5', 'XLPE', 'LSHF', 'Blue,Brown,Black,Grey,Y/G', 'Black', 21]
    );
    await updateCable(mat('OLD1'), { conductor: 'Aluminum' } as Parameters<typeof updateCable>[1], actor);
    const edited = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('OLD1') } });
    assert.equal(edited.conductor, 'Aluminum');
    assert.equal(edited.insulation, 'XLPE');
  });

  it('advanced search and facets show and filter on description values while a column is still blank', async () => {
    const prisma = getPrisma()!;
    await prisma.cableMaster.create({
      data: { materialNumber: mat('BLANK'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: `Al / XLPE / STA / PVC 18/30 kV CTs 3X185/25 mm2 RMC ${standard}` },
    });
    const query = (params: Record<string, unknown>) => parseAdvancedCableSearchQuery({ materialNumber: stamp, pageSize: 50, ...params }, 'internal');
    const all = await advancedSearchCables(query({}));
    const hit = all.cables.find((c) => c.materialNumber === mat('BLANK'));
    assert.ok(hit);
    assert.deepEqual([hit.conductor, hit.conductorSize, hit.cores, hit.armour, hit.screen, hit.voltage], ['Aluminium', '185', '3', 'STA', 'CTS', '18/30 kV']);

    // The material filter shares the match mode, so these use "contains" (the stamp is a part of every material number).
    const byConductor = await advancedSearchCables(query({ conductor: 'Aluminium' }));
    assert.deepEqual(
      byConductor.cables.map((c) => c.materialNumber).sort(),
      [mat('BLANK'), mat('OLD1'), mat('SHEET')],
      'blank column via the description, "Aluminuim" and "Aluminum" (edited above) via their aliases'
    );
    const byCores = await advancedSearchCables(query({ cores: '3', armour: 'STA' }));
    assert.deepEqual(byCores.cables.map((c) => c.materialNumber), [mat('BLANK')]);
    const none = await advancedSearchCables(query({ conductor: 'Copper', armour: 'STA' }));
    assert.equal(none.total, 0);

    const facets = await listCableSearchFacets();
    assert.ok(facets.armour.includes('STA'));
    assert.ok(facets.standard.includes(standard));
    // Every facet value filters to at least one cable.
    const standardHits = await advancedSearchCables(query({ standard }));
    assert.ok(standardHits.total >= 5);
  });

  it('the Technical Office grid and Add Cable search show the parsed values and the colour coding', async () => {
    const prisma = getPrisma()!;
    await prisma.cableMaster.create({ data: { materialNumber: mat('GRID'), itemCode: `GI-${stamp}`, customerCode: 'y', description: lv(5, '70'), diameter: 30, weight: 1500 } });
    const found = await searchTechnicalCables(stamp, people.eng);
    const grid = found.cables.find((c) => c.materialNumber === mat('GRID'));
    assert.ok(grid);
    assert.deepEqual([grid.conductor, grid.conductorSize, grid.cores, grid.voltage], ['Copper', '70', '5', '0.6/1 kV']);

    const number = `INQ-${stamp}-1`;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: {
          create: [
            { lineNumber: 1, materialNumber: mat('GRID'), cableDescription: lv(5, '70'), requestedLengthMeters: 1000 },
            { lineNumber: 2, materialNumber: mat('OLD1'), cableDescription: lv(5, '35'), requestedLengthMeters: 500 },
          ],
        },
      },
    });
    await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(inquiry.id, { action: 'take' }, people.eng);
    const view = await getTechnicalOfficeQuotation(inquiry.id, people.eng);
    const [blank, filled] = view.lines;
    assert.deepEqual([blank.conductorMaterial, blank.size, blank.cores, blank.voltage], ['Copper', '70', '5', '0.6/1 kV'], 'display fallback');
    assert.equal(blank.colorCoding, null, 'no colour is shown before the backfill copies it');
    assert.equal(filled.colorCoding, 'Cores Blue, Brown, Black, Grey, Y/G · Sheath Black');
    await backfillCableConstructionFromDescriptions({ actor });
    // R13-10A: the backfill is a change of the cable (a new version); the line shows it once it is on the latest version.
    const stillOld = await getTechnicalOfficeQuotation(inquiry.id, people.eng);
    assert.equal(stillOld.lines[0].colorCoding, null, 'the line keeps the version it was made with');
    await repinLinesToLatest(prisma, mat('GRID'));
    const after = await getTechnicalOfficeQuotation(inquiry.id, people.eng);
    assert.equal(after.lines[0].colorCoding, 'Cores Blue, Brown, Black, Grey, Y/G · Sheath Black');
  });

  it('values filled from the description follow a new description; real values never change', async () => {
    const prisma = getPrisma()!;
    const code = mat('REDESC');
    const importOnce = (n: number, description: string, authority: MasterCableCatalogItem['authorityFields'] = {}) =>
      persistImportTransaction({
        kind: 'cables',
        batch: {
          batchNumber: `IMP-${stamp}-R${n}`, dataType: 'cables', sourceFile: 'cf-test.xlsx', status: 'COMMITTED', importedBy: actor.name,
          importedDate: new Date().toISOString(), rowCount: 1, successCount: 1, errorCount: 0, warningCount: 0, skippedCount: 0, errors: [], warnings: [],
        } as ImportBatchRecord,
        cables: [sheetRow(code, description, authority)],
        actor,
      });
    await importOnce(1, lv(4, '25'));
    let row = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: code } });
    assert.deepEqual([row.conductor, row.cores, row.conductorSize, row.sheath], ['Copper', '4', '25', 'LSHF']);
    const record = await readCableDerivedRecord(prisma, code);
    assert.equal(record?.fields.conductorSize, '25', 'the filled values are recorded as derived');

    // A real value: an engineer edits the insulation by hand.
    await updateCable(code, { insulation: 'EPR' } as Parameters<typeof updateCable>[1], actor);

    // The description changes on the next import, and the sheet now gives the standard itself.
    await importOnce(2, `Al / XLPE / PVC 0.6/1 kV 3X50 mm2 RMC ${standard}`, { standard: 'SHEET STANDARD' });
    row = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: code } });
    assert.deepEqual([row.conductor, row.cores, row.conductorSize, row.sheath], ['Aluminium', '3', '50', 'PVC'], 'derived values re-read');
    assert.equal(row.insulation, 'EPR', 'a value set by hand is never overwritten');
    assert.equal(row.standard, 'SHEET STANDARD', 'the sheet value wins');
    const after = await readCableDerivedRecord(prisma, code);
    assert.equal(after?.fields.insulation, undefined);
    assert.equal(after?.fields.standard, undefined);

    // An edit of the description alone re-reads the derived values too.
    await updateCable(code, { description: `Al / XLPE / PVC 0.6/1 kV 3X95 mm2 RMC ${standard}` } as Parameters<typeof updateCable>[1], actor);
    row = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: code } });
    assert.equal(row.conductorSize, '95');
    assert.equal(row.insulation, 'EPR');

    // A cable filled before the record existed (no record) keeps its values: they cannot be told from real ones.
    await prisma.cableMaster.create({
      data: { materialNumber: mat('LEGACY'), itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: lv(4, '16'), conductorSize: '16', cores: '4' },
    });
    await updateCable(mat('LEGACY'), { description: lv(4, '35') } as Parameters<typeof updateCable>[1], actor);
    const legacy = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat('LEGACY') } });
    assert.equal(legacy.conductorSize, '16');
  });
});
