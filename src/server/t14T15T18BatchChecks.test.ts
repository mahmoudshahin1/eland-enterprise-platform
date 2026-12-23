import assert from 'node:assert/strict';
import { promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import {
  buildCableSpecFromDesignBom,
  buildCableSpecFromInquiryLine,
  designBomToCustomCablePrefill,
  rankDesignBomCandidates,
} from '../domain/designBomCableMatch';
import { assertCanViewUploadedCables } from './inquiryCableMatchRepository';
import { processTicketWorkbookFile } from './ticketCableUploadService';
import type { RequestActor } from './auth';
import { notificationDepartment, notificationPaths, notificationRecordPath } from '../domain/notificationTargets';

const root = process.cwd();
const read = (rel: string) => readFileSync(joinPath(rel), 'utf8');
function joinPath(rel: string) {
  return path.join(root, rel);
}

describe('T14 & T17 — DesignBom CableSpec builder, similarity ranking, prefill, and BOM:VIEW RBAC', () => {
  it('buildCableSpecFromDesignBom extracts attributes from designation + BOM codes', () => {
    const spec = buildCableSpecFromDesignBom({
      id: 'dbom_1',
      materialNumber: '10099001',
      designation: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 IEC 60502-1',
      diameterMm: 22.4,
      weightKgKm: 1180,
      items: [
        { position: '10', rawMaterialCode: 'RM-CU-001', componentNo: 'RM-CU-001', layerPart: 'Conductor', elementCount: 4 },
        { position: '20', componentNo: 'RM-XLPE-01', layerPart: 'Insulation', elementCount: 1 },
      ],
    });
    assert.equal(spec.materialNumber, '10099001');
    assert.equal(spec.attributes.conductor, 'Cu');
    assert.equal(spec.attributes.insulation, 'XLPE');
    assert.equal(spec.attributes.armour, 'SWA');
    assert.equal(spec.attributes.sheath, 'LSHF');
    assert.equal(spec.attributes.voltage, '0.6/1 kV');
    assert.equal(spec.attributes.cores, '4');
    assert.equal(spec.attributes.conductorSize, '16');
    assert.deepEqual(spec.bomCodes, ['RM-CU-001', 'RM-XLPE-01']);
    assert.equal(spec.diameterMm, 22.4);
  });

  it('rankDesignBomCandidates scores with the cable library parameters (R13-9), requires matchedFields breakdown, and excludes REJECTED rows', () => {
    const target = buildCableSpecFromInquiryLine({
      cableDescription: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 IEC 60502-1',
      configurationPayload: { sheathColour: 'Black' },
      bomCodes: ['RM-CU-001', 'RM-XLPE-01'],
    });

    const closeMatch = {
      id: 'dbom_close',
      materialNumber: '10099001',
      designation: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 IEC 60502-1',
      status: 'ACTIVE',
      items: [
        { position: '10', rawMaterialCode: 'RM-CU-001', layerPart: 'Conductor' },
        { position: '20', rawMaterialCode: 'RM-XLPE-01', layerPart: 'Insulation' },
      ],
    };
    const weakMatch = {
      id: 'dbom_weak',
      materialNumber: '10099002',
      designation: 'Al / PVC / PVC 12/20 kV 3X150 mm2 BS 6622',
      status: 'ACTIVE',
      items: [{ position: '10', rawMaterialCode: 'RM-AL-9' }],
    };
    const rejectedMatch = {
      ...closeMatch,
      id: 'dbom_rejected',
      materialNumber: '10099099',
      status: 'REJECTED',
    };

    const ranked = rankDesignBomCandidates(target, [weakMatch, rejectedMatch, closeMatch]);
    assert.equal(ranked.some((r) => r.designBomId === 'dbom_rejected'), false);
    assert.equal(ranked[0]?.designBomId, 'dbom_close');
    assert.ok((ranked[0]?.matchScore ?? 0) > (ranked[1]?.matchScore ?? 0));
    assert.equal(ranked[0]?.matchedFields.score, ranked[0]?.matchScore);
    assert.ok(Array.isArray(ranked[0]?.matchedFields.rows) && ranked[0]!.matchedFields.rows.length > 0);
    assert.ok(ranked[0]!.matchedFields.agreed.includes('Voltage'));
    assert.ok(ranked[0]!.matchedFields.differed.includes('Sheath colour'));
  });

  it('T17: designBomToCustomCablePrefill prepares CustomCableBomForm attributes and BOM stages', () => {
    const prefill = designBomToCustomCablePrefill({
      id: 'dbom_1',
      materialNumber: '10099001',
      designation: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2',
      diameterMm: 22.5,
      weightKgKm: 1200,
      items: [
        { position: '10', rawMaterialCode: 'RM-CU-001', layerPart: 'Wire Stranding', elementCount: 4 },
        { position: '20', rawMaterialCode: 'RM-XLPE-01', layerPart: 'Insulation', elementCount: 1.5 },
        { position: '30', rawMaterialCode: 'RM-SWA-01', layerPart: 'Armour', elementCount: 1 },
      ],
    });
    assert.equal(prefill.materialNumber, '10099001');
    assert.equal(prefill.outerDiameterMm, '22.5');
    assert.equal(prefill.attributes.conductor, 'Cu');
    assert.deepEqual(
      prefill.bomLines.map((b) => [b.rawMaterialCode, b.stage]),
      [
        ['RM-CU-001', 'WIRE_DRAWING'],
        ['RM-XLPE-01', 'INSULATION'],
        ['RM-SWA-01', 'ARMOURING'],
      ]
    );
  });

  it('RBAC: Technical Office engineer with BOM:VIEW (and no masterData) can view uploaded cables; customers/sales denied', () => {
    const engineer: RequestActor = {
      id: 'eng-1',
      userType: 'internal',
      roles: ['TECHNICAL_OFFICE_ENGINEER'],
      permissionCodes: ['BOM:BOM_CONFLICT:VIEW', 'ENGINEERING:MAPPING:UPDATE'],
      permissions: { masterData: false, technicalOffice: true },
    };
    assert.doesNotThrow(() => assertCanViewUploadedCables(engineer));

    const sales: RequestActor = {
      id: 'sales-1',
      userType: 'internal',
      roles: ['SALES_REPRESENTATIVE'],
      permissionCodes: ['COMMERCIAL:INQUIRY:VIEW'],
    };
    assert.throws(() => assertCanViewUploadedCables(sales), /BOM:VIEW/);

    const customer: RequestActor = {
      id: 'cust-1',
      userType: 'customer',
      permissionCodes: ['CUSTOMER_PORTAL:INQUIRY:VIEW'],
    };
    assert.throws(() => assertCanViewUploadedCables(customer), /Customer users/);
  });
});

describe('T15 — Import Center batch promotion notification wiring', () => {
  it('importCenter/jobs.ts notifies TECHNICAL_OFFICE via C2_BATCH_PROMOTED when COMPLETED', () => {
    const jobs = read('src/server/importCenter/jobs.ts');
    assert.match(jobs, /notifyWorkflowTransition\('C2_BATCH_PROMOTED'/);
    assert.match(read('src/domain/notificationCenter.ts'), /'C2_BATCH_PROMOTED'/);
    // The bell routes it to the Technical Office (notificationTargets.ts holds the routing since WP-E).
    assert.match(read('src/domain/notificationTargets.ts'), /C2_BATCH_PROMOTED: 'technical_office'/);
    assert.equal(notificationDepartment('C2_BATCH_PROMOTED'), 'technical_office');
    assert.equal(
      notificationRecordPath({ eventCode: 'C2_BATCH_PROMOTED', entityType: 'ImportBatch', entityId: 'B-1' }, 'internal'),
      notificationPaths.vipCables()
    );
  });
});

describe('T18 — Single-ticket upload Import Center pipeline reuse and D-B maker-checker bypass', () => {
  it('reuses discovery, sheetTypeDetector, columnMatcher, and validation against a real .xlsx workbook without maker-checker gate', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 't18-ticket-'));
    const filePath = path.join(tmpDir, 'single-cable.xlsx');
    try {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Material No.', 'C2 No.', 'Designation', 'Type', 'Status', 'Family', 'Cores', 'Outer Diameter mm', 'Weight kg/km'],
        ['10088123', 'C2-88123', 'Cu / XLPE / PVC 0.6/1 kV 4X25 mm2 IEC 60502-1', 'Cable', 'Valid', 'Power', 4, 24.6, 1420],
      ]);
      XLSX.utils.book_append_sheet(wb, ws, 'Cables');
      await fs.writeFile(filePath, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer);

      const staged = await processTicketWorkbookFile({ path: filePath, kind: 'xlsx' });
      assert.equal(staged.length, 1);
      assert.equal(staged[0].dataType, 'c2_cable');
      assert.equal(staged[0].rows.length, 1);
      assert.equal(staged[0].rows[0].status, 'VALID');
      assert.equal(staged[0].rows[0].normalized.materialNumber, '10088123');
      assert.equal(staged[0].rows[0].normalized.cores, '4');
      assert.equal(staged[0].rows[0].normalized.diameter, '24.6');
      // D1 guard: itemCode / customerCode are never auto-invented by columnMatcher or ticket upload
      assert.equal(staged[0].rows[0].normalized.itemCode, undefined);
      assert.equal(staged[0].rows[0].normalized.customerCode, undefined);

      // Also verify direct Import Center streaming path via CSV
      const csvPath = path.join(tmpDir, 'single-cable.csv');
      await fs.writeFile(
        csvPath,
        'Material No.,C2 No.,Designation,Type,Status,Cores,Outer Diameter mm,Weight kg/km\n10088124,C2-88124,Cu / XLPE / LSHF 0.6/1 kV 4X16 mm2,Cable,Valid,4,21.5,1120\n'
      );
      const csvStaged = await processTicketWorkbookFile({ path: csvPath, kind: 'csv' });
      assert.equal(csvStaged.length, 1);
      assert.equal(csvStaged[0].dataType, 'c2_cable');
      assert.equal(csvStaged[0].rows[0].normalized.materialNumber, '10088124');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }

    const svc = read('src/server/ticketCableUploadService.ts');
    assert.doesNotMatch(svc, /\b(submitBatch|approveBatch)\s*\(/);
    assert.match(svc, /bypassedImportMakerChecker:\s*true/);
    assert.match(svc, /sourceInquiryLineId:\s*request\.inquiryLineId/);
  });

  it('mounts /design-boms before /:id, /:id/ticket-upload before /:id/:action, and syncs TO reject -> DesignBom REJECTED', () => {
    const routes = read('src/server/customCableRequestRoutes.ts');
    const designBomsIdx = routes.indexOf("customCableRouter.get('/design-boms'");
    const getByIdIdx = routes.indexOf("customCableRouter.get('/:id',");
    assert.ok(designBomsIdx >= 0 && getByIdIdx > designBomsIdx, '/design-boms must precede /:id');

    const uploadIdx = routes.indexOf("customCableRouter.post('/:id/ticket-upload'");
    const actionIdx = routes.indexOf("customCableRouter.post('/:id/:action'");
    assert.ok(uploadIdx >= 0 && actionIdx > uploadIdx, '/:id/ticket-upload must precede /:id/:action');

    const repo = read('src/server/customCableRequestRepository.ts');
    assert.match(repo, /action === 'reject' && row\.inquiryLineId[\s\S]{0,300}status:\s*'REJECTED'/);
  });
});
