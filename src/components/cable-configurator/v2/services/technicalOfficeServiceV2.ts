import * as XLSX from 'xlsx';
import {
  TechnicalCableRequest,
  TechnicalRequestStatus,
  SelectionStateV2,
  ExcelPreImportSummary,
  ExcelRowValidationResult,
} from '../types';
import { MasterCableCatalogItem } from '../../../../types';
import { getStoredCableCatalog } from '../../../../services/cableCatalogService';
import { createCableViaApi, loadAuthoritativeCableCatalog, persistCableCatalogRowsViaApi } from '../../../../services/masterDataApiService';
import {
  approveTechnicalOfficeRequestViaApi,
  updateTechnicalOfficeRequestStatusViaApi,
} from '../../../../services/technicalOfficeApiService';
import {
  isTcrCableMasterPublishEnabled,
  TCR_CABLE_MASTER_PUBLISH_DISABLED_MESSAGE,
} from '../../../../domain/tcrCableMasterPublishPolicy';
import { describeCableConstruction } from '../../../../domain/cableParameterRules';
import { validateCableConfigurationV2 } from './iecPrototypeValidationV2';

// -------------------------------------------------------------------
// TCR REPOSITORY — PostgreSQL via /api/technical-office (no localStorage)
// -------------------------------------------------------------------

/**
 * Updates status of a TCR; the server writes the audit event.
 * Approval is not allowed here — use approveTechnicalCableRequest.
 */
export async function updateTechnicalRequestStatus(
  requestId: string,
  newStatus: TechnicalRequestStatus,
  comments: string | undefined,
  assignedToUserId: string | undefined,
  jwtToken?: string | null
): Promise<TechnicalCableRequest> {
  return updateTechnicalOfficeRequestStatusViaApi(jwtToken, requestId, {
    status: newStatus,
    comments,
    assignedToUserId,
  });
}

/**
 * Technical Office approves a TCR. TEST PHASE: recorded on the request only,
 * nothing is written to Cable Master.
 */
export async function approveTechnicalCableRequest(
  requestId: string,
  comments: string | undefined,
  jwtToken?: string | null
): Promise<TechnicalCableRequest> {
  return approveTechnicalOfficeRequestViaApi(jwtToken, requestId, { comments });
}

/**
 * Technical Office Approves & Publishes a New Cable into Cable Master (PostgreSQL-authoritative).
 *
 * GUARDED: disabled while TCR_CABLE_MASTER_PUBLISH_ENABLED is false (test phase).
 * Kept for the moment approved cables become real Cable Master records.
 */
export async function approveAndPublishNewCableToMaster(
  request: TechnicalCableRequest,
  materialNumberAssigned: string,
  itemCodeAssigned: string,
  jwtToken?: string | null
): Promise<{ ok: true; masterItem: MasterCableCatalogItem } | { ok: false; error: string }> {
  if (!isTcrCableMasterPublishEnabled()) {
    return { ok: false, error: TCR_CABLE_MASTER_PUBLISH_DISABLED_MESSAGE };
  }

  const sel = request.selections;

  const condSizeNum = sel.conductorSize
    ? parseFloat(sel.conductorSize.toString().replace(/[^\d.]/g, '')) || 120
    : 120;
  const coresNum = sel.coresCount || (sel.cores ? parseInt(sel.cores, 10) : 1) || 1;

  const newMasterItem: MasterCableCatalogItem = {
    id: `master-${materialNumberAssigned}-${Date.now()}`,
    cableCode: materialNumberAssigned,
    itemCode: itemCodeAssigned,
    code: materialNumberAssigned,
    customerCode: request.customerCode || 'Standard',
    description: request.generatedDescription,
    voltageClass: (sel.voltageClass as any) || 'MV',
    conductor: sel.conductorMaterial === 'AL' ? 'Aluminum' : 'Copper',
    cores: `${coresNum} Core`,
    crossSectionMm2: condSizeNum,
    outerDiameterMm: request.estimatedDiameterMm ?? 0,
    approxWeightKgKm: request.estimatedWeightKgKm ?? 0,
    standardPriceUsdPerM: 0,
    priceConfigured: false,
    status: 'ACTIVE',
  };

  // STANDING RULE: Cable Master is strictly READ-ONLY.
  // Custom cables approved by Technical Office stay exclusively in ApprovedCustomCable registry.
  try {
    const res = await fetch(`/api/technical-office/requests/${encodeURIComponent(request.id)}/approve-custom`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(jwtToken ? { Authorization: `Bearer ${jwtToken}` } : {}),
      },
      body: JSON.stringify({
        advarisCode: materialNumberAssigned,
        itemCode: itemCodeAssigned,
        description: request.generatedDescription,
        outerDiameter: request.estimatedDiameterMm,
        weightKgKm: request.estimatedWeightKgKm,
        designParameters: request.selections,
        bomStructure: request.bomLines,
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      console.warn('API approve-custom response not ok:', errData);
    }
  } catch (err) {
    console.warn('Custom cable approval API call failed, falling back to local TCR state only:', err);
  }

  const author = 'Technical Office';
  try {
    await updateTechnicalOfficeRequestStatusViaApi(jwtToken, request.id, {
      status: 'Released',
      comments: `Approved and coded in Advaris as Material #${materialNumberAssigned} (Stored in ApprovedCustomCable registry)`,
    });
  } catch {
    updateTechnicalRequestStatus(
      request.id,
      'Released',
      author,
      `Approved and coded in Advaris as Material #${materialNumberAssigned} (Stored in ApprovedCustomCable registry)`,
      {
        erpMaterialNumber: materialNumberAssigned,
        approvalDate: new Date().toISOString().split('T')[0],
        approvedBy: author,
      }
    );
  }

  return {
    ok: true,
    masterItem: {
      id: `custom-${materialNumberAssigned}`,
      itemCode: itemCodeAssigned,
      cableCode: materialNumberAssigned,
      customerCode: request.customerCode || 'CUSTOM',
      code: `${request.customerCode || 'CUSTOM'} ${materialNumberAssigned}`,
      description: request.generatedDescription,
      family: request.selections.family || 'LV',
      voltageClass: (request.selections.voltageClass as any) || 'LV',
      voltage: request.selections.voltage || '0.6/1 kV',
      conductorMaterial: (request.selections.conductorMaterial as any) || 'CU',
      conductorClass: request.selections.conductorClass || 'Class 2',
      cores: `${coresNum} Core`,
      crossSectionMm2: condSizeNum,
      outerDiameterMm: request.estimatedDiameterMm ?? 0,
      approxWeightKgKm: request.estimatedWeightKgKm ?? 0,
      standardPriceUsdPerM: 0,
      priceConfigured: false,
      status: 'ACTIVE',
    },
  };
}

// -------------------------------------------------------------------
// EXCEL TEMPLATE METHOD B (DOWNLOAD & PRE-IMPORT VALIDATION)
// -------------------------------------------------------------------
export const EXCEL_TEMPLATE_COLUMNS_V2 = [
  'Customer Code',
  'Item Code',
  'Material Number',
  'Cable Family',
  'Voltage Class',
  'Voltage',
  'Standard',
  'Conductor Material',
  'Conductor Class',
  'Conductor Size',
  'Conductor Water Tight',
  'Core Count',
  'Core 1 Color',
  'Core 2 Color',
  'Core 3 Color',
  'Core 4 Color',
  'Core 5 Color',
  'Core 6 Color',
  'Core 7 Color',
  'Core 8 Color',
  'Insulation',
  'Insulation Color',
  'Outer Semi-Conductor',
  'Screen Type',
  'Screen Material',
  'Screen CSA',
  'Screen Water Tight',
  'Armour Type',
  'Armour Material',
  'Armour CSA',
  'Armour Water Tight',
  'Sheathing',
  'Sheathing Color',
  'Special Additives',
  'Semi Conduct',
  'Graphite',
  'CPR',
  'CPR Class',
  'EDR',
  'Cable Diameter',
  'Cable Weight',
  'Cable Description',
  'Applicable Standard',
  'Technical Notes',
  'Approved Status',
];

export const EXCEL_SAMPLE_ROWS_V2 = [
  {
    'Customer Code': 'N2XS2Y',
    'Item Code': 'ICO171X201C0UY3',
    'Material Number': '10009557',
    'Cable Family': 'UGC',
    'Voltage Class': 'MV',
    'Voltage': '6/10 kV',
    'Standard': 'IEC 60502-2',
    'Conductor Material': 'CU',
    'Conductor Class': 'Class 2 — Stranded',
    'Conductor Size': '120',
    'Conductor Water Tight': 'No',
    'Core Count': 1,
    'Core 1 Color': 'Black',
    'Core 2 Color': '',
    'Core 3 Color': '',
    'Core 4 Color': '',
    'Core 5 Color': '',
    'Core 6 Color': '',
    'Core 7 Color': '',
    'Core 8 Color': '',
    'Insulation': 'XLPE',
    'Insulation Color': 'Natural',
    'Outer Semi-Conductor': 'Strippable',
    'Screen Type': 'Copper Wire',
    'Screen Material': 'Copper',
    'Screen CSA': '16',
    'Screen Water Tight': 'No',
    'Armour Type': 'No Armour',
    'Armour Material': 'N/A',
    'Armour CSA': 'None',
    'Armour Water Tight': 'No',
    'Sheathing': 'MDPE',
    'Sheathing Color': 'Black',
    'Special Additives': 'UV Resistant',
    'Semi Conduct': 'No',
    'Graphite': 'No',
    'CPR': 'No',
    'CPR Class': '',
    'EDR': 'No',
    'Cable Diameter': 31.5,
    'Cable Weight': 1950,
    'Cable Description': 'Cu / XLPE / MDPE 6/10 kV CWs 1X120/16 mm2 RMC IEC 60502-2',
    'Applicable Standard': 'IEC 60502-2',
    'Technical Notes': 'Standard approved utility specification',
    'Approved Status': 'Released',
  },
  {
    'Customer Code': 'NA2XS(F)2Y',
    'Item Code': 'ICO181X201C0UY4',
    'Material Number': '10010190',
    'Cable Family': 'UGC',
    'Voltage Class': 'MV',
    'Voltage': '12/20 kV',
    'Standard': 'IEC 60502-2',
    'Conductor Material': 'AL',
    'Conductor Class': 'Class 2 — Stranded',
    'Conductor Size': '120',
    'Conductor Water Tight': 'No',
    'Core Count': 1,
    'Core 1 Color': 'Black',
    'Core 2 Color': '',
    'Core 3 Color': '',
    'Core 4 Color': '',
    'Core 5 Color': '',
    'Core 6 Color': '',
    'Core 7 Color': '',
    'Core 8 Color': '',
    'Insulation': 'XLPE',
    'Insulation Color': 'Natural',
    'Outer Semi-Conductor': 'Strippable',
    'Screen Type': 'Copper Wire',
    'Screen Material': 'Copper',
    'Screen CSA': '16',
    'Screen Water Tight': 'Yes',
    'Armour Type': 'No Armour',
    'Armour Material': 'N/A',
    'Armour CSA': 'None',
    'Armour Water Tight': 'No',
    'Sheathing': 'MDPE',
    'Sheathing Color': 'Black',
    'Special Additives': 'Water Blocking',
    'Semi Conduct': 'No',
    'Graphite': 'No',
    'CPR': 'No',
    'CPR Class': '',
    'EDR': 'No',
    'Cable Diameter': 35.8,
    'Cable Weight': 1480,
    'Cable Description': 'Al / XLPE / MDPE 12/20 kV CWs 1X120/16 mm2 WBT IEC 60502-2',
    'Applicable Standard': 'IEC 60502-2',
    'Technical Notes': 'Water-blocked aluminium core specification',
    'Approved Status': 'Released',
  },
];

export function downloadCableMasterExcelTemplateV2(): void {
  const ws = XLSX.utils.json_to_sheet(EXCEL_SAMPLE_ROWS_V2, {
    header: EXCEL_TEMPLATE_COLUMNS_V2,
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Cable Master V2 Template');

  XLSX.writeFile(wb, 'Energya_Cable_Master_Engineering_Template.xlsx');
}

/**
 * Pre-Import Validation for uploaded Excel files (Method B)
 */
export function preValidateExcelRowsV2(rawRows: any[]): ExcelPreImportSummary {
  const existingCatalog = getStoredCableCatalog();
  const existingMaterialNumbers = new Set(existingCatalog.map((c) => c.cableCode?.trim().toLowerCase()));

  const rowResults: ExcelRowValidationResult[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  let existingCount = 0;
  let newCount = 0;

  const seenRowsInFile = new Set<string>();

  rawRows.forEach((row, index) => {
    const rowNum = index + 2; // Excel 1-based index with header
    const matNum = (row['Material Number'] || row['Cable Material Number'] || '').toString().trim();
    const itemCode = (row['Item Code'] || '').toString().trim();
    const custCode = (row['Customer Code'] || 'Standard').toString().trim();
    const family = (row['Cable Family'] || 'UGC').toString().trim();
    const volt = (row['Voltage'] || '6/10 kV').toString().trim();
    const condMat = (row['Conductor Material'] || 'CU').toString().trim().toUpperCase().startsWith('A') ? 'AL' : 'CU';
    const condSize = (row['Conductor Size'] || '120').toString().trim();
    const coreCount = parseInt((row['Core Count'] || '1').toString().trim(), 10) || 1;
    const insul = (row['Insulation'] || 'XLPE').toString().trim();
    const outerSemiCon = (row['Outer Semi-Conductor'] || 'N/A').toString().trim();
    const screenType = (row['Screen Type'] || 'No Screen').toString().trim();
    const screenCSA = (row['Screen CSA'] || 'None').toString().trim();
    const armourType = (row['Armour Type'] || 'No Armour').toString().trim();
    const armourCSA = (row['Armour CSA'] || 'None').toString().trim();
    const sheathing = (row['Sheathing'] || 'MDPE').toString().trim();
    const sheathingColor = (row['Sheathing Color'] || 'Black').toString().trim();
    const cpr = (row['CPR'] || 'No').toString().trim();
    const cprClass = (row['CPR Class'] || '').toString().trim();

    const errors: string[] = [];
    const suggestions: string[] = [];

    // Check duplicate in file
    const uniqueKey = `${matNum}|${itemCode}|${volt}|${condSize}|${coreCount}`;
    if (seenRowsInFile.has(uniqueKey)) {
      errors.push(`Duplicate row in upload file for ${matNum || itemCode}`);
      suggestions.push('Remove duplicate row before importing');
      duplicateCount++;
    } else {
      seenRowsInFile.add(uniqueKey);
    }

    // Check if already in Cable Master
    const isExisting = matNum ? existingMaterialNumbers.has(matNum.toLowerCase()) : false;
    if (isExisting) {
      existingCount++;
    } else {
      newCount++;
    }

    // Build selections representation to run engineering validator
    const coreColors: Record<number, string> = {};
    for (let c = 1; c <= Math.min(coreCount, 8); c++) {
      const colVal = (row[`Core ${c} Color`] || '').toString().trim();
      coreColors[c] = colVal || (c === 1 ? 'Black' : c === 2 ? 'Blue' : c === 3 ? 'Brown' : 'Grey');
    }

    const selections: SelectionStateV2 = {
      selectionMode: 'TECHNICAL',
      customerCode: custCode,
      family,
      voltage: volt,
      conductorMaterial: condMat as any,
      conductorSize: `${condSize} mm²`,
      cores: `${coreCount} Core`,
      coresCount: coreCount,
      coreColors,
      insulation: insul,
      outerSemiConductor: outerSemiCon,
      screenType,
      screenCSA: screenCSA ? `${screenCSA} mm²` : 'None',
      armour: armourType,
      armourCSA: armourCSA || 'None',
      sheathing,
      sheathingColor,
      cpr: (cpr.toLowerCase().startsWith('y') ? 'Yes' : 'No') as any,
      cprClass,
    };

    // Run technical validation engine
    const valResult = validateCableConfigurationV2(selections);
    if (!valResult.isValid) {
      valResult.errors.forEach((err) => {
        errors.push(err.message);
        if (err.field === 'insulation') suggestions.push('Change insulation to XLPE or EPR for high voltage');
        else if (err.field === 'outerSemiConductor') suggestions.push('Set Outer Semi-Conductor to Strippable or Non-Strippable');
        else if (err.field === 'cprClass') suggestions.push('Provide CPR Class (e.g. Cca, B2ca)');
        else if (err.field === 'screenType') suggestions.push('Add metallic screening for MV/HV voltage class');
        else suggestions.push('Review parameter according to IEC standards');
      });
    }

    const isValid = errors.length === 0;
    if (isValid) {
      validCount++;
    } else {
      invalidCount++;
    }

    const desc = row['Cable Description'] || describeCableConstruction(selections);
    const diam = parseFloat(row['Cable Diameter']) || 0;
    const wt = parseFloat(row['Cable Weight']) || 0;

    rowResults.push({
      rowNumber: rowNum,
      materialNumber: matNum || `TC-NEW-${rowNum}`,
      itemCode,
      customerCode: custCode,
      description: desc,
      isValid,
      isExisting,
      errors,
      suggestedCorrections: suggestions,
      parsedRecord: {
        raw: {} as any,
        id: `upl-${rowNum}`,
        materialNumber: matNum || `TC-NEW-${rowNum}`,
        itemCode: itemCode || `ICO-NEW-${rowNum}`,
        customerCode: custCode,
        description: desc,
        family,
        voltageClass: volt.includes('0.6/1') ? 'LV' : volt.includes('110') ? 'HV' : 'MV',
        voltage: volt,
        standard: row['Standard'] || 'IEC 60502-2',
        conductorMaterial: condMat === 'AL' ? 'Aluminum' : 'Copper',
        conductorClass: row['Conductor Class'] || 'Class 2 — Stranded',
        conductorConstruction: 'Stranded Compact',
        conductorSize: `${condSize} mm²`,
        conductorSizeNum: parseFloat(condSize) || 120,
        conductorWaterTight: 'No',
        cores: `${coreCount} Core`,
        coresCount: coreCount,
        coreColors: Object.values(coreColors),
        coreIdentification: 'HD 308 S2',
        coreConstruction: 'Circular Compact',
        insulation: insul,
        insulationColor: 'Natural',
        insulationThicknessMm: 3.4,
        outerSemiConductor: outerSemiCon,
        outerSemiConductorType: outerSemiCon,
        screenType,
        screenMaterial: 'Copper',
        screenCSA: screenCSA ? `${screenCSA} mm²` : 'None',
        screenWaterTight: 'No',
        screenConstruction: screenType,
        fillerBinder: 'PP',
        bedding: 'None',
        armour: armourType,
        armourMaterial: armourType.includes('Steel') ? 'Steel' : 'None',
        armourCSA: armourCSA || 'None',
        armourWaterTight: 'No',
        innerSheath: 'None',
        sheathing,
        sheathingColor,
        specialAdditives: [],
        semiConduct: 'No',
        graphite: 'No',
        cpr: (cpr.toLowerCase().startsWith('y') ? 'Yes' : 'No') as any,
        cprClass,
        edr: 'No',
        outerDiameterMm: diam,
        approxWeightKgKm: wt,
        minBendingRadiusMm: diam * 15,
        operatingTempC: '90°C',
        shortCircuitRatingKa: '15 kA',
        approvedStatus: 'Released',
      },
    });
  });

  return {
    totalRows: rawRows.length,
    validRows: validCount,
    invalidRows: invalidCount,
    duplicateRows: duplicateCount,
    existingCableRows: existingCount,
    newCableRows: newCount,
    rowResults,
  };
}

/**
 * Imports valid rows into Cable Master via PostgreSQL API (LS mirror after PG success only).
 */
export async function importValidRowsToCableMaster(
  validRowResults: ExcelRowValidationResult[],
  jwtToken?: string | null
): Promise<{ ok: true; importedCount: number } | { ok: false; error: string; importedCount: number }> {
  const currentCatalog = getStoredCableCatalog();
  const existingMaterialNumbers = new Set(
    currentCatalog.map((c) => c.cableCode?.trim().toLowerCase()).filter(Boolean) as string[]
  );
  const items: MasterCableCatalogItem[] = [];

  validRowResults.forEach((res) => {
    if (!res.isValid || !res.parsedRecord) return;
    const r = res.parsedRecord;

    items.push({
      id: `imp-${r.materialNumber}-${Date.now()}`,
      cableCode: r.materialNumber,
      itemCode: r.itemCode,
      code: r.materialNumber,
      customerCode: r.customerCode || 'Standard',
      description: r.description,
      voltageClass: (r.voltageClass as any) || 'MV',
      conductor: r.conductorMaterial === 'AL' ? 'Aluminum' : 'Copper',
      cores: r.cores,
      crossSectionMm2: r.conductorSizeNum,
      outerDiameterMm: r.outerDiameterMm,
      approxWeightKgKm: r.approxWeightKgKm,
      standardPriceUsdPerM: Math.round((r.conductorSizeNum * 0.12 + 15) * 100) / 100,
      status: 'ACTIVE',
    });
  });

  if (items.length === 0) {
    return { ok: false, error: 'No valid rows to import.', importedCount: 0 };
  }

  const result = await persistCableCatalogRowsViaApi(items, jwtToken, { existingMaterialNumbers });
  if (!result.ok) {
    return {
      ok: false,
      error: result.errors[0] || 'PostgreSQL import failed.',
      importedCount: result.created + result.updated,
    };
  }

  return { ok: true, importedCount: result.created + result.updated };
}
