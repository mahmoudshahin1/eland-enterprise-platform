import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { signTestToken, type RequestActor } from '../auth';
import { runQuotationFlowAction } from '../quotationFlowService';
import { getTechnicalOfficeQuotation, suggestTechnicalOfficeDrums } from '../quotationFlowTechnicalRepository';
import { customCableRouter } from '../customCableRequestRoutes';
import { uploadSingleTicketWorkbook } from '../ticketCableUploadService';
import { rematchSpecs, readAndMatchCableFiles } from './cableRematchService';
import { addQuotationCablesInBulk, rematchQuotationCables, saveQuotationLineSpec, useCableMatchOnLine } from './technicalQuotationCableService';
import { getVipBuildGroup, vipCablePrefill } from './vipCableBuildService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);
const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The cable library against a real database: Rematch with match % and differences over Cable Master,
 * earlier quotations and VIP requests; the cable history; cables added from an uploaded file; specs on a
 * custom line feeding the drums; the engineer's own VIP list; a request without an inquiry line built from
 * an uploaded design.
 */
describe('cable library', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CL${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const material = `CLM-${stamp}`;
  const other = `CLO-${stamp}`;
  const requestIds: string[] = [];
  let seq = 0;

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
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  async function quotation(lines: Array<{ materialNumber?: string | null; description: string }>, opts: { take?: boolean; customer?: string } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: opts.customer ?? `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: {
          create: lines.map((l, i) => ({ lineNumber: i + 1, materialNumber: l.materialNumber ?? null, cableDescription: l.description, requestedLengthMeters: 1000 })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    if (opts.take) {
      await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
      await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    }
    return row;
  }

  async function vipRequest(opts: { assignedTo?: string | null; description: string; inquiryId?: string | null; customer?: string; state?: string }) {
    seq += 1;
    const row = await getPrisma()!.technicalOfficeRequest.create({
      data: {
        requestNumber: `TCR-${stamp}-${seq}`,
        canonicalStatus: 'IN_PROGRESS',
        displayStatus: 'In progress',
        configuration: {},
        reason: opts.description,
        freeTextSpecification: opts.description,
        customer: opts.customer ?? `VIP customer ${stamp}`,
        customCableState: opts.state ?? 'TO_IN_REVIEW',
        assignedToUserId: opts.assignedTo ?? null,
        inquiryId: opts.inquiryId ?? null,
      },
    });
    requestIds.push(row.id);
    return row;
  }

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    await prisma.cableMaster.create({
      data: {
        materialNumber: material, itemCode: `CLI-${stamp}`, customerCode: `CLC-${stamp}`, description: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 ${stamp}`,
        conductor: 'Copper', cores: '4', conductorSize: '240', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC', diameter: 52.4, weight: 11250,
      },
    });
    await prisma.cableMaster.create({
      data: { materialNumber: other, itemCode: `CLJ-${stamp}`, customerCode: `CLD-${stamp}`, description: `Al/XLPE/PVC 0.6/1 kV 1x300 mm2 ${stamp}`, diameter: 41, weight: 2410 },
    });
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { requestId: { in: requestIds } } });
    await prisma.technicalOfficeRequest.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.auditEvent.deleteMany({ where: { entity: 'QuotationTechnical', entityId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: [material, other] } } }).catch(() => undefined);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('rematches typed specs: the Cable Master cable at 100 %, a near cable with its differences', async () => {
    const [result] = await rematchSpecs(
      [{ params: { conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', insulation: 'XLPE', armour: 'STA', sheath: 'PVC' } }],
      people.eng1,
      {}
    );
    const own = result.candidates.find((c) => c.source === 'CABLE_MASTER' && c.materialNumber === material);
    assert.ok(own, 'the Cable Master cable is offered');
    assert.ok(own.matchPercent >= 80 && own.matchPercent < 100, String(own.matchPercent));
    assert.deepEqual(own.differences.map((d) => [d.label, d.requested, d.candidate]), [['Armour', 'STA', 'SWA']]);
    await assert.rejects(rematchSpecs([{ params: {} }], people.eng1, {}), /at least one cable parameter/);
    await assert.rejects(rematchSpecs([{ params: { cores: 4 } }], people.sales, {}), /Technical Office/);
  });

  it('counts the history of a cable across earlier quotations and VIP requests, with customers and differences', async () => {
    const description = `Cu/XLPE/SWA/PVC 0.6/1 kV 4x185 mm2 ${stamp}`;
    await quotation([{ description }], { customer: `Acme ${stamp}` });
    await quotation([{ description: `Cu/XLPE/STA/PVC 0.6/1 kV 4x185 mm2 ${stamp}` }], { customer: `Acme ${stamp}` });
    await vipRequest({ description, customer: `Nile ${stamp}`, state: 'APPROVED' });
    const [result] = await rematchSpecs([{ params: { conductor: 'CU', cores: 4, sizeMm2: 185, voltage: '0.6/1', armour: 'SWA' } }], people.eng1, {});
    const mine = result.history.items.filter((i) => String(i.description).includes(stamp));
    assert.equal(mine.length, 3);
    assert.equal(mine.filter((i) => i.source === 'QUOTATION').length, 2);
    assert.equal(mine.filter((i) => i.source === 'VIP_REQUEST').length, 1);
    assert.equal(mine.filter((i) => !i.identical).length, 1);
    assert.equal(mine.find((i) => !i.identical)?.differences[0].candidate, 'STA');
    assert.ok(result.history.customers.some((c) => c.name === `Acme ${stamp}` && c.count === 2));
  });

  it('reads an uploaded file into cables, each with its rematch', async () => {
    const file = { name: 'customer-cable-list.xlsx', contentBase64: readFileSync(path.join(here, 'fixtures', 'customer-cable-list.xlsx')).toString('base64') };
    const { entries } = await readAndMatchCableFiles([file], people.eng1, {});
    assert.equal(entries.length, 4);
    const first = entries[0];
    assert.equal(first.params.sizeMm2, 240);
    assert.ok(first.candidates.some((c) => c.materialNumber === material), 'the 4x240 Cable Master cable is matched');
  });

  it('adds the cables of a file as lines: a matched Cable Master cable, and a custom cable with its specs for the drums', async () => {
    const row = await quotation([{ materialNumber: material, description: 'existing line' }], { take: true });
    const result = await addQuotationCablesInBulk(
      row.id,
      {
        files: [{ fileName: 'list.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 list').toString('base64') }],
        cables: [
          { description: '4x240 from file', lengthMeters: 1500, use: { source: 'CABLE_MASTER', id: material, materialNumber: material } },
          {
            description: 'Cu/XLPE/LSHF 0.6/1 kV 4x16 mm2',
            lengthMeters: 400,
            tolerancePercent: 2,
            fileIndex: 0,
            params: { conductor: 'CU', cores: 4, sizeMm2: 16, voltage: '0.6/1', outerDiameterMm: 21.5, approxWeightKgKm: 1120 },
          },
        ],
      },
      people.eng1
    );
    assert.equal(result.added, 2);
    assert.deepEqual(result.failed, []);
    const lines = result.technical.lines;
    assert.equal(lines.length, 3);
    assert.equal(lines[1].materialNumber, material);
    const custom = lines[2];
    assert.equal(custom.isCustom, true);
    assert.equal(custom.designFile?.fileName, 'list.pdf');
    const stored = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: custom.id } });
    const payload = stored.configurationPayload as Record<string, unknown>;
    assert.equal(payload.outerDiameterMm, 21.5, 'diameter under the VIP key');
    assert.equal(payload.approxWeightKgKm, 1120, 'weight under the VIP key');
    assert.equal(Number(stored.cableTolerancePercent), 2);
    // The custom cable's diameter and weight let the drums be proposed.
    const drums = await suggestTechnicalOfficeDrums(row.id, custom.id, { totalLengthM: 400 }, people.eng1);
    assert.ok(drums.rows.length > 0, 'drums are proposed for a custom cable with specs');

    // Editing the specs, then rematching only this cable.
    const saved = await saveQuotationLineSpec(row.id, custom.id, { params: { conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', outerDiameterMm: 52 }, tolerancePercent: 1 }, people.eng1);
    const savedLine = saved.lines.find((l) => l.id === custom.id) as unknown as { spec?: { params: { sizeMm2?: number } } };
    assert.equal(savedLine.spec?.params.sizeMm2, 240);
    await assert.rejects(saveQuotationLineSpec(row.id, custom.id, { params: { cores: 4 } }, people.eng2));
    const one = await rematchQuotationCables(row.id, custom.id, people.eng1);
    assert.equal(one.lines.length, 1);
    assert.ok(one.lines[0].candidates.some((c) => c.materialNumber === material));

    // "Use this" with a Cable Master cable makes it a Cable Master line.
    const used = await useCableMatchOnLine(row.id, custom.id, { source: 'CABLE_MASTER', id: material }, people.eng1);
    const usedLine = used.lines.find((l) => l.id === custom.id)!;
    assert.equal(usedLine.materialNumber, material);
    assert.equal(usedLine.isCustom, false);

    // Rematch all: every line, a Cable Master line never offered back to itself.
    const all = await rematchQuotationCables(row.id, null, people.eng1);
    assert.equal(all.lines.length, 3);
    assert.ok(all.lines.every((l) => !l.candidates.some((c) => c.source === 'CABLE_MASTER' && c.materialNumber === l.materialNumber)));
    const view = await getTechnicalOfficeQuotation(row.id, people.sales);
    assert.equal(view.lines.length, 3, 'Sales can still read the page');
  });

  it('an engineer gets their own VIP Custom Cables list (not the pool), and opens the build page of an inquiry', async () => {
    const inquiry = await quotation([{ description: 'VIP inquiry line' }]);
    const mine = await vipRequest({ assignedTo: people.eng1.id, description: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 ${stamp}`, inquiryId: inquiry.id });
    await vipRequest({ assignedTo: people.eng1.id, description: `Al/XLPE/PVC 0.6/1 kV 1x300 mm2 ${stamp}`, inquiryId: inquiry.id });
    const pool = await vipRequest({ assignedTo: null, description: `pool ${stamp}`, state: 'SUBMITTED_TO_TO' });
    const theirs = await vipRequest({ assignedTo: people.eng2.id, description: `other ${stamp}` });

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/custom-cable-requests', customCableRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/custom-cable-requests`;
    try {
      const sessionId = `s-${stamp}`;
      await getPrisma()!.userSession.create({
        data: { id: sessionId, userId: people.eng1.id!, refreshTokenHash: `${sessionId}-refresh`, expiresAt: new Date(Date.now() + 3600_000) },
      });
      const headers = { Authorization: `Bearer ${signTestToken({ ...people.eng1, sessionId })}`, 'Content-Type': 'application/json' };
      const res = await fetch(`${base}?stage=technical_office`, { headers });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { requests: Array<{ id: string }> };
      const ids = body.requests.map((r) => r.id);
      assert.ok(ids.includes(mine.id), 'their own request is listed');
      assert.ok(!ids.includes(pool.id), 'the unassigned pool is not');
      assert.ok(!ids.includes(theirs.id), "another engineer's request is not");

      const page = await fetch(`${base}/library/vip/${encodeURIComponent(inquiry.id)}`, { headers });
      assert.equal(page.status, 200);
      const group = (await page.json()) as { cables: Array<{ request: { id: string }; params: { sizeMm2?: number }; candidates: Array<{ materialNumber: string | null; matchPercent: number }> }> };
      assert.equal(group.cables.length, 2);
      const cable = group.cables.find((c) => c.request.id === mine.id)!;
      assert.equal(cable.params.sizeMm2, 240);
      assert.ok(cable.candidates.some((c) => c.materialNumber === material && c.matchPercent === 100));

      // A link to one request opens its whole inquiry.
      const viaRequest = await fetch(`${base}/library/vip/${encodeURIComponent(`request:${mine.id}`)}`, { headers });
      const viaBody = (await viaRequest.json()) as { key: string; cables: unknown[] };
      assert.equal(viaBody.key, inquiry.id);
      assert.equal(viaBody.cables.length, 2);

      const forbidden = await fetch(`${base}/library/vip/request:${theirs.id}`, { headers });
      assert.equal(forbidden.status, 404, "another engineer's request has no build page for this engineer");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }

    const direct = await getVipBuildGroup(`request:${pool.id}`, { ...people.eng1, roles: ['TECHNICAL_OFFICE_MANAGER'], role: 'TECHNICAL_OFFICE_MANAGER' });
    assert.equal(direct.cables.length, 1, 'a manager sees the pool request on its own build page');
    const prefill = await vipCablePrefill({ source: 'CABLE_MASTER', id: material }, people.eng1);
    assert.equal(prefill.prefill.materialNumber, '', 'a new customer-only cable gets its own number');
    assert.equal(prefill.prefill.outerDiameterMm, '52.4');
    assert.equal(prefill.prefill.attributes.armour, 'SWA');
  });

  it('a request without an inquiry line takes an uploaded design and shows it on its build page', async () => {
    const request = await vipRequest({ assignedTo: people.eng1.id, description: `Cu/XLPE/PVC 0.6/1 kV 4x25 mm2 ${stamp}` });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Material No.', 'C2 No.', 'Designation', 'Type', 'Status', 'Family', 'Cores', 'Outer Diameter mm', 'Weight kg/km'],
        [`DBM-${stamp}`, `C2-${stamp}`, 'Cu / XLPE / PVC 0.6/1 kV 4X25 mm2 IEC 60502-1', 'Cable', 'Valid', 'Power', 4, 24.6, 1420],
      ]),
      'Cables'
    );
    const bytes = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const result = await uploadSingleTicketWorkbook(request.id, Readable.from(bytes), 'design.xlsx', people.eng1);
    try {
      assert.equal(result.promotedDesignBoms.length, 1);
      assert.equal(result.linkedMatch?.designBomId, result.promotedDesignBoms[0].id);
      const bom = await getPrisma()!.designBom.findUniqueOrThrow({ where: { id: result.promotedDesignBoms[0].id } });
      assert.equal(bom.sourceInquiryLineId, null);
      const group = await getVipBuildGroup(`request:${request.id}`, people.eng1);
      assert.equal(group.cables[0].uploadedDesigns.length, 1);
      assert.equal(group.cables[0].uploadedDesigns[0].fileName, 'design.xlsx');
      const prefill = await vipCablePrefill({ source: 'C2_LIBRARY', id: bom.id }, people.eng1);
      assert.equal(prefill.prefill.materialNumber, `DBM-${stamp}`);
    } finally {
      const prisma = getPrisma()!;
      await prisma.designBom.deleteMany({ where: { importBatchId: result.batch.id } });
      await prisma.importBatch.deleteMany({ where: { id: result.batch.id } }).catch(() => undefined);
    }
  });
});
