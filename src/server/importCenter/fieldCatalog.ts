// Import Center (generic import framework): the field catalog for every C2 data type.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 5.
//
// This is the one place that says what a target field is called, what it means, which source
// headers it is known to come from, and whether it is required to stage, create or update a row.
// Nothing else in the pipeline invents a target field name or a column alias.
//
// D1/D2 (locked business decisions, see the plan's "Business decisions" table): a field that is
// genuinely ambiguous in the real C2 export (drum Core Diameter mm / Total Width mm / Usable
// Width mm / Max Load kg; cable Customer Code) carries NO alias at all here, not even a flagged
// "ambiguous" one -- an admin must map it explicitly in the Mapping step every time, and the raw
// source value is always preserved regardless (ImportSourceRow.rawJson, Task 6).

export type TargetFieldValueType = 'code' | 'text' | 'decimal' | 'integer' | 'date' | 'boolean';
export type RequiredContext = 'stage' | 'create' | 'update';

export interface TargetField {
  key: string;
  label: string;
  valueType: TargetFieldValueType;
  requiredFor: RequiredContext[];
  aliases: string[];
  /** Headers this field is DELIBERATELY not auto-mapped from, even fuzzily, because the mapping
   * would be a silent business-rule guess (D1/D2/D4). Listed only so a reviewer can see what was
   * considered and rejected; proposeMapping (columnMatcher.ts) never offers these as candidates. */
  rejectedAliases?: string[];
  primaryKeyPart?: boolean;
}

export type ImportDataType =
  | 'c2_cable'
  | 'c2_drum'
  | 'c2_putup_drum'
  | 'c2_drum_usage'
  | 'c2_dbom'
  | 'c2_dbom_item'
  | 'c2_routing'
  | 'c2_mbom';

export interface DataTypeCatalog {
  label: string;
  /** The master/dataset table this data type promotes into (Task 9); informational here. */
  target: string;
  fields: TargetField[];
  primaryKey: string[];
}

function field(f: TargetField): TargetField {
  return f;
}

export const FIELD_CATALOG: Record<ImportDataType, DataTypeCatalog> = {
  c2_cable: {
    label: 'Cable Master',
    target: 'CableMaster',
    primaryKey: ['materialNumber'],
    fields: [
      field({
        key: 'materialNumber',
        label: 'Material No.',
        valueType: 'code',
        requiredFor: ['stage', 'create', 'update'],
        aliases: ['Material No.', 'Material Number', 'Cable Material Number', 'MaterialNo', 'Mat No'],
        primaryKeyPart: true,
      }),
      field({
        key: 'sourceAltNo',
        label: 'C2 No.',
        valueType: 'code',
        requiredFor: [],
        aliases: ['C2 No.'],
      }),
      field({
        key: 'description',
        label: 'Designation',
        valueType: 'text',
        requiredFor: ['create'],
        aliases: ['Designation', 'Description', 'Cable Desc'],
      }),
      field({
        key: 'designation2',
        label: 'Designation 2',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Designation 2'],
      }),
      field({ key: 'kind', label: 'Kind', valueType: 'text', requiredFor: [], aliases: ['Kind'] }),
      field({ key: 'type', label: 'Type', valueType: 'text', requiredFor: [], aliases: ['Type'] }),
      field({ key: 'status', label: 'Status', valueType: 'text', requiredFor: [], aliases: ['Status'] }),
      field({ key: 'blocked', label: 'Blocked', valueType: 'boolean', requiredFor: [], aliases: ['Blocked'] }),
      field({
        key: 'itemCode',
        label: 'Item Code',
        valueType: 'code',
        requiredFor: ['create'],
        aliases: [], // D1: C2 has no item code column; an admin must supply/confirm it.
      }),
      field({
        key: 'customerCode',
        label: 'Customer Code',
        valueType: 'code',
        requiredFor: ['create'],
        aliases: [], // D1: C2 No. and Customer Group are both explicitly NOT this field.
        rejectedAliases: ['C2 No.', 'Customer Group'],
      }),
      field({
        key: 'customerGroup',
        label: 'Customer Group',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Customer Group'],
      }),
      field({ key: 'putUp', label: 'Put-up', valueType: 'text', requiredFor: [], aliases: ['Put-up', 'Putup'] }),
      field({ key: 'family', label: 'Family', valueType: 'text', requiredFor: [], aliases: ['Family'] }),
      field({ key: 'cores', label: 'Cores', valueType: 'integer', requiredFor: [], aliases: ['Cores'] }),
      field({
        key: 'diameter',
        label: 'Outer Diameter mm',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: ['Outer Diameter mm', 'Cable Diameter', 'Diameter'],
      }),
      field({
        key: 'weight',
        label: 'Weight kg/km',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: ['Weight kg/km', 'Total Cable Weight', 'Weight'],
      }),
      field({ key: 'sourceCreated', label: 'Created', valueType: 'date', requiredFor: [], aliases: ['Created'] }),
      field({ key: 'sourceChanged', label: 'Changed', valueType: 'date', requiredFor: [], aliases: ['Changed'] }),
    ],
  },

  c2_drum: {
    label: 'Drum Master',
    target: 'DrumMaster',
    primaryKey: ['drumCode'],
    fields: [
      field({
        key: 'drumCode',
        label: 'Drum No.',
        valueType: 'code',
        requiredFor: ['stage', 'create', 'update'],
        aliases: ['Drum No.', 'Drum Code', 'Drum'],
        primaryKeyPart: true,
      }),
      field({
        key: 'description',
        label: 'Designation',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Designation'],
      }),
      field({ key: 'drumType', label: 'Class', valueType: 'text', requiredFor: [], aliases: ['Class'] }),
      field({ key: 'category', label: 'Category', valueType: 'text', requiredFor: [], aliases: ['Category'] }),
      field({
        key: 'flange',
        label: 'Flange Diameter mm',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: ['Flange Diameter mm', 'Flange'],
      }),
      field({
        key: 'barrel',
        label: 'Barrel',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: [], // D2: never auto-propose "Core Diameter mm" here, even as ambiguous.
        rejectedAliases: ['Core Diameter mm'],
      }),
      field({
        key: 'outerWidth',
        label: 'Outer Width',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: [], // D2: never auto-propose "Total Width mm" here.
        rejectedAliases: ['Total Width mm'],
      }),
      field({
        key: 'innerWidth',
        label: 'Inner Width',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: [], // D2: never auto-propose "Total Width mm" / "Usable Width mm" here.
        rejectedAliases: ['Total Width mm', 'Usable Width mm'],
      }),
      field({
        key: 'usableWidth',
        label: 'Usable Width mm',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Usable Width mm'], // unambiguous: this one C2 header names this field exactly.
      }),
      field({ key: 'edgeMm', label: 'Edge mm', valueType: 'decimal', requiredFor: [], aliases: ['Edge mm'] }),
      field({
        key: 'emptyDrumNetWeightKg',
        label: 'Drum Weight kg',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Drum Weight kg'],
      }),
      field({
        key: 'maxWeight',
        label: 'Max Load kg',
        valueType: 'decimal',
        requiredFor: [],
        aliases: [], // D2: never auto-propose "Max Load kg" here, even as ambiguous.
        rejectedAliases: ['Max Load kg'],
      }),
      field({
        key: 'capacity',
        label: 'Capacity',
        valueType: 'decimal',
        requiredFor: ['create'],
        aliases: [], // D2: no C2 source column exists for this at all.
      }),
      field({ key: 'property', label: 'Property', valueType: 'text', requiredFor: [], aliases: ['Property'] }),
      field({ key: 'extraInfo', label: 'Extra Info', valueType: 'text', requiredFor: [], aliases: ['Extra Info'] }),
      field({
        // Keyed as 'status' (not 'materialStatus'): D5's mapRecordStatus() looks for a generic
        // 'status' field, and this is semantically the same concept as c2_cable's Status column
        // (real C2 values are the same vocabulary: 'Valid', 'Defined', ...) feeding the same
        // DrumMaster.status column c2_cable.status feeds on CableMaster.
        key: 'status',
        label: 'Material Status',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Material Status'],
      }),
      field({ key: 'blocked', label: 'Blocked', valueType: 'boolean', requiredFor: [], aliases: ['Blocked'] }),
    ],
  },

  c2_putup_drum: {
    label: 'Put-up to Drums',
    target: 'PutUpDrum',
    primaryKey: ['putUpCode', 'drumCode'],
    fields: [
      field({
        key: 'putUpCode',
        label: 'Put-up',
        valueType: 'text',
        requiredFor: ['stage', 'create'],
        aliases: ['Put-up'],
        primaryKeyPart: true,
      }),
      field({
        key: 'materialCount',
        label: 'Cables / Materials with it',
        valueType: 'integer',
        requiredFor: [],
        aliases: ['Cables / Materials with it'],
      }),
      field({
        key: 'drumCode',
        label: 'Drum No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Drum No.'],
        primaryKeyPart: true,
      }),
      field({ key: 'drumClass', label: 'Drum Class', valueType: 'text', requiredFor: [], aliases: ['Drum Class'] }),
      field({
        key: 'drumCategory',
        label: 'Drum Category',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Drum Category'],
      }),
      field({
        key: 'flangeDiameterMm',
        label: 'Flange Diameter mm',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Flange Diameter mm'],
      }),
      field({
        key: 'usableWidthMm',
        label: 'Usable Width mm',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Usable Width mm'],
      }),
      field({ key: 'maxLoadKg', label: 'Max Load kg', valueType: 'decimal', requiredFor: [], aliases: ['Max Load kg'] }),
    ],
  },

  c2_drum_usage: {
    // The data type id stays `c2_drum_usage` (saved profiles and sheet rows reference it). The
    // sheet is keyed by SAP material number -- a cable or a semi-finished material -- so the label
    // and target say "material", not "cable" (R-4). The source sheet's own name is unchanged.
    label: 'Material drum usage (Drums Used per Cable)',
    target: 'MaterialDrumUsage',
    primaryKey: ['materialNumber', 'drumCode'],
    fields: [
      field({
        key: 'materialNumber',
        label: 'Material No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Material No.'],
        primaryKeyPart: true,
      }),
      field({ key: 'designation', label: 'Designation', valueType: 'text', requiredFor: [], aliases: ['Designation'] }),
      field({
        key: 'drumCode',
        label: 'Drum / LC Type',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Drum / LC Type'],
        primaryKeyPart: true,
      }),
      field({ key: 'lcTypeName', label: 'LC Type Name', valueType: 'text', requiredFor: [], aliases: ['LC Type Name'] }),
      field({ key: 'drumClass', label: 'Class', valueType: 'text', requiredFor: [], aliases: ['Class'] }),
      field({ key: 'timesUsed', label: 'Times Used', valueType: 'integer', requiredFor: [], aliases: ['Times Used'] }),
      field({
        key: 'totalQuantity',
        label: 'Total Quantity',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Total Quantity'],
      }),
      field({ key: 'lastUsed', label: 'Last Used', valueType: 'date', requiredFor: [], aliases: ['Last Used'] }),
    ],
  },

  c2_dbom: {
    label: 'DBOM',
    target: 'DesignBom',
    primaryKey: ['materialNumber', 'variant'],
    fields: [
      field({
        key: 'materialNumber',
        label: 'DBOM / Material No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['DBOM / Material No.', 'Material No.'],
        primaryKeyPart: true,
      }),
      field({ key: 'sourceAltNo', label: 'C2 No.', valueType: 'code', requiredFor: [], aliases: ['C2 No.'] }),
      field({
        key: 'variant',
        label: 'Variant',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Variant'],
        primaryKeyPart: true,
      }),
      field({ key: 'designation', label: 'Designation', valueType: 'text', requiredFor: [], aliases: ['Designation'] }),
      field({ key: 'type', label: 'Type', valueType: 'text', requiredFor: [], aliases: ['Type'] }),
      field({ key: 'status', label: 'Status', valueType: 'text', requiredFor: [], aliases: ['Status'] }),
      field({ key: 'itemCount', label: 'Items', valueType: 'integer', requiredFor: [], aliases: ['Items'] }),
      field({ key: 'sourceCreated', label: 'Created', valueType: 'date', requiredFor: [], aliases: ['Created'] }),
      field({ key: 'sourceChanged', label: 'Changed', valueType: 'date', requiredFor: [], aliases: ['Changed'] }),
    ],
  },

  c2_dbom_item: {
    label: 'DBOM Items',
    target: 'DesignBomItem',
    primaryKey: ['materialNumber', 'variant', 'position'],
    fields: [
      field({
        key: 'materialNumber',
        label: 'DBOM / Material No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['DBOM / Material No.', 'Material No.'],
        primaryKeyPart: true,
      }),
      field({
        key: 'variant',
        label: 'Variant',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Variant'],
        primaryKeyPart: true,
      }),
      field({
        key: 'position',
        label: 'Pos.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Pos.', 'Position'],
        primaryKeyPart: true,
      }),
      field({
        key: 'componentNo',
        label: 'Component No.',
        valueType: 'code',
        requiredFor: [],
        aliases: ['Component No.'], // never proposed as rawMaterialCode (D4); there is no such field here.
      }),
      field({
        key: 'componentDesignation',
        label: 'Component Designation',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Component Designation'],
      }),
      field({
        key: 'componentType',
        label: 'Component Type',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Component Type'],
      }),
      field({ key: 'layerPart', label: 'Layer / Part', valueType: 'text', requiredFor: [], aliases: ['Layer / Part'] }),
      field({
        key: 'elementCount',
        label: 'No. of Elements',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['No. of Elements'],
      }),
      field({
        key: 'drumSpoolCount',
        label: 'No. of Drums/Spools',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['No. of Drums/Spools'],
      }),
      field({ key: 'materialType', label: 'Material Type', valueType: 'text', requiredFor: [], aliases: ['Material Type'] }),
    ],
  },

  c2_routing: {
    label: 'Routings',
    target: 'Routing',
    primaryKey: ['materialNumber', 'variant'],
    fields: [
      field({
        key: 'materialNumber',
        label: 'Material No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Material No.'],
        primaryKeyPart: true,
      }),
      field({ key: 'sourceAltNo', label: 'C2 No.', valueType: 'code', requiredFor: [], aliases: ['C2 No.'] }),
      field({
        key: 'variant',
        label: 'Variant',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Variant'],
        primaryKeyPart: true,
      }),
      field({ key: 'preferred', label: 'Preferred', valueType: 'boolean', requiredFor: [], aliases: ['Preferred'] }),
      field({ key: 'status', label: 'Status', valueType: 'text', requiredFor: [], aliases: ['Status'] }),
      field({ key: 'lotSize', label: 'Lot Size', valueType: 'decimal', requiredFor: [], aliases: ['Lot Size'] }),
      field({
        key: 'operationCount',
        label: 'Operations',
        valueType: 'integer',
        requiredFor: [],
        aliases: ['Operations'],
      }),
      field({ key: 'sourceCreated', label: 'Created', valueType: 'date', requiredFor: [], aliases: ['Created'] }),
      field({ key: 'sourceChanged', label: 'Changed', valueType: 'date', requiredFor: [], aliases: ['Changed'] }),
    ],
  },

  c2_mbom: {
    label: 'MBOM',
    target: 'ManufacturingBomLine',
    primaryKey: ['materialNumber', 'routingVariant', 'operationNo', 'item'],
    fields: [
      field({
        key: 'materialNumber',
        label: 'Material No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Material No.'],
        primaryKeyPart: true,
      }),
      field({
        key: 'routingVariant',
        label: 'Routing Variant',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Routing Variant', 'Variant'],
        primaryKeyPart: true,
      }),
      field({
        key: 'operationNo',
        label: 'Op. No.',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Op. No.', 'Operation No.'],
        primaryKeyPart: true,
      }),
      field({ key: 'machine', label: 'Machine', valueType: 'text', requiredFor: [], aliases: ['Machine'] }),
      field({
        key: 'operationType',
        label: 'Operation Type',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Operation Type'],
      }),
      field({
        key: 'item',
        label: 'Item',
        valueType: 'code',
        requiredFor: ['stage', 'create'],
        aliases: ['Item'],
        primaryKeyPart: true,
      }),
      field({
        key: 'componentNo',
        label: 'Component No.',
        valueType: 'code',
        requiredFor: [],
        aliases: ['Component No.'], // never proposed as rawMaterialCode (D4).
      }),
      field({
        key: 'componentDesignation',
        label: 'Component Designation',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Component Designation'],
      }),
      field({
        key: 'componentType',
        label: 'Component Type',
        valueType: 'text',
        requiredFor: [],
        aliases: ['Component Type'],
      }),
      field({ key: 'quantity', label: 'Quantity', valueType: 'decimal', requiredFor: [], aliases: ['Quantity'] }),
      field({
        key: 'quantityInclScrap',
        label: 'Quantity incl. Scrap',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Quantity incl. Scrap'],
      }),
      field({
        key: 'scrapPercent',
        label: 'Scrap %',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['Scrap %', 'Scrap'],
      }),
      field({
        key: 'forQuantity',
        label: 'For Quantity',
        valueType: 'decimal',
        requiredFor: [],
        aliases: ['For Quantity'],
      }),
    ],
  },
};

export const IMPORT_DATA_TYPES = Object.keys(FIELD_CATALOG) as ImportDataType[];

/**
 * D7: sheets that are kept as raw source data in this phase and never promoted to a canonical
 * master. These are DETECTION labels only (stored in ImportSourceSheet.detectedDataType) -- they
 * are deliberately NOT keys of FIELD_CATALOG, so no mapping, staging or promotion path can
 * resolve them to a target table.
 */
export const RAW_SOURCE_TYPES = ['raw_all_materials', 'raw_customer_groups'] as const;
export type RawSourceType = (typeof RAW_SOURCE_TYPES)[number];

export function isRawSourceType(value: string | null | undefined): value is RawSourceType {
  return !!value && (RAW_SOURCE_TYPES as readonly string[]).includes(value);
}
