/**
 * One-file cable workbook (import and export) for Technical Office custom cables (pure).
 *
 * No Advaris export exists in the project, so the sheets follow the factory formats that do:
 * - "Cable List" and "Cable Materials" from `Energya Cable Master Data.xlsx`;
 * - the parameter columns of `Cables Parameters_1.xlsx`.
 * Sheets are recognised by their headers, not their names, so a renamed or reordered export still reads.
 * Columns the system has no field for are kept in `parameters`, so nothing in the file is dropped.
 */

export interface WorkbookSheet {
  name: string;
  /** Row 0 is the header row. */
  rows: unknown[][];
}

export const CABLE_ATTRIBUTE_KEYS = [
  'family',
  'voltage',
  'standard',
  'conductor',
  'conductorSize',
  'cores',
  'coreColour',
  'insulation',
  'screen',
  'armour',
  'sheath',
  'sheathColour',
] as const;
export type CableAttributeKey = (typeof CABLE_ATTRIBUTE_KEYS)[number];
export type CableAttributes = Partial<Record<CableAttributeKey, string>>;

/** Export header of each attribute, as written in `Cables Parameters_1.xlsx`. */
export const CABLE_ATTRIBUTE_HEADERS: Record<CableAttributeKey, string> = {
  family: 'Family',
  voltage: 'Voltage',
  standard: 'Standard',
  conductor: 'Conductor Type',
  conductorSize: 'Cross section area (mm2)',
  cores: 'Nb.Cores',
  coreColour: 'Core Colors',
  insulation: 'Insulation',
  screen: 'Screen Type',
  armour: 'Armour type',
  sheath: 'Sheath',
  sheathColour: 'Sheath Color',
};

export interface CableWorkbookBomLine {
  rawMaterialCode: string;
  consumption: number;
  uom: string;
  stage: string;
  /** Written by the export only when the lines come from several BOM versions; the importer does not read it. */
  bomVersion?: number;
}

export interface CableWorkbookCable {
  materialNumber: string;
  description: string;
  itemCode: string;
  specificationCode: string;
  outerDiameterMm: number | null;
  weightKgKm: number | null;
  attributes: CableAttributes;
  /** Other columns of the file, by their original header. */
  parameters: Record<string, string>;
  bomLines: CableWorkbookBomLine[];
  warnings: string[];
}

export interface CableWorkbookResult {
  cables: CableWorkbookCable[];
  errors: string[];
}

const norm = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (value: unknown) => String(value ?? '').trim();

const MATERIAL_HEADERS = ['cablematerialnumber', 'materialnumber', 'materialno', 'matno'];
const RAW_MATERIAL_HEADERS = ['rawmaterial', 'rawmaterialcode'];

type CoreField = 'description' | 'itemCode' | 'specificationCode' | 'outerDiameterMm' | 'weightKgKm';
const CORE_HEADERS: Record<CoreField, string[]> = {
  description: ['cabledesc', 'cabledescription', 'description'],
  itemCode: ['itemcode'],
  specificationCode: ['specificationcode', 'customercode', 'designationcode'],
  outerDiameterMm: ['cablediameter', 'outerdiameter', 'diameter', 'outerdiametermm'],
  weightKgKm: ['totalcableweight', 'cableweight', 'weightkgkm', 'totalweight'],
};

const ATTRIBUTE_ALIASES: Record<CableAttributeKey, string[]> = {
  family: ['family', 'cablefamily'],
  voltage: ['voltage'],
  standard: ['standard', 'applicablestandard'],
  conductor: ['conductortype', 'conductormaterial', 'conductor'],
  conductorSize: ['crosssectionareamm2', 'conductorsize'],
  cores: ['nbcores', 'corecount', 'cores', 'noofcores'],
  coreColour: ['corecolors', 'corecolour', 'corecolours'],
  insulation: ['insulation'],
  screen: ['screentype', 'screen'],
  armour: ['armourtype', 'armour'],
  sheath: ['sheath', 'sheathing'],
  sheathColour: ['sheathcolor', 'sheathcolour', 'sheathingcolor', 'sheathingcolour'],
};

const BOM_UOMS: Record<string, string> = { kg: 'kg', m: 'm', m2: 'm2', pcs: 'pcs', pc: 'pcs' };

function numberOrNull(value: unknown): number | null {
  const raw = text(value).replace(/,/g, '');
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function emptyCable(materialNumber: string): CableWorkbookCable {
  return {
    materialNumber,
    description: '',
    itemCode: '',
    specificationCode: '',
    outerDiameterMm: null,
    weightKgKm: null,
    attributes: {},
    parameters: {},
    bomLines: [],
    warnings: [],
  };
}

const indexOfAny = (headers: string[], aliases: string[]) => {
  for (const alias of aliases) {
    const at = headers.indexOf(alias);
    if (at >= 0) return at;
  }
  return -1;
};

export function parseCableWorkbook(sheets: readonly WorkbookSheet[]): CableWorkbookResult {
  const byMaterial = new Map<string, CableWorkbookCable>();
  const errors: string[] = [];
  let recognised = 0;
  const cableOf = (materialNumber: string) => {
    let cable = byMaterial.get(materialNumber);
    if (!cable) {
      cable = emptyCable(materialNumber);
      byMaterial.set(materialNumber, cable);
    }
    return cable;
  };

  for (const sheet of sheets) {
    const headerRow = sheet.rows[0] ?? [];
    const headers = headerRow.map(norm);
    const materialAt = indexOfAny(headers, MATERIAL_HEADERS);
    if (materialAt < 0) continue;
    recognised += 1;
    const rawAt = indexOfAny(headers, RAW_MATERIAL_HEADERS);

    if (rawAt >= 0) {
      const quantityAt = indexOfAny(headers, ['weight', 'quantity', 'qty', 'consumption']);
      const unitAt = indexOfAny(headers, ['unitkm', 'unit', 'uom']);
      const stageAt = indexOfAny(headers, ['processstage', 'stage']);
      if (quantityAt < 0 || unitAt < 0) {
        errors.push(`Sheet "${sheet.name}": a BOM sheet needs a quantity column and a unit column.`);
        continue;
      }
      sheet.rows.slice(1).forEach((row, i) => {
        const materialNumber = text(row[materialAt]);
        const code = text(row[rawAt]);
        if (!materialNumber && !code) return;
        if (!materialNumber || !code) {
          errors.push(`Sheet "${sheet.name}" row ${i + 2}: material number and raw material code are both required.`);
          return;
        }
        const cable = cableOf(materialNumber);
        const consumption = numberOrNull(row[quantityAt]);
        const rawUnit = text(row[unitAt]);
        const uom = BOM_UOMS[norm(rawUnit)] ?? rawUnit.toLowerCase();
        const stage = (stageAt >= 0 && text(row[stageAt]).toUpperCase()) || 'OTHER';
        if (consumption === null || consumption <= 0) cable.warnings.push(`BOM ${code}: quantity must be greater than 0.`);
        if (!BOM_UOMS[norm(rawUnit)]) cable.warnings.push(`BOM ${code}: unit "${rawUnit}" is not recognised.`);
        if (cable.bomLines.some((l) => l.rawMaterialCode.toUpperCase() === code.toUpperCase() && l.stage === stage)) {
          cable.warnings.push(`BOM ${code} appears more than once in stage ${stage}. Set a different stage or remove a line.`);
        }
        cable.bomLines.push({ rawMaterialCode: code, consumption: consumption ?? 0, uom, stage });
      });
      continue;
    }

    const core = Object.fromEntries(
      (Object.keys(CORE_HEADERS) as CoreField[]).map((field) => [field, indexOfAny(headers, CORE_HEADERS[field])])
    ) as Record<CoreField, number>;
    const attributeAt = CABLE_ATTRIBUTE_KEYS.map((key) => [key, indexOfAny(headers, ATTRIBUTE_ALIASES[key])] as const);
    const used = new Set<number>([materialAt, ...Object.values(core), ...attributeAt.map(([, at]) => at)]);

    for (const row of sheet.rows.slice(1)) {
      const materialNumber = text(row[materialAt]);
      if (!materialNumber) continue;
      const cable = cableOf(materialNumber);
      if (core.description >= 0 && text(row[core.description])) cable.description = text(row[core.description]);
      if (core.itemCode >= 0 && text(row[core.itemCode])) cable.itemCode = text(row[core.itemCode]);
      if (core.specificationCode >= 0 && text(row[core.specificationCode])) cable.specificationCode = text(row[core.specificationCode]);
      if (core.outerDiameterMm >= 0) cable.outerDiameterMm = numberOrNull(row[core.outerDiameterMm]) ?? cable.outerDiameterMm;
      if (core.weightKgKm >= 0) cable.weightKgKm = numberOrNull(row[core.weightKgKm]) ?? cable.weightKgKm;
      for (const [key, at] of attributeAt) {
        if (at >= 0 && text(row[at])) cable.attributes[key] = text(row[at]);
      }
      headerRow.forEach((header, at) => {
        const label = text(header);
        if (label && !used.has(at) && text(row[at])) cable.parameters[label] = text(row[at]);
      });
    }
  }

  if (recognised === 0) errors.push('No sheet has a material number column, so nothing could be read.');

  const cables = [...byMaterial.values()];
  for (const cable of cables) {
    if (!cable.description) cable.warnings.push('Cable description is missing.');
    if (!(Number(cable.outerDiameterMm) > 0)) cable.warnings.push('Outer diameter is missing.');
    if (!(Number(cable.weightKgKm) > 0)) cable.warnings.push('Cable weight is missing.');
    if (cable.bomLines.length === 0) cable.warnings.push('No BOM lines were found for this cable.');
  }
  return { cables, errors };
}

/** The sheet that holds the bill of materials. */
export const CABLE_WORKBOOK_BOM_SHEET = 'Cable Materials';

/** Builds the same sheets the importer reads, so an exported file imports back unchanged. */
export function buildCableWorkbook(cable: Omit<CableWorkbookCable, 'warnings'>): WorkbookSheet[] {
  const parameterLabels = Object.keys(cable.parameters);
  const severalVersions = new Set(cable.bomLines.map((l) => l.bomVersion).filter((v) => v !== undefined)).size > 1;
  return [
    {
      name: 'Cable List',
      rows: [
        ['Specification Code', 'Item Code', 'Cable Material Number', 'Cable Desc', 'Total Cable Weight', 'Cable Diameter'],
        [cable.specificationCode, cable.itemCode, cable.materialNumber, cable.description, cable.weightKgKm ?? '', cable.outerDiameterMm ?? ''],
      ],
    },
    {
      name: CABLE_WORKBOOK_BOM_SHEET,
      rows: [
        ['Cable Material Number', 'Raw Material', 'Weight', 'Unit/Km', 'Process Stage', ...(severalVersions ? ['BOM Version'] : [])],
        ...cable.bomLines.map((l) => [cable.materialNumber, l.rawMaterialCode, l.consumption, l.uom, l.stage, ...(severalVersions ? [l.bomVersion ?? ''] : [])]),
      ],
    },
    {
      name: 'Cable Parameters',
      rows: [
        ['Material Number', ...CABLE_ATTRIBUTE_KEYS.map((k) => CABLE_ATTRIBUTE_HEADERS[k]), ...parameterLabels],
        [cable.materialNumber, ...CABLE_ATTRIBUTE_KEYS.map((k) => cable.attributes[k] ?? ''), ...parameterLabels.map((l) => cable.parameters[l])],
      ],
    },
  ];
}
