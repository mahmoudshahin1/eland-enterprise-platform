import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { doorsOf, readableAnswer, type Door } from '../testSupport/routeDoors';
import { signTestToken } from './auth';
import { seedCostableMasters, type CostableMasters } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

/**
 * Owner decision, 24 Dec 2026: Sales does not read a cable's bill of materials. The GET routes are read from the running application, so one
 * added later is tried here too. The raw materials of the test cable carry a stamp in their code and name; "no BOM" is one search for them.
 * The database is left as it is: run it on a throw-away copy. DOORS_OUT=<file> writes what each route answered.
 */

/** The raw material list and its prices: materials on their own, without the cable they go in. Not part of this decision. */
const RAW_MATERIAL_LISTS = ['/api/master/raw-materials', '/api/master/raw-material-prices', '/api/master/raw-material-prices/:rawMaterialCode', '/api/master/raw-material-price-readiness'];

describe('Sales does not receive a bill of materials', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `BS${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const MATERIAL = new RegExp(`RM-[A-Z]+-${up}|(Conductor core|PVC insulation|PVC sheath|Unpriced compound|Copper conductor) ${stamp}`, 'i');
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let masters: CostableMasters;
  let server: Server;
  let base = '';
  let doors: Door[] = [];
  const previousVercel = process.env.VERCEL;

  async function staff(code: string): Promise<string> {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    const user = await prisma.userAccount.create({
      data: { username: `${code}-${stamp}`.toLowerCase(), email: `${code}-${stamp}@test.local`.toLowerCase(), fullName: `${code} ${stamp}`, passwordHash: randomUUID(), userType: 'internal', roles: { create: { roleId: role.id } } },
    });
    const session = await prisma.userSession.create({ data: { userId: user.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[code] = signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: 'internal', sessionId: session.id, roles: [code] });
    return user.id;
  }

  before(async () => {
    process.env.VERCEL = '1';
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    masters = await seedCostableMasters(stamp);
    const rep = await staff('SALES_REPRESENTATIVE');
    for (const code of ['SALES_MANAGER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'PROCUREMENT_USER', 'SYSTEM_ADMINISTRATOR']) await staff(code);
    const customer = await prisma.customer.create({ data: { code: `C-${up}`, name: `Customer ${stamp}`, status: 'ACTIVE' } });
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${up}`, inquiryGroupKey: `INQ-${up}`, customerId: customer.id, customerMasterId: customer.id, customerName: customer.name, projectName: stamp, currency: 'USD', status: 'SUBMITTED', createdBy: 'test',
        salesAssigneeUserId: rep, salesReceivedAt: new Date(), marketRegion: 'LOCAL', commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', submittedToSales: true },
        lines: { create: [{ lineNumber: 1, materialNumber: masters.material, cableDescription: 'NYY 4x70', requestedLengthMeters: 1000, requestedQuantity: 1 }] },
      },
      include: { lines: true },
    });
    const request = await prisma.technicalOfficeRequest.create({
      data: {
        requestNumber: `CCR-${up}`, canonicalStatus: 'OPEN', displayStatus: 'Open', configuration: {}, reason: stamp, customCableState: 'SALES_READY', createdMaterialNumber: masters.material,
        customerId: customer.id, inquiryId: inquiry.id, inquiryLineId: inquiry.lines[0].id,
      },
    });
    // A second request, for a cable with a material its nearest cable does not use: the comparison names it to those who read the BOM.
    const other = await prisma.technicalOfficeRequest.create({
      data: {
        requestNumber: `CCR2-${up}`, canonicalStatus: 'OPEN', displayStatus: 'Open', configuration: {}, reason: stamp, customCableState: 'SALES_READY', createdMaterialNumber: masters.unpricedMaterial, customerId: customer.id,
      },
    });
    const batch = await prisma.importBatch.create({
      data: { batchNumber: `IMP-${up}`, dataType: 'boms', status: 'COMMITTED', sourceFile: 'bom.xlsx', importedBy: 'test', rowCount: 1, successCount: 1, errorCount: 0, warningCount: 1, errorsJson: [], warningsJson: [], rows: { create: [{ rowNumber: 2, severity: 'WARNING', code: 'DUPLICATE', message: `${masters.rawMaterials[0]} twice` }] } } as never,
    });
    // The BOM of the cable was looked at by the governance pages too: two sources that disagree on a weight.
    await prisma.bomDuplicateObservation.create({ data: { cableMaterialNumber: masters.material, rawMaterialCode: masters.rawMaterials[0], weightA: 1, weightB: 2, occurrenceCount: 2 } });
    Object.assign(ids, { material: masters.material, inquiry: inquiry.id, line: inquiry.lines[0].id, request: request.id, customer: customer.id, otherRequest: other.id, batch: batch.batchNumber });
    const { app } = await import('../../server');
    doors = doorsOf(app).filter((d) => d.method === 'GET' && !/stream|\*/.test(d.path));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (process.env.DOORS_OUT) writeFileSync(process.env.DOORS_OUT, `routes ${doors.length}\n`);
  });

  after(async () => {
    server?.closeAllConnections?.();
    server?.close();
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    await disconnectPrisma();
  });

  async function get(path: string, role: string) {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${tokens[role]}` }, signal: AbortSignal.timeout(20_000) });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    return { status: res.status, text: await readableAnswer(type, Buffer.from(await res.arrayBuffer())) };
  }

  function valueOf(name: string, path: string): string {
    if (name === 'materialNumber') return ids.material;
    if (name === 'rawMaterialCode') return `RM-CU-${up}`;
    if (name === 'lineId') return ids.line;
    if (name === 'customerId') return ids.customer;
    if (name === 'entityType') return 'CommercialInquiry';
    if (name === 'kind') return 'boms';
    if (name === 'department') return 'SALES';
    if (name === 'batchNumber') return ids.batch;
    if (/admin\/customers|crm\/accounts/.test(path)) return ids.customer;
    if (/custom-cable-requests\/:id/.test(path)) return ids.request;
    return ids.inquiry;
  }

  const pathOf = (path: string) => path.replace(/:(\w+)/g, (_all, name: string) => encodeURIComponent(valueOf(name, path)));
  /** A route with a kind of record in its path is tried with the kind that holds a BOM. */
  const triedAs = (path: string) => {
    if (path === '/api/master/export/:entity') return ['/api/master/export/cable-boms', '/api/master/export/cables'];
    return /custom-cable-requests\/:id/.test(path) ? [ids.request, ids.otherRequest].map((id) => path.replace(':id', id)) : [pathOf(path)];
  };

  for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
    it(`every GET route, as ${role}: no material of the cable`, async () => {
      assert.ok(doors.length > 200, `the routes were read from the application (${doors.length})`);
      const leaks: string[] = [];
      const opened = new Set<string>();
      for (const door of doors) {
        for (const path of triedAs(door.path)) {
          const answer = await get(path, role);
          if (answer.status < 400) opened.add(door.path);
          const found = MATERIAL.test(answer.text);
          if (process.env.DOORS_OUT && (answer.status < 400 || found)) appendFileSync(process.env.DOORS_OUT, `${role} ${path} -> ${answer.status} ${answer.text.length} ${found ? 'MATERIAL' : ''}\n`);
          if (found && !RAW_MATERIAL_LISTS.includes(door.path)) leaks.push(path);
        }
      }
      assert.deepEqual(leaks, []);
      // The search means nothing if the doors were shut: what Sales works with still opens.
      for (const path of ['/api/custom-cable-requests/:id/detail', '/api/custom-cable-requests/:id', '/api/inquiries/:id', '/api/sales-workbench/:id', '/api/master/cables', '/api/master/cables/:materialNumber', '/api/cable-versions/:materialNumber']) {
        assert.ok(opened.has(path), `${path} opens for ${role}`);
      }
    });
  }

  const CLOSED = ['/api/master/boms', '/api/master/bom-identical-pairs', '/api/master/bom-conflicts', '/api/master/bom-duplicate-observations', '/api/master/costing-readiness', '/api/master/quality', '/api/master/source-files/Energya%20Cable%20Master%20Data.xlsx'];
  const closed = () => [...CLOSED, `/api/master/imports/${ids.batch}/report`];

  it('what is closed to Sales answers 403 in plain words, and stays open to the readers of the BOM', async () => {
    for (const path of closed()) {
      for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
        const answer = await get(path, role);
        assert.equal(answer.status, 403, `${role} ${path}`);
        assert.match(answer.text, /The materials of a cable are for the Technical Office and Costing\./, path);
      }
      for (const role of ['TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'PROCUREMENT_USER', 'SYSTEM_ADMINISTRATOR']) assert.equal((await get(path, role)).status, 200, `${role} ${path}`);
    }
    assert.match((await get('/api/master/boms', 'COSTING_USER')).text, MATERIAL);
    assert.equal((await get('/api/master/source-files/Drum%20List.xlsx', 'SALES_MANAGER')).status, 200, 'the other source files as before');
  });

  it('a custom cable request: Sales keeps the cable and its comparison, the Technical Office its materials', async () => {
    const detail = async (role: string) => JSON.parse((await get(`/api/custom-cable-requests/${ids.request}/detail`, role)).text).detail;
    const sales = await detail('SALES_REPRESENTATIVE');
    const office = await detail('SYSTEM_ADMINISTRATOR');
    assert.deepEqual([sales.bom, sales.bomVersion, sales.bomHidden], [[], null, true]);
    assert.equal(office.bom.length, 3);
    assert.equal('bomHidden' in office, false);
    assert.deepEqual(sales.cable, office.cable, 'the cable itself is the same');
    const nearest = async (role: string) => JSON.parse((await get(`/api/custom-cable-requests/${ids.otherRequest}/nearest`, role)).text);
    const forOffice = await nearest('SYSTEM_ADMINISTRATOR');
    const forSales = await nearest('SALES_REPRESENTATIVE');
    assert.match(JSON.stringify(forOffice.rows), new RegExp(`RM-NOPRICE-${up}`), 'the comparison really names a material');
    assert.deepEqual(forSales.rows, forOffice.rows.filter((r: { label: string }) => r.label !== 'BOM materials'));
    assert.equal(forSales.nearest.materialNumber, forOffice.nearest.materialNumber);
    assert.equal(forSales.nearest.bomOverlapPercent, null);
  });

  it('the import history: Sales reads that an import was made, not its row notes', async () => {
    const batchOf = async (role: string) => JSON.parse((await get('/api/master/imports', role)).text).imports.find((b: { batchNumber: string }) => b.batchNumber === ids.batch);
    assert.deepEqual((await batchOf('SALES_MANAGER')).rows, []);
    assert.equal((await batchOf('COSTING_USER')).rows.length, 1);
  });
});
