import { CABLE_WAITS_AFTER_IMPORT, cableNotCostedReason, cableWaitsAfterImport } from '../domain/cableMasterApproval';
import { Prisma } from '@prisma/client';
import crypto from 'node:crypto';
import { catalogVisibilityWhere } from '../domain/cableVisibility';
import { writeImportedBomLines } from './bomImportLines';
import { appendAudit } from '../platform/audit/auditLogService';
import {
  CableBomRawMaterial,
  DrumMasterRecord,
  ImportBatchRecord,
  MasterCableCatalogItem,
  RawMaterialMasterRecord,
} from '../types';
import {
  catalogCategoryFamilyKeys,
  catalogFilterAliases,
  catalogPrismaSort,
  catalogProductHasCostingLeak,
  CUSTOMER_CATALOG_EXPORT_ROW_CAP,
  CUSTOMER_CATALOG_DROPDOWN_CATEGORIES,
  parseCableDescriptionConstruction,
  parseCatalogPage,
  parseCatalogPageSize,
  parseCatalogSortDir,
  parseCatalogSortField,
  parseCustomerCatalogCategory,
  toCustomerCatalogProduct,
} from '../domain/customerCableCatalog';
import {
  buildDependentCatalogFacets,
  CATALOG_FACET_KEYS,
  catalogRowFacetValues,
  catalogRowMatches,
  sortCatalogFacetValues,
  type CatalogFacetFilters,
  type CatalogFacetValues,
} from '../domain/customerCatalogFacetFilter';
import { getPrisma } from './db';
import { setCableVersionContext, withCableVersionContext } from './cableVersions/cableVersionContext';
import { assertUsedBomUnchanged, bomVersionIsUsed } from './cableVersions/bomUseGuard';
import { applyLegacyBomToExistingCable } from './cableLibrary/cableImportApply';
import { bomFromRow, cableFromRow, drumFromRow, rmFromRow } from './masterDataDto';
import { bomLinesCostingReads } from './bomVersionRepository';
import { isOfficialEnergyaCableMasterSource } from '../domain/importedCableCalculationAuthority';
import { excludeTestCablesWhere } from '../domain/catalogTestCableExclusion';
import { overlayApprovedMapping } from '../domain/cableApprovedMapping';
import {
  CABLE_CONSTRUCTION_FILL_KEYS,
  cableConstructionFillFromDescription,
  inferCableColoursFromSiblings,
  isBlankCableValue,
  rederiveCableConstruction,
  withCableConstructionFill,
  withoutDerivedCableValues,
  type CableConstructionFillKey,
  type CableDerivedKey,
} from '../domain/cableConstructionFill';
import { cableDerivedRecordWrite, readCableDerivedRecord, readCableDerivedRecords, writeCableDerivedRecord } from './cableDerivedFields';

export class PersistenceUnavailableError extends Error {
  constructor() {
    super('PostgreSQL is not configured or not reachable.');
    this.name = 'PersistenceUnavailableError';
  }
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new PersistenceUnavailableError();
  return prisma;
}

/** Inquiry / catalog family chips (LV, MV, HV, Control) vs stored family/voltage/description. */
export function cableFamilyFilterWhere(family: string): Prisma.CableMasterWhereInput {
  const value = family.trim();
  const key = value.toUpperCase();
  const contains = (text: string): Prisma.StringFilter => ({ contains: text, mode: 'insensitive' });
  const or: Prisma.CableMasterWhereInput[] = [{ family: contains(value) }, { voltage: contains(value) }];
  if (key === 'LV') {
    or.push(
      { family: contains('L.V') },
      { family: contains('LOW VOLTAGE') },
      { description: contains('0.6/1') },
      { description: contains('600/1000') }
    );
  } else if (key === 'MV') {
    or.push(
      { family: contains('M.V') },
      { family: contains('MEDIUM VOLTAGE') },
      { description: contains('6/10') },
      { description: contains('8.7/15') },
      { description: contains('11 KV') },
      { description: contains('12/20') },
      { description: contains('18/30') },
      { description: contains('33 KV') }
    );
  } else if (key === 'HV') {
    or.push(
      { family: contains('H.V') },
      { family: contains('HIGH VOLTAGE') },
      { description: contains('66 KV') },
      { description: contains('132 KV') },
      { description: contains('220 KV') }
    );
  } else if (key === 'CONTROL') {
    or.push(
      { family: contains('INSTRUMENT') },
      { description: contains('CONTROL') },
      { description: contains('INSTRUMENT') }
    );
  }
  return { OR: or };
}

export interface CableSearchQuery {
  q?: string;
  customerCode?: string;
  itemCode?: string;
  materialNumber?: string;
  family?: string;
  voltage?: string;
  conductor?: string;
  cores?: string;
  diameter?: string;
  page?: number;
  pageSize?: number;
  vip?: boolean;
  excludeTestCables?: boolean;
  /** Customer scope: GLOBAL cables + CUSTOMER_ONLY cables owned by these customers. Omit for internal users. */
  customerMasterIds?: string[] | null;
  /** Customer catalog policy ASSIGNED_ONLY: only cables assigned (available and approved) to these customers. */
  assignedOnlyCustomerIds?: string[] | null;
}

/** Catalog filter shared by the paged search and the full customer configurator catalog. */
export function cableSearchWhere(query: CableSearchQuery): Prisma.CableMasterWhereInput {
  const contains = (value?: string) =>
    value && value.trim() ? { contains: value.trim(), mode: 'insensitive' as const } : undefined;

  const and: Prisma.CableMasterWhereInput[] = [{ status: 'ACTIVE' }];
  const visibility = catalogVisibilityWhere(query.customerMasterIds);
  if (visibility) and.push(visibility as Prisma.CableMasterWhereInput);
  if (query.assignedOnlyCustomerIds?.length) {
    and.push({ customerAssignments: { some: { customerId: { in: query.assignedOnlyCustomerIds }, available: true, approved: true } } });
  }
  // Exclude non-production test cables from catalog searches unless explicitly requested by materialNumber or disabled
  if (!query.materialNumber && query.excludeTestCables !== false) {
    and.push(excludeTestCablesWhere());
  }
  if (query.customerCode) and.push({ customerCode: contains(query.customerCode)! });
  if (query.itemCode) and.push({ itemCode: contains(query.itemCode)! });
  if (query.materialNumber) and.push({ materialNumber: contains(query.materialNumber)! });
  if (query.family) and.push(cableFamilyFilterWhere(query.family));
  if (query.voltage) and.push({ voltage: contains(query.voltage)! });
  if (query.conductor) and.push({ conductor: contains(query.conductor)! });
  if (query.cores) and.push({ cores: contains(query.cores)! });
  if (query.diameter && Number.isFinite(Number(query.diameter))) {
    and.push({ diameter: Number(query.diameter) });
  }
  if (query.q && query.q.trim()) {
    const q = query.q.trim();
    and.push({
      OR: [
        { customerCode: { contains: q, mode: 'insensitive' } },
        { itemCode: { contains: q, mode: 'insensitive' } },
        { materialNumber: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { family: { contains: q, mode: 'insensitive' } },
        { voltage: { contains: q, mode: 'insensitive' } },
        { conductor: { contains: q, mode: 'insensitive' } },
        { cores: { contains: q, mode: 'insensitive' } },
      ],
    });
  }
  return { AND: and };
}

export async function searchCables(query: CableSearchQuery) {
  const prisma = requirePrisma();
  const page = Math.max(1, query.page || 1);
  const pageSize = Math.min(200, Math.max(1, query.pageSize || 25));
  const where = cableSearchWhere(query);
  const [total, rows] = await prisma.$transaction([
    prisma.cableMaster.count({ where }),
    prisma.cableMaster.findMany({
      where,
      orderBy: { materialNumber: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return { total, page, pageSize, cables: rows.map(cableFromRow) };
}

export async function advancedSearchCables(
  query: import('../domain/v2AdvancedCableSearch').V2AdvancedCableSearchQuery,
  options: { excludeTestCables?: boolean; customerMasterIds?: string[] | null; assignedOnlyCustomerIds?: string[] | null } = {}
) {
  const prisma = requirePrisma();
  const {
    prismaStringFilter,
    toCableSearchHit,
  } = await import('../domain/v2AdvancedCableSearch');
  const mode = query.matchMode;
  const and: Prisma.CableMasterWhereInput[] = [{ status: 'ACTIVE' }];
  const advancedVisibility = catalogVisibilityWhere(options.customerMasterIds);
  if (advancedVisibility) and.push(advancedVisibility as Prisma.CableMasterWhereInput);
  if (options.assignedOnlyCustomerIds?.length) {
    and.push({ customerAssignments: { some: { customerId: { in: options.assignedOnlyCustomerIds }, available: true, approved: true } } });
  }
  if (options.excludeTestCables) and.push(excludeTestCablesWhere());
  const pushText = (field: keyof Prisma.CableMasterWhereInput, value?: string) => {
    const filter = prismaStringFilter(value, mode);
    if (filter) and.push({ [field]: filter } as Prisma.CableMasterWhereInput);
  };
  pushText('materialNumber', query.materialNumber);
  pushText('itemCode', query.itemCode);
  pushText('customerCode', query.customerCode);
  pushText('family', query.family);
  pushText('description', query.description);
  // Construction filters match the stored column, or — while a column is still blank — what the description states.
  const constructionFilters: Array<[CableConstructionFillKey, string | undefined]> = [
    ['voltage', query.voltage],
    ['standard', query.standard],
    ['conductor', query.conductor],
    ['conductorSize', query.conductorSize],
    ['cores', query.cores],
    ['insulation', query.insulation],
    ['screen', query.screen],
    ['armour', query.armour],
    ['sheath', query.sheath],
  ];
  for (const [field, value] of constructionFilters) {
    const clause = await constructionFieldWhere(field, value, mode, [...and]);
    if (clause) and.push(clause);
  }
  if (query.voltageClass) and.push(cableFamilyFilterWhere(query.voltageClass));
  if (query.diameter && Number.isFinite(Number(query.diameter))) {
    and.push({ diameter: Number(query.diameter) });
  }
  if (query.weight && Number.isFinite(Number(query.weight))) {
    and.push({ weight: Number(query.weight) });
  }
  if (query.q) {
    const filter = prismaStringFilter(query.q, mode);
    if (filter) {
      and.push({
        OR: [
          { materialNumber: filter },
          { itemCode: filter },
          { customerCode: filter },
          { description: filter },
          { family: filter },
          { voltage: filter },
          { standard: filter },
          { conductor: filter },
          { cores: filter },
        ],
      });
    }
  }
  const where: Prisma.CableMasterWhereInput = { AND: and };
  const [total, rows] = await prisma.$transaction([
    prisma.cableMaster.count({ where }),
    prisma.cableMaster.findMany({
      where,
      orderBy: { [query.sortBy]: query.sortDir },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        materialNumber: true,
        itemCode: true,
        customerCode: true,
        family: true,
        voltage: true,
        standard: true,
        conductor: true,
        conductorSize: true,
        cores: true,
        insulation: true,
        screen: true,
        armour: true,
        sheath: true,
        description: true,
        diameter: true,
        weight: true,
      },
    }),
  ]);
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    matchMode: query.matchMode,
    sortBy: query.sortBy,
    sortDir: query.sortDir,
    cables: rows.map((row) => toCableSearchHit(withCableConstructionFill(row))),
    searchKind: 'CABLE_MASTER_DISCOVERY' as const,
    compatibilityInferred: false,
  };
}

const FACET_FALLBACK_FIELDS = ['voltage', 'standard', 'conductor', 'cores', 'insulation', 'screen', 'armour', 'sheath'] as const;

function matchesSearchMode(candidate: string, wanted: string, mode: import('../domain/v2AdvancedCableSearch').CableSearchMatchMode): boolean {
  const c = candidate.toLowerCase();
  const w = wanted.toLowerCase();
  if (mode === 'exact') return c === w;
  if (mode === 'startsWith') return c.startsWith(w);
  return c.includes(w);
}

/**
 * One construction filter: the stored column (conductor also under its other spellings, e.g. Aluminium /
 * Aluminuim / Al) or, for cables whose column is still blank, the value their description states.
 */
async function constructionFieldWhere(
  field: CableConstructionFillKey,
  value: string | undefined,
  mode: import('../domain/v2AdvancedCableSearch').CableSearchMatchMode,
  scope: Prisma.CableMasterWhereInput[]
): Promise<Prisma.CableMasterWhereInput | null> {
  const { prismaStringFilter } = await import('../domain/v2AdvancedCableSearch');
  const wanted = String(value ?? '').trim();
  if (!wanted || !prismaStringFilter(wanted, mode)) return null;
  const spellings = field === 'conductor' ? catalogFilterAliases('conductor', wanted) : [wanted];
  const stored: Prisma.CableMasterWhereInput[] = spellings.map((v) => ({ [field]: prismaStringFilter(v, mode) }) as Prisma.CableMasterWhereInput);
  const blank = await requirePrisma().cableMaster.findMany({
    where: { AND: [...scope, { OR: [{ [field]: null }, { [field]: '' }] }] },
    select: { materialNumber: true, description: true },
  });
  const fromDescription = blank
    .filter((row) => {
      const parsed = cableConstructionFillFromDescription(row)[field];
      return Boolean(parsed) && spellings.some((v) => matchesSearchMode(parsed as string, v, mode));
    })
    .map((row) => row.materialNumber);
  if (fromDescription.length) stored.push({ materialNumber: { in: fromDescription } });
  return stored.length === 1 ? stored[0] : { OR: stored };
}

export async function listCableSearchFacets(options: { customerMasterIds?: string[] | null; assignedOnlyCustomerIds?: string[] | null; excludeTestCables?: boolean } = {}) {
  const prisma = requirePrisma();
  const visibility = catalogVisibilityWhere(options.customerMasterIds);
  const baseWhere: Prisma.CableMasterWhereInput[] = [{ status: 'ACTIVE' }];
  if (visibility) baseWhere.push(visibility as Prisma.CableMasterWhereInput);
  if (options.assignedOnlyCustomerIds?.length) {
    baseWhere.push({ customerAssignments: { some: { customerId: { in: options.assignedOnlyCustomerIds }, available: true, approved: true } } });
  }
  if (options.excludeTestCables) baseWhere.push(excludeTestCablesWhere());
  const distinct = async (field: 'family' | 'voltage' | 'standard' | 'conductor' | 'cores' | 'insulation' | 'screen' | 'armour' | 'sheath') => {
    const rows = await prisma.cableMaster.findMany({
      where: { AND: [...baseWhere, { [field]: { not: null } }] },
      distinct: [field],
      select: { [field]: true },
      take: 200,
      orderBy: { [field]: 'asc' },
    });
    return rows
      .map((r) => (r as unknown as Record<string, string | null>)[field])
      .filter((v): v is string => Boolean(v && String(v).trim()));
  };
  const [family, voltage, standard, conductor, cores, insulation, screen, armour, sheath, blankRows] = await Promise.all([
    distinct('family'),
    distinct('voltage'),
    distinct('standard'),
    distinct('conductor'),
    distinct('cores'),
    distinct('insulation'),
    distinct('screen'),
    distinct('armour'),
    distinct('sheath'),
    // Rows with a blank construction column still offer what their description states.
    prisma.cableMaster.findMany({
      where: { AND: [...baseWhere, { OR: FACET_FALLBACK_FIELDS.flatMap((f) => [{ [f]: null }, { [f]: '' }]) }] },
      select: { description: true, ...Object.fromEntries(FACET_FALLBACK_FIELDS.map((f) => [f, true])) },
    }),
  ]);
  // Each blank row's description is read once, for every facet.
  const blankFills = (blankRows as Array<Record<string, string | null>>).map((row) => cableConstructionFillFromDescription(row));
  const withFallback = (field: (typeof FACET_FALLBACK_FIELDS)[number], stored: string[]) => {
    const values = new Set(stored);
    for (const fill of blankFills) {
      const value = fill[field];
      if (value) values.add(value);
    }
    return [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })).slice(0, 200);
  };
  return {
    family,
    voltage: withFallback('voltage', voltage),
    standard: withFallback('standard', standard),
    conductor: withFallback('conductor', conductor),
    cores: withFallback('cores', cores),
    insulation: withFallback('insulation', insulation),
    screen: withFallback('screen', screen),
    armour: withFallback('armour', armour),
    sheath: withFallback('sheath', sheath),
    note: 'Distinct values from existing Cable Master rows. Not a compatibility matrix.',
  };
}

export type CustomerCableProductQuery = {
  category?: string;
  q?: string;
  voltageClass?: string;
  voltage?: string;
  conductor?: string;
  conductorSize?: string;
  cores?: string;
  insulation?: string;
  screen?: string;
  armour?: string;
  sheath?: string;
  standard?: string;
  sheathColour?: string;
  coreColour?: string;
  diameter?: string;
  weight?: string;
  specialAdditives?: string;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDir?: string;
  /** Customer scope (GLOBAL + own CUSTOMER_ONLY cables). Omit for internal users (GLOBAL-only shared catalog). */
  customerMasterIds?: string[] | null;
  /** When set, only explicitly assigned and approved cables are visible. */
  assignedOnlyCustomerIds?: string[] | null;
};

function pushCatalogFieldFilter(
  and: Prisma.CableMasterWhereInput[],
  field: 'voltage' | 'conductor' | 'conductorSize' | 'cores' | 'insulation' | 'screen' | 'armour' | 'sheath' | 'standard' | 'sheathColour' | 'coreColour' | 'specialAdditives',
  value?: string
) {
  const aliases = catalogFilterAliases(field, value || '');
  if (!aliases.length) return;
  const or: Prisma.CableMasterWhereInput[] = [];
  for (const alias of aliases) {
    or.push({ [field]: { contains: alias, mode: 'insensitive' } } as Prisma.CableMasterWhereInput);
    or.push({ description: { contains: alias, mode: 'insensitive' } });
  }
  and.push({ OR: or });
}

function customerCatalogCategoryWhere(category: string | undefined): Prisma.CableMasterWhereInput | undefined {
  const parsed = parseCustomerCatalogCategory(category);
  if (!parsed) return undefined;
  const keys = catalogCategoryFamilyKeys(parsed);
  const or: Prisma.CableMasterWhereInput[] = [];
  for (const key of keys) {
    const clause = cableFamilyFilterWhere(key);
    if (clause.OR) or.push(...clause.OR);
    else or.push(clause);
  }
  return or.length ? { OR: or } : undefined;
}

export function customerCatalogWhere(query: CustomerCableProductQuery): Prisma.CableMasterWhereInput {
  const and: Prisma.CableMasterWhereInput[] = [
    { status: 'ACTIVE' },
    excludeTestCablesWhere(),
    // Same visibility rule as the configurator: GLOBAL plus the customer's own CUSTOMER_ONLY cables.
    // Without a customer scope (internal users) the shared catalog stays GLOBAL-only.
    (catalogVisibilityWhere(query.customerMasterIds) ?? { visibilityScope: 'GLOBAL' }) as Prisma.CableMasterWhereInput,
  ];
  if (query.assignedOnlyCustomerIds?.length) {
    and.push({
      customerAssignments: {
        some: { customerId: { in: query.assignedOnlyCustomerIds }, available: true, approved: true },
      },
    });
  }
  const categoryWhere = customerCatalogCategoryWhere(query.category);
  if (categoryWhere) and.push(categoryWhere);
  // Voltage class and construction filters run on normalized values in memory
  // (customerCatalogFacetFilter), so spelling variants and description-only rows filter exactly.
  pushCatalogFieldFilter(and, 'specialAdditives', query.specialAdditives);
  if (query.diameter && Number.isFinite(Number(query.diameter))) {
    and.push({ diameter: Number(query.diameter) });
  }
  if (query.weight && Number.isFinite(Number(query.weight))) {
    and.push({ weight: Number(query.weight) });
  }
  const q = query.q?.trim();
  if (q) {
    and.push({
      OR: [
        { materialNumber: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { itemCode: { contains: q, mode: 'insensitive' } },
        { customerCode: { contains: q, mode: 'insensitive' } },
      ],
    });
  }
  return { AND: and };
}

const CUSTOMER_CATALOG_SELECT = {
  materialNumber: true,
  itemCode: true,
  customerCode: true,
  description: true,
  family: true,
  voltage: true,
  conductor: true,
  conductorSize: true,
  cores: true,
  insulation: true,
  screen: true,
  armour: true,
  sheath: true,
  standard: true,
  sheathColour: true,
  coreColour: true,
  specialAdditives: true,
  diameter: true,
  weight: true,
  createdAt: true,
} as const;

/** Upper bound on rows scanned for in-memory filtering; the customer catalog is a few hundred rows. */
const CUSTOMER_CATALOG_SCAN_CAP = 20_000;

type CatalogScanRow = Prisma.CableMasterGetPayload<{ select: typeof CUSTOMER_CATALOG_SELECT }>;

function catalogFacetFiltersFromQuery(query: CustomerCableProductQuery): CatalogFacetFilters {
  const filters: CatalogFacetFilters = {};
  for (const key of CATALOG_FACET_KEYS) filters[key] = query[key];
  return filters;
}

/** Rows matching category / keyword / scope in the database, with their normalized filter values. */
async function scanCustomerCatalog(query: CustomerCableProductQuery) {
  const prisma = requirePrisma();
  const rows = await prisma.cableMaster.findMany({
    where: customerCatalogWhere(query),
    orderBy: { materialNumber: 'asc' },
    take: CUSTOMER_CATALOG_SCAN_CAP,
    select: CUSTOMER_CATALOG_SELECT,
  });
  return rows.map((row) => ({ row, values: catalogRowFacetValues(row) }));
}

function filteredCustomerCatalog(scan: Array<{ row: CatalogScanRow; values: CatalogFacetValues }>, query: CustomerCableProductQuery) {
  const filters = catalogFacetFiltersFromQuery(query);
  return scan.filter((entry) => catalogRowMatches(entry.values, filters));
}

function compareCatalogRows(field: ReturnType<typeof catalogPrismaSort>['field'], dir: 'asc' | 'desc') {
  const sign = dir === 'desc' ? -1 : 1;
  return (a: { row: CatalogScanRow }, b: { row: CatalogScanRow }) => {
    if (field === 'createdAt') return sign * (a.row.createdAt.getTime() - b.row.createdAt.getTime());
    const av = String(a.row[field] ?? '').trim();
    const bv = String(b.row[field] ?? '').trim();
    if (!av || !bv) return av ? -1 : bv ? 1 : 0;
    if (field === 'conductorSize') {
      const diff = Number.parseFloat(av) - Number.parseFloat(bv);
      if (Number.isFinite(diff) && diff !== 0) return sign * diff;
    }
    return sign * av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
  };
}

export async function listCustomerCableProducts(query: CustomerCableProductQuery) {
  const page = parseCatalogPage(query.page);
  const pageSize = parseCatalogPageSize(query.pageSize);
  const sortBy = parseCatalogSortField(query.sortBy);
  const sortDir = parseCatalogSortDir(query.sortDir, sortBy);
  const prismaSort = catalogPrismaSort(sortBy);
  const effectiveDir = query.sortDir ? sortDir : prismaSort.dir;
  const matched = filteredCustomerCatalog(await scanCustomerCatalog(query), query).sort(
    compareCatalogRows(prismaSort.field, effectiveDir)
  );
  const total = matched.length;
  const cables = matched.slice((page - 1) * pageSize, page * pageSize).map((entry) => toCustomerCatalogProduct(entry.row));
  if (cables.some((c) => catalogProductHasCostingLeak(c))) {
    throw new Error('Catalog result contained forbidden costing fields.');
  }
  return {
    total,
    page,
    pageSize,
    sortBy,
    sortDir: effectiveDir,
    category: parseCustomerCatalogCategory(query.category),
    cables,
    searchKind: 'CABLE_MASTER_CATALOG' as const,
  };
}

/**
 * Filter options for the customer catalog. Each list holds only values present in rows that match
 * the category, keyword and every other selected filter, so no option leads to an empty result.
 */
export async function listCustomerCableProductFacets(query: CustomerCableProductQuery = {}) {
  const prisma = requirePrisma();
  const scan = await scanCustomerCatalog(query);
  const filters = catalogFacetFiltersFromQuery(query);
  const options = buildDependentCatalogFacets(
    scan.map((entry) => entry.values),
    filters
  );
  const specialAdditives = sortCatalogFacetValues(
    'coreColour',
    filteredCustomerCatalog(scan, query)
      .map((entry) => String(entry.row.specialAdditives || '').trim())
      .filter(Boolean)
  );

  const noTest = excludeTestCablesWhere();
  const visibility = catalogVisibilityWhere(query.customerMasterIds);
  const scopedBase: Prisma.CableMasterWhereInput[] = [noTest];
  if (visibility) scopedBase.push(visibility as Prisma.CableMasterWhereInput);
  const [totalActive, mappedLv, mappedMv, mappedControl, mappedInstrument, mappedSpecial, mappedPower] =
    await Promise.all([
      prisma.cableMaster.count({ where: { status: 'ACTIVE', AND: scopedBase } }),
      prisma.cableMaster.count({ where: { status: 'ACTIVE', AND: [...scopedBase, customerCatalogCategoryWhere('LV')!] } }),
      prisma.cableMaster.count({ where: { status: 'ACTIVE', AND: [...scopedBase, customerCatalogCategoryWhere('MV')!] } }),
      prisma.cableMaster.count({ where: { status: 'ACTIVE', AND: [...scopedBase, customerCatalogCategoryWhere('CONTROL')!] } }),
      prisma.cableMaster.count({
        where: { status: 'ACTIVE', AND: [...scopedBase, customerCatalogCategoryWhere('INSTRUMENTATION')!] },
      }),
      prisma.cableMaster.count({ where: { status: 'ACTIVE', AND: [...scopedBase, customerCatalogCategoryWhere('SPECIAL')!] } }),
      prisma.cableMaster.count({ where: { status: 'ACTIVE', AND: [...scopedBase, customerCatalogCategoryWhere('POWER')!] } }),
    ]);

  return {
    productCategory: [...CUSTOMER_CATALOG_DROPDOWN_CATEGORIES],
    ...options,
    specialAdditives,
    mapping: {
      productCategoryField: false,
      mappedBy: 'family_voltage',
      familiesPresent: options.voltageClass,
      categoryCounts: {
        POWER: mappedPower,
        CONTROL: mappedControl,
        INSTRUMENTATION: mappedInstrument,
        LV: mappedLv,
        MV: mappedMv,
        SPECIAL: mappedSpecial,
      },
      unmappedCount: Math.max(0, totalActive - mappedPower),
      note:
        'No Product Category column on Cable Master. Categories are a non-destructive family/voltage query mapping. CONTROL/INSTRUMENTATION/SPECIAL match family contains those tokens only.',
    },
    note: 'Normalized values from Cable Master rows (columns + description tokens), limited to the current selection. Not a compatibility matrix.',
  };
}

export async function exportCustomerCableProducts(query: CustomerCableProductQuery) {
  const matched = filteredCustomerCatalog(await scanCustomerCatalog(query), query);
  const rows = matched.slice(0, CUSTOMER_CATALOG_EXPORT_ROW_CAP);
  const cables = rows.map((entry) => toCustomerCatalogProduct(entry.row));
  const category = parseCustomerCatalogCategory(query.category);
  return { cables, category, truncated: matched.length > CUSTOMER_CATALOG_EXPORT_ROW_CAP };
}

export async function listCables(options?: { vip?: boolean; includeTestCables?: boolean; customerMasterIds?: string[] | null }) {
  const prisma = requirePrisma();
  const listVisibility = catalogVisibilityWhere(options?.customerMasterIds);
  const baseWhere: Prisma.CableMasterWhereInput = options?.includeTestCables
    ? { status: 'ACTIVE' }
    : { AND: [{ status: 'ACTIVE' }, excludeTestCablesWhere()] };
  const where: Prisma.CableMasterWhereInput = listVisibility
    ? { AND: [baseWhere, listVisibility as Prisma.CableMasterWhereInput] }
    : baseWhere;
  const rows = await prisma.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' } });
  return rows.map(cableFromRow);
}

export async function listCompatibility() {
  const prisma = requirePrisma();
  return prisma.parameterCompatibility.findMany();
}

export async function evaluatePersistedCable(
  config: import('../domain/cableAuthority').CableConfigInput,
  options: { customerMasterIds?: string[] | null } = {}
) {
  const prisma = requirePrisma();
  const evaluateVisibility = catalogVisibilityWhere(options.customerMasterIds);
  const [cables, parameters, compatibility, approvedMappings] = await Promise.all([
    prisma.cableMaster.findMany({
      where: evaluateVisibility
        ? { AND: [{ status: 'ACTIVE' }, evaluateVisibility as Prisma.CableMasterWhereInput] }
        : { status: 'ACTIVE' },
    }),
    prisma.cableParameter.findMany({ where: { status: 'ACTIVE' } }),
    prisma.parameterCompatibility.findMany(),
    prisma.cableEngineeringMapping.findMany({ where: { status: 'APPROVED', isCurrent: true } }),
  ]);
  const asked = String(config.materialNumber ?? '').trim().toLowerCase();
  const waiting = asked ? cables.find((c) => cableWaitsAfterImport(c.approvalStatus) && c.materialNumber.toLowerCase() === asked) : undefined;
  if (waiting) {
    const why = cableNotCostedReason(waiting.materialNumber, waiting.approvalStatus)!;
    return {
      code: 'CONFIGURATION_REQUIRED' as const, message: why, technicalOfficeEligible: false, quotationAllowed: false, matches: [], matchAttributesUsed: ['materialNumber'],
      failedRules: [{ field: 'materialNumber', message: why }],
    };
  }
  const approvedMap = new Map(approvedMappings.map((m) => [m.materialNumber.toLowerCase(), m]));
  // Values filled from the description are for display and search only: they never make an unmapped cable count as mapped.
  const derivedRecords = await readCableDerivedRecords(prisma);
  const { evaluateCableAuthority } = await import('../domain/cableAuthority');
  return evaluateCableAuthority(config, {
    cables: cables.filter((c) => !cableWaitsAfterImport(c.approvalStatus)).map((source) => {
      const approved = approvedMap.get(source.materialNumber.toLowerCase());
      const row = approved ? source : withoutDerivedCableValues(source, derivedRecords.get(source.materialNumber));
      return {
        id: row.id,
        materialNumber: row.materialNumber,
        itemCode: row.itemCode,
        customerCode: row.customerCode,
        description: row.description,
        ...overlayApprovedMapping(row, approved),
        diameter: row.diameter != null ? Number(row.diameter) : null,
        approxWeightKgKm: row.weight != null ? Number(row.weight) : null,
        status: row.status,
        approvalStatus: approved ? 'APPROVED_MAPPING' : row.approvalStatus,
      };
    }),
    parameters,
    compatibility,
  });
}

export async function createTechnicalOfficeRequest(input: {
  requestNumber: string;
  canonicalStatus: string;
  displayStatus: string;
  configuration: unknown;
  customer?: string;
  quantity?: string;
  cuttingLength?: string;
  requestedDate?: string;
  requesterId?: string;
  requesterName?: string;
  requesterEmail?: string;
  reason: string;
  customerId?: string;
  inquiryId?: string;
  inquiryLineId?: string;
  assignedToUserId?: string;
  source?: string;
  freeTextSpecification?: string;
  codedMaterialNumber?: string;
  advarisReference?: string;
  /** Custom cable workflow state (Customer -> TO -> Costing -> Sales -> Customer). */
  customCableState?: string;
}) {
  const prisma = requirePrisma();
  const created = await prisma.technicalOfficeRequest.create({
    data: {
      requestNumber: input.requestNumber,
      canonicalStatus: input.canonicalStatus,
      displayStatus: input.displayStatus,
      configuration: input.configuration as Prisma.InputJsonValue,
      customer: input.customer,
      quantity: input.quantity,
      cuttingLength: input.cuttingLength,
      requestedDate: input.requestedDate,
      requesterId: input.requesterId,
      requesterName: input.requesterName,
      requesterEmail: input.requesterEmail,
      reason: input.reason,
      customerId: input.customerId,
      inquiryId: input.inquiryId,
      inquiryLineId: input.inquiryLineId,
      assignedToUserId: input.assignedToUserId,
      source: input.source,
      freeTextSpecification: input.freeTextSpecification,
      codedMaterialNumber: input.codedMaterialNumber,
      advarisReference: input.advarisReference,
      customCableState: input.customCableState,
    },
  });

  try {
    await prisma.technicalOfficeRequestEvent.create({
      data: {
        requestId: created.id,
        toCanonicalStatus: created.canonicalStatus,
        toDisplayStatus: created.displayStatus,
        changedByUserId: input.requesterId,
        changedByUserName: input.requesterName,
        notes: `Created via ${input.source || 'BUILDER'}`,
      },
    });
  } catch {
    // Audit event non-blocking
  }

  return created;
}

export async function listTechnicalOfficeRequests() {
  const prisma = requirePrisma();
  return prisma.technicalOfficeRequest.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { events: { orderBy: { createdAt: 'desc' } } },
  });
}

export async function getTechnicalOfficeRequest(id: string) {
  const prisma = requirePrisma();
  return prisma.technicalOfficeRequest.findUnique({
    where: { id },
    include: { events: { orderBy: { createdAt: 'desc' } } },
  });
}

/**
 * Moves a TCR to a new status and writes the audit event in one transaction.
 * Never touches Cable Master.
 */
export async function transitionTechnicalOfficeRequest(input: {
  id: string;
  canonicalStatus: string;
  displayStatus: string;
  changedByUserId?: string;
  changedByUserName?: string;
  notes?: string;
  configurationPatch?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}) {
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const current = await tx.technicalOfficeRequest.findUnique({ where: { id: input.id } });
    if (!current) return null;
    const baseConfig =
      current.configuration && typeof current.configuration === 'object' && !Array.isArray(current.configuration)
        ? (current.configuration as Record<string, unknown>)
        : {};
    await tx.technicalOfficeRequest.update({
      where: { id: input.id },
      data: {
        canonicalStatus: input.canonicalStatus,
        displayStatus: input.displayStatus,
        ...(input.configurationPatch
          ? { configuration: { ...baseConfig, ...input.configurationPatch } as Prisma.InputJsonValue }
          : {}),
      },
    });
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: input.id,
        fromCanonicalStatus: current.canonicalStatus,
        toCanonicalStatus: input.canonicalStatus,
        fromDisplayStatus: current.displayStatus,
        toDisplayStatus: input.displayStatus,
        changedByUserId: input.changedByUserId,
        changedByUserName: input.changedByUserName,
        notes: input.notes,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
    return tx.technicalOfficeRequest.findUnique({
      where: { id: input.id },
      include: { events: { orderBy: { createdAt: 'desc' } } },
    });
  });
}

export async function getCable(materialNumber: string, options: { customerMasterIds?: string[] | null } = {}) {
  const prisma = requirePrisma();
  const visibility = catalogVisibilityWhere(options.customerMasterIds);
  const row = visibility
    ? await prisma.cableMaster.findFirst({
        where: { AND: [{ materialNumber }, visibility as Prisma.CableMasterWhereInput] },
      })
    : await prisma.cableMaster.findUnique({ where: { materialNumber } });
  return row ? cableFromRow(row) : null;
}

export async function listBoms() {
  const prisma = requirePrisma();
  const [rows, governed] = await Promise.all([
    prisma.cableBomLine.findMany({ orderBy: [{ cableMaterialNumber: 'asc' }, { rawMaterialCode: 'asc' }] }),
    prisma.governedBomLine.findMany({
      where: { status: 'APPROVED' },
      select: { cableMaterialNumber: true, rawMaterialCode: true, bomVersion: true, scrapPercentage: true },
    }),
  ]);

  const scrapByLine = new Map<string, number | null>();
  for (const g of governed) {
    if (g.scrapPercentage == null) continue;
    const key = `${g.cableMaterialNumber}|${g.rawMaterialCode}|${g.bomVersion}`;
    scrapByLine.set(key, Math.round(Number(g.scrapPercentage) * 10000) / 100);
  }

  return rows.map((row) => {
    const key = `${row.cableMaterialNumber}|${row.rawMaterialCode}|${row.bomVersion}`;
    return {
      ...bomFromRow({
        ...row,
        scrapPercent: scrapByLine.get(key) ?? null,
      }),
      bomVersion: row.bomVersion,
    };
  });
}

/**
 * The Master Data BOM grid: the lines Costing reads for each cable (its BOM version in force; all its lines, marked, when it has none).
 * `listBoms` (every version) stays for the import checks.
 */
export async function listBomsInForce() {
  return (await bomLinesCostingReads(await listBoms())).map(({ versionInForce: _inForce, noVersionInForce, ...line }) => ({ ...line, noBomVersionInForce: noVersionInForce }));
}

export async function persistCableBomExcelCommit(args: {
  lines: CableBomRawMaterial[];
  replaceCableMaterialNumbers: string[];
  duplicateObservations?: Array<{
    cableMaterialNumber: string;
    rawMaterialCode: string;
    weightA: number;
    weightB: number;
    occurrenceCount: number;
    sourceWorksheet?: string;
    sourceFile?: string;
    sourceRowNumbers: number[];
    classification: string;
  }>;
  sourceFile?: string;
  actor: { id?: string; name?: string };
}): Promise<{ upserted: number; skippedDuplicates: number; batchRef: string }> {
  const prisma = requirePrisma();
  if (!args.lines.length) {
    const err = new Error('At least one BOM line is required.');
    (err as Error & { code: string }).code = 'VALIDATION_ERROR';
    throw err;
  }

  const cableNumbers = [...new Set(args.lines.map((l) => l.cableMaterialNumber.trim()))];
  const rmCodes = [...new Set(args.lines.map((l) => l.rawMaterial.trim().toUpperCase()))];

  const [cables, rms] = await Promise.all([
    prisma.cableMaster.findMany({
      where: { materialNumber: { in: cableNumbers } },
      select: { materialNumber: true },
    }),
    prisma.rawMaterial.findMany({
      where: { code: { in: rmCodes } },
      select: { code: true },
    }),
  ]);
  const cableSet = new Set(cables.map((c) => c.materialNumber.toLowerCase()));
  const rmSet = new Set(rms.map((r) => r.code.toUpperCase()));

  const invalid: string[] = [];
  for (const line of args.lines) {
    if (!cableSet.has(line.cableMaterialNumber.trim().toLowerCase())) {
      invalid.push(`Cable ${line.cableMaterialNumber} not in Cable Master`);
    }
    if (!rmSet.has(line.rawMaterial.trim().toUpperCase())) {
      invalid.push(`Raw Material ${line.rawMaterial} not in Raw Material Master`);
    }
    if (line.weight <= 0) {
      invalid.push(`Invalid weight for ${line.cableMaterialNumber}/${line.rawMaterial}`);
    }
  }
  if (invalid.length) {
    const err = new Error(invalid.slice(0, 5).join('; '));
    (err as Error & { code: string }).code = 'VALIDATION_ERROR';
    throw err;
  }

  const batchRef = `EXCEL-BOM-${Date.now()}`;
  const replaceSet = [
    ...new Set(args.replaceCableMaterialNumbers.map((c) => c.trim()).filter(Boolean)),
  ];

  await prisma.$transaction(
    async (tx) => {
      // R13-10A: a BOM that a quotation or an earlier cable version used is history: a file that would change or replace it is refused.
      const byCable = new Map<string, Array<{ rawMaterialCode: string; consumption: number; uom: string }>>();
      for (const line of args.lines) {
        const list = byCable.get(line.cableMaterialNumber) ?? [];
        list.push({ rawMaterialCode: line.rawMaterial, consumption: line.weight, uom: line.unitKm || 'kg' });
        byCable.set(line.cableMaterialNumber, list);
      }
      // This upload writes BOM version 1. A cable that is made with a later version would keep its BOM and the file would be lost in silence.
      const later = await tx.cableVersion.findFirst({ where: { cableMaterialNumber: { in: [...new Set([...replaceSet, ...byCable.keys()])] }, validTo: null, bomVersion: { versionNo: { gt: 1 } } }, select: { cableMaterialNumber: true, bomVersion: { select: { versionNo: true } } } });
      if (later) throw Object.assign(new Error(`Cable ${later.cableMaterialNumber} is made with version ${later.bomVersion!.versionNo} of its BOM, so this upload does not change it. Load the changed BOM through the cable import.`), { code: 'VALIDATION_ERROR' });
      for (const material of new Set([...replaceSet, ...byCable.keys()])) {
        // Replacing deletes what the file does not list; adding to a cable without replacing it changes only the lines it names.
        if (replaceSet.includes(material)) await assertUsedBomUnchanged(tx, material, 1, byCable.get(material) ?? null);
        else if (await bomVersionIsUsed(tx, material, 1)) {
          const stored = await tx.cableBomLine.findMany({ where: { cableMaterialNumber: material, bomVersion: 1 }, select: { rawMaterialCode: true, consumption: true, uom: true } });
          const same = (byCable.get(material) ?? []).every((l) => stored.some((s) => s.rawMaterialCode.toUpperCase() === l.rawMaterialCode.toUpperCase() && Math.abs(Number(s.consumption) - l.consumption) < 1e-9 && s.uom.toLowerCase() === l.uom.toLowerCase()));
          if (!same) await assertUsedBomUnchanged(tx, material, 1, []);
        }
      }
      if (replaceSet.length) {
        await tx.cableBomLine.deleteMany({
          where: {
            bomVersion: 1,
            cableMaterialNumber: { in: replaceSet },
          },
        });
      }

      for (const line of args.lines) {
        await tx.cableBomLine.upsert({
          where: {
            cableMaterialNumber_rawMaterialCode_bomVersion_processStage: {
              cableMaterialNumber: line.cableMaterialNumber,
              rawMaterialCode: line.rawMaterial,
              bomVersion: 1,
              processStage: '',
            },
          },
          create: {
            cableMaterialNumber: line.cableMaterialNumber,
            rawMaterialCode: line.rawMaterial,
            itemCode: line.itemCode || null,
            customerCode: line.customerCode || null,
            consumption: line.weight,
            uom: line.unitKm || 'kg',
            bomVersion: 1,
            status: line.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
            sourceBatch: line.sourceBatch || batchRef,
          },
          update: {
            itemCode: line.itemCode || null,
            customerCode: line.customerCode || null,
            consumption: line.weight,
            uom: line.unitKm || 'kg',
            status: line.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
            sourceBatch: line.sourceBatch || batchRef,
          },
        });
      }

      if (args.duplicateObservations?.length) {
        for (const obs of args.duplicateObservations) {
          const existing = await tx.bomDuplicateObservation.findMany({
            where: {
              cableMaterialNumber: obs.cableMaterialNumber,
              rawMaterialCode: obs.rawMaterialCode,
            },
            orderBy: { createdAt: 'asc' },
          });
          const payload = {
            weightA: obs.weightA,
            weightB: obs.weightB,
            occurrenceCount: obs.occurrenceCount,
            sourceWorksheet: obs.sourceWorksheet || null,
            sourceFile: obs.sourceFile || args.sourceFile || null,
            sourceRows: obs.sourceRowNumbers as Prisma.InputJsonValue,
            classification: obs.classification,
            sourceBatch: batchRef,
          };
          if (existing.length === 0) {
            await tx.bomDuplicateObservation.create({
              data: {
                cableMaterialNumber: obs.cableMaterialNumber,
                rawMaterialCode: obs.rawMaterialCode,
                ...payload,
              },
            });
            continue;
          }
          const keep = existing.find((row) => row.conflictId) || existing[0];
          await tx.bomDuplicateObservation.update({
            where: { id: keep.id },
            data: payload,
          });
          const extraIds = existing.filter((row) => row.id !== keep.id).map((row) => row.id);
          if (extraIds.length) {
            await tx.bomDuplicateObservation.deleteMany({ where: { id: { in: extraIds } } });
          }
        }
      }
    },
    { timeout: 900_000 }
  );

  await writeAudit({
    actorId: args.actor.id,
    actorName: args.actor.name,
    entity: 'CableBom',
    entityId: batchRef,
    action: 'BOM_CHANGE',
    newValue: {
      source: 'excel-method-b',
      upserted: args.lines.length,
      replaceCableCount: replaceSet.length,
      duplicateObservations: args.duplicateObservations?.length ?? 0,
      sourceFile: args.sourceFile,
    },
    message: `Excel Method-B BOM commit ${batchRef} (${args.lines.length} line(s))`,
  });

  if (isOfficialEnergyaCableMasterSource(args.sourceFile)) {
    const { stampOfficialImportedMasterValidation } = await import('./governanceRepository');
    await stampOfficialImportedMasterValidation({
      materialNumbers: [...new Set(args.lines.map((l) => l.cableMaterialNumber))],
      actor: args.actor,
      sourceFile: args.sourceFile,
      batchNumber: batchRef,
    });
  }

  return {
    upserted: args.lines.length,
    skippedDuplicates: args.duplicateObservations?.length ?? 0,
    batchRef,
  };
}

export async function listRawMaterials() {
  const prisma = requirePrisma();
  const rows = await prisma.rawMaterial.findMany({
    include: { prices: { orderBy: { createdAt: 'desc' }, take: 1 } },
    orderBy: { code: 'asc' },
  });
  return rows.map(rmFromRow);
}

export async function listDrums() {
  const prisma = requirePrisma();
  const rows = await prisma.drumMaster.findMany({ orderBy: { drumCode: 'asc' } });
  return rows.map(drumFromRow);
}

export async function listReference() {
  const prisma = requirePrisma();
  return prisma.cableParameter.findMany({ orderBy: [{ kind: 'asc' }, { code: 'asc' }] });
}

export async function listImportHistory() {
  const prisma = requirePrisma();
  return prisma.importBatch.findMany({
    orderBy: { importedDate: 'desc' },
    take: 100,
    include: { rows: true },
  });
}

export async function findImportByIdempotencyKey(idempotencyKey: string) {
  const prisma = requirePrisma();
  return prisma.importBatch.findUnique({ where: { idempotencyKey }, include: { rows: true } });
}

export async function findImportByBatchNumber(batchNumber: string) {
  const prisma = requirePrisma();
  return prisma.importBatch.findUnique({ where: { batchNumber }, include: { rows: true } });
}

export async function getImportReport(batchNumber: string) {
  const prisma = requirePrisma();
  const batch = await prisma.importBatch.findUnique({
    where: { batchNumber },
    include: { rows: { orderBy: { rowNumber: 'asc' } }, recordLinks: { orderBy: { createdAt: 'asc' } } },
  });
  if (!batch) return null;
  return {
    summary: {
      batchNumber: batch.batchNumber,
      sourceFile: batch.sourceFile,
      dataType: batch.dataType,
      status: batch.status,
      importedBy: batch.importedBy,
      importedDate: batch.importedDate,
      executedAt: batch.executedAt,
      approvedBy: batch.approvedBy,
      approvedAt: batch.approvedAt,
      workbookSha256: batch.workbookSha256,
      rowCount: batch.rowCount,
      successCount: batch.successCount,
      errorCount: batch.errorCount,
      warningCount: batch.warningCount,
      skippedCount: batch.skippedCount,
      rollbackSummary: batch.rollbackSummary,
      rolledBackAt: batch.rolledBackAt,
    },
    issues: batch.rows,
    applied: batch.recordLinks.map((link) => ({
      entityType: link.entityType,
      entityId: link.entityId,
      sourceKey: link.sourceKey,
      operation: link.operation,
      afterSha256: link.afterSha256,
      rolledBackAt: link.rolledBackAt,
    })),
    rollback: batch.recordLinks.map((link) => ({
      entityType: link.entityType,
      entityId: link.entityId,
      sourceKey: link.sourceKey,
      operation: link.operation,
      beforeJson: link.beforeJson,
      afterSha256: link.afterSha256,
      rolledBackAt: link.rolledBackAt,
    })),
  };
}

export async function approveImportBatch(
  batchNumber: string,
  actor: { id?: string; name?: string },
  reason?: string
) {
  const prisma = requirePrisma();
  const existing = await prisma.importBatch.findUnique({ where: { batchNumber } });
  if (!existing) return null;
  if (existing.status !== 'PREVIEWED') throw Object.assign(new Error('Only a PREVIEWED import can be approved.'), { code: 'IMPORT_NOT_PREVIEWED' });
  if (existing.errorCount > 0) throw Object.assign(new Error('An import with validation errors cannot be approved.'), { code: 'IMPORT_HAS_ERRORS' });
  const updated = await prisma.importBatch.update({
    where: { batchNumber },
    data: {
      approvedById: actor.id || null,
      approvedBy: actor.name || actor.id || 'api-user',
      approvedAt: new Date(),
      approvalReason: reason || null,
    },
    include: { rows: true },
  });
  appendAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'ImportBatch',
    entityId: batchNumber,
    action: 'IMPORT',
    newValue: { status: 'APPROVED', reason: reason || null, workbookSha256: existing.workbookSha256 },
    message: `Import ${batchNumber} approved for execution`,
  });
  return updated;
}

export async function createCable(input: MasterCableCatalogItem, actor: { id?: string; name?: string }) {
  const prisma = requirePrisma();
  const existing = await prisma.cableMaster.findUnique({ where: { materialNumber: input.cableCode } });
  if (existing) {
    const err = new Error('Cable material number already exists.');
    (err as Error & { code: string }).code = 'DUPLICATE_MATERIAL_NUMBER';
    throw err;
  }
  const sheet = cableSheetWriteData(input);
  const { values, record } = rederiveCableConstruction(sheet, null);
  const created = await prisma.cableMaster.create({
    data: { ...sheet, ...values },
  });
  await writeCableDerivedRecord(prisma, created.materialNumber, record, null);
  await writeAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'CableMaster',
    entityId: created.materialNumber,
    action: 'CREATE',
    newValue: created,
  });
  return cableFromRow(created);
}

export async function updateCable(
  materialNumber: string,
  input: Partial<MasterCableCatalogItem> & { status?: 'ACTIVE' | 'INACTIVE' },
  actor: { id?: string; name?: string }
) {
  const prisma = requirePrisma();
  const existing = await prisma.cableMaster.findUnique({ where: { materialNumber } });
  if (!existing) return null;
  const changedMeanwhile = () => Object.assign(new Error(`Cable ${materialNumber} changed after you opened it (for example an approved import). Nothing was saved. Reload it and edit again.`), { code: 'CONFLICT' });
  if (input.updatedAt && Date.parse(input.updatedAt) !== existing.updatedAt.getTime()) throw changedMeanwhile();
  const merged: MasterCableCatalogItem = {
    ...cableFromRow(existing),
    ...input,
    cableCode: materialNumber,
    authorityFields: cableUpdateAuthority(existing, input),
  };
  // Values filled from the old description follow a new one; values from a sheet or an edit stay.
  const sheet = cableSheetWriteData(merged);
  const previous = await readCableDerivedRecord(prisma, materialNumber);
  const { values, record } = rederiveCableConstruction(sheet, previous, sentConstructionKeys(input));
  // R13-10A: a change of the design or weight opens the next cable version (the database does it); who and why are handed to it here.
  const updated = await withCableVersionContext(prisma, { by: actor.name || actor.id || null, reason: 'Edited in the Cable Master' }, async (tx) => {
    // An edit writes every column, so it is written only over the cable it was worked out from.
    await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${materialNumber} FOR UPDATE`;
    if ((await tx.cableMaster.count({ where: { materialNumber, updatedAt: existing.updatedAt } })) !== 1) throw changedMeanwhile();
    return tx.cableMaster.update({
      where: { materialNumber },
      data: {
        ...sheet,
        ...values,
        status: input.status === 'INACTIVE' ? 'INACTIVE' : input.status === 'ACTIVE' ? 'ACTIVE' : existing.status,
      },
    });
  });
  await writeCableDerivedRecord(prisma, materialNumber, record, previous);
  const action =
    existing.status !== updated.status
      ? updated.status === 'INACTIVE'
        ? 'DEACTIVATE'
        : 'ACTIVATE'
      : 'UPDATE';
  await writeAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'CableMaster',
    entityId: materialNumber,
    action,
    oldValue: existing,
    newValue: updated,
  });
  return cableFromRow(updated);
}

/** The construction columns an edit sets itself: they are real values and are never re-derived. */
function sentConstructionKeys(input: Partial<MasterCableCatalogItem>): Set<CableDerivedKey> {
  const out = new Set<CableDerivedKey>();
  const has = (o: object | undefined, k: string) => Boolean(o) && Object.prototype.hasOwnProperty.call(o, k);
  const inputKey: Partial<Record<CableDerivedKey, keyof MasterCableCatalogItem>> = {
    voltage: 'voltageClass', conductor: 'conductor', conductorSize: 'crossSectionMm2', cores: 'cores', insulation: 'insulation',
    screen: 'screen', armour: 'armour', sheath: 'sheath', standard: 'standard', coreColour: 'coreColour', sheathColour: 'sheathColour',
  };
  for (const key of Object.keys(inputKey) as CableDerivedKey[]) {
    if (has(input.authorityFields, key) || has(input, inputKey[key] as string)) out.add(key);
  }
  return out;
}

/**
 * An edit changes only the construction fields it sends; every other stored column (insulation, screen,
 * colours, a filled conductor or size …) is kept instead of being reset from the legacy item shape.
 */
function cableUpdateAuthority(
  existing: Prisma.CableMasterGetPayload<object>,
  input: Partial<MasterCableCatalogItem>
): NonNullable<MasterCableCatalogItem['authorityFields']> {
  const sent = (key: keyof MasterCableCatalogItem) => Object.prototype.hasOwnProperty.call(input, key);
  const text = (value: unknown) => (value == null || String(value).trim() === '' ? null : String(value).trim());
  const authority = input.authorityFields;
  const pick = (key: Exclude<keyof NonNullable<MasterCableCatalogItem['authorityFields']>, 'uom'>, inputKey?: keyof MasterCableCatalogItem) => {
    if (authority && Object.prototype.hasOwnProperty.call(authority, key)) return text(authority[key]);
    if (inputKey && sent(inputKey)) return text(input[inputKey]);
    return existing[key];
  };
  const size = sent('crossSectionMm2')
    ? input.crossSectionMm2 != null && Number(input.crossSectionMm2) > 0
      ? String(input.crossSectionMm2)
      : null
    : existing.conductorSize;
  return {
    family: pick('family', 'family'),
    voltage: pick('voltage', 'voltageClass'),
    conductor: pick('conductor', 'conductor'),
    conductorSize: authority && 'conductorSize' in authority ? text(authority.conductorSize) : size,
    cores: pick('cores', 'cores'),
    insulation: pick('insulation', 'insulation'),
    screen: pick('screen', 'screen'),
    armour: pick('armour', 'armour'),
    sheath: pick('sheath', 'sheath'),
    sheathColour: pick('sheathColour', 'sheathColour'),
    coreColour: pick('coreColour', 'coreColour'),
    standard: pick('standard', 'standard'),
    uom: text(authority?.uom) ?? (sent('uom') ? text(input.uom) : existing.uom),
  };
}

export type CableConstructionBackfillResult = {
  dryRun: boolean;
  scanned: number;
  updatedCables: number;
  filled: Record<CableConstructionFillKey | 'coreColour' | 'sheathColour', number>;
  before: Record<CableConstructionFillKey | 'coreColour' | 'sheathColour', number>;
  after: Record<CableConstructionFillKey | 'coreColour' | 'sheathColour', number>;
};

const BACKFILL_FIELDS = [...CABLE_CONSTRUCTION_FILL_KEYS, 'coreColour', 'sheathColour'] as const;
const DERIVED_FIELDS: readonly CableDerivedKey[] = BACKFILL_FIELDS;

/**
 * One-off, idempotent: fills blank construction columns of every cable from its description, then blank
 * colour coding from same-construction siblings. Stored values are never changed; a second run changes nothing.
 */
export async function backfillCableConstructionFromDescriptions(
  options: { dryRun?: boolean; actor?: { id?: string; name?: string } } = {}
): Promise<CableConstructionBackfillResult> {
  const prisma = requirePrisma();
  const rows = await prisma.cableMaster.findMany({
    select: {
      materialNumber: true,
      description: true,
      family: true,
      voltage: true,
      conductor: true,
      conductorSize: true,
      cores: true,
      insulation: true,
      screen: true,
      armour: true,
      sheath: true,
      standard: true,
      coreColour: true,
      sheathColour: true,
    },
    orderBy: { materialNumber: 'asc' },
  });
  const countFilled = (list: readonly Record<string, unknown>[]) => {
    const out = {} as CableConstructionBackfillResult['before'];
    for (const field of BACKFILL_FIELDS) out[field] = list.filter((r) => !isBlankCableValue(r[field])).length;
    return out;
  };
  const before = countFilled(rows);
  // Values filled earlier from a description that has since changed are read again; real values stay.
  const previousRecords = await readCableDerivedRecords(prisma);
  const patches = new Map<string, Record<string, string | null>>();
  const records = new Map<string, ReturnType<typeof rederiveCableConstruction>['record']>();
  const filledRows = rows.map((row) => {
    const { values, record } = rederiveCableConstruction(row, previousRecords.get(row.materialNumber) ?? null);
    if (Object.keys(values).length) patches.set(row.materialNumber, { ...values });
    records.set(row.materialNumber, record);
    return { ...row, ...values };
  });
  const colours = inferCableColoursFromSiblings(filledRows);
  for (const [materialNumber, colour] of colours) {
    patches.set(materialNumber, { ...(patches.get(materialNumber) ?? {}), ...colour });
    const record = records.get(materialNumber);
    if (record) record.fields = { ...record.fields, ...colour };
  }
  const filled = {} as CableConstructionBackfillResult['filled'];
  for (const field of BACKFILL_FIELDS) filled[field] = 0;
  for (const patch of patches.values()) for (const [key, value] of Object.entries(patch)) if (value !== null) filled[key as keyof typeof filled] += 1;

  if (!options.dryRun) {
    const entries = [...patches.entries()];
    for (let i = 0; i < entries.length; i += 200) {
      await prisma.$transaction(
        async (tx) => {
          await setCableVersionContext(tx, { by: 'System (construction backfill)', reason: 'Construction values filled from the cable description' });
          for (const [materialNumber, data] of entries.slice(i, i + 200)) await tx.cableMaster.update({ where: { materialNumber }, data });
        },
        { timeout: 120_000 }
      );
    }
    const recordWrites = [...records.entries()]
      .map(([materialNumber, record]) => cableDerivedRecordWrite(prisma, materialNumber, record, previousRecords.get(materialNumber) ?? null))
      .filter((w): w is NonNullable<typeof w> => w !== null);
    for (let i = 0; i < recordWrites.length; i += 200) await prisma.$transaction(recordWrites.slice(i, i + 200));
  }
  if (!options.dryRun && patches.size) {
    await writeAudit({
      actorId: options.actor?.id,
      actorName: options.actor?.name || 'cable-construction-backfill',
      entity: 'CableMaster',
      entityId: 'CONSTRUCTION_FROM_DESCRIPTION',
      action: 'UPDATE',
      newValue: { updatedCables: patches.size, filled },
      message: `Filled blank construction columns of ${patches.size} cable(s) from their descriptions and sibling colour coding.`,
    });
  }
  const after = options.dryRun
    ? countFilled(rows.map((row) => ({ ...row, ...(patches.get(row.materialNumber) ?? {}) })))
    : countFilled(
        await prisma.cableMaster.findMany({
          select: Object.fromEntries(BACKFILL_FIELDS.map((f) => [f, true])) as Record<(typeof BACKFILL_FIELDS)[number], true>,
        })
      );
  return { dryRun: Boolean(options.dryRun), scanned: rows.length, updatedCables: patches.size, filled, before, after };
}

/** Only what the sheet (or the caller) provided; blanks stay null. */
function cableSheetWriteData(input: MasterCableCatalogItem) {
  const authority = input.authorityFields;
  return {
    materialNumber: input.cableCode,
    itemCode: input.itemCode,
    customerCode: input.customerCode,
    elandItemNumber: input.elandItemNumber || null,
    description: input.description,
    family: authority ? authority.family ?? null : input.family ?? null,
    voltage: authority ? authority.voltage ?? null : input.voltageClass || null,
    conductor: authority ? authority.conductor ?? null : input.conductor || null,
    cores: authority ? authority.cores ?? null : input.cores || null,
    conductorSize: authority
      ? authority.conductorSize ?? null
      : input.crossSectionMm2 != null && input.crossSectionMm2 > 0
        ? String(input.crossSectionMm2)
        : null,
    insulation: authority ? authority.insulation ?? null : input.insulation ?? null,
    screen: authority ? authority.screen ?? null : input.screen ?? null,
    armour: authority ? authority.armour ?? null : input.armour ?? null,
    sheath: authority ? authority.sheath ?? null : input.sheath ?? null,
    sheathColour: authority ? authority.sheathColour ?? null : input.sheathColour ?? null,
    coreColour: authority ? authority.coreColour ?? null : input.coreColour ?? null,
    standard: authority ? authority.standard ?? null : input.standard ?? null,
    diameter: input.outerDiameterMm,
    weight: input.approxWeightKgKm,
    uom: (authority?.uom || input.uom || 'CONFIGURATION_REQUIRED') as string,
    status: input.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    sourceBatch: input.sourceBatch || null,
    updatedBy: undefined as string | undefined,
  } satisfies Prisma.CableMasterUncheckedCreateInput;
}

/** R13-10A: a cable with more than its first version, or named by an inquiry or quotation line, is never deleted. */
async function cableHasHistoryOrUse(tx: Prisma.TransactionClient, materialNumber: string): Promise<boolean> {
  const [versions, inquiryLines, quotationLines] = await Promise.all([
    tx.cableVersion.count({ where: { cableMaterialNumber: materialNumber } }),
    tx.commercialInquiryLine.count({ where: { materialNumber } }),
    tx.commercialQuotationLine.count({ where: { materialNumber } }),
  ]);
  return versions > 1 || inquiryLines > 0 || quotationLines > 0;
}

export async function persistImportTransaction(args: {
  kind: 'cables' | 'boms' | 'drums' | 'raw_materials';
  batch: ImportBatchRecord;
  cables?: MasterCableCatalogItem[];
  boms?: CableBomRawMaterial[];
  drums?: DrumMasterRecord[];
  rawMaterials?: RawMaterialMasterRecord[];
  duplicateObservations?: Array<{
    cableMaterialNumber: string;
    rawMaterialCode: string;
    weightA: number;
    weightB: number;
    occurrenceCount: number;
    sourceWorksheet?: string;
    sourceFile?: string;
    sourceRowNumbers: number[];
    classification: string;
  }>;
  actor: { id?: string; name?: string };
}): Promise<void> {
  const prisma = requirePrisma();
  // A worker can crash after this transaction commits but before completeJob.
  // On lease recovery, the same payload must be treated as already applied.
  const existingCommit = args.batch.idempotencyKey
    ? await prisma.importBatch.findUnique({ where: { idempotencyKey: args.batch.idempotencyKey }, select: { status: true } })
    : await prisma.importBatch.findUnique({ where: { batchNumber: args.batch.batchNumber }, select: { status: true } });
  if (existingCommit?.status === 'COMMITTED') return;
  if (args.batch.errorCount > 0 || args.batch.status === 'REJECTED') {
    await persistImportBatchOnly(args.batch, 'REJECTED');
    return;
  }

  // Remote Postgres (Render) needs long interactive tx windows; BOM upserts ~4.8k rows.
  const txTimeoutMs = args.kind === 'boms' ? 900_000 : 180_000;
  let newCables = 0;
  await prisma.$transaction(async (tx) => {
    const committedBatch = await tx.importBatch.create({
      data: importBatchData(args.batch, 'COMMITTED'),
    });
    if (args.kind === 'cables') {
      await setCableVersionContext(tx, { by: args.actor.name || args.actor.id || null, reason: `Import ${args.batch.batchNumber}`, batch: args.batch.batchNumber });
    }
    if (args.kind === 'cables' && args.cables) {
      const derivedRecords = await readCableDerivedRecords(tx, args.cables.map((c) => c.cableCode));
      for (const cable of args.cables) {
        const write = cableSheetWriteData(cable);
        const existing = await tx.cableMaster.findUnique({ where: { materialNumber: cable.cableCode } });
        let written;
        // What the sheet gives is real data: never re-derived.
        const given = new Set(DERIVED_FIELDS.filter((k) => !isBlankCableValue(write[k])));
        if (!existing) {
          const { values, record } = rederiveCableConstruction(write, null, given);
          // Owner decision, 28 Dec: whatever the file, a new cable waits for the Technical Office manager or a Section Head.
          written = await tx.cableMaster.create({ data: { ...write, ...values, approvalStatus: CABLE_WAITS_AFTER_IMPORT, createdBy: args.actor.name || args.actor.id || null } });
          await writeCableDerivedRecord(tx, written.materialNumber, record, null);
          newCables += 1;
        } else {
          // A sheet value wins, then what is already stored, then what the description states.
          const kept = {
            ...write,
            family: write.family ?? existing.family,
            voltage: write.voltage ?? existing.voltage,
            conductor: write.conductor ?? existing.conductor,
            conductorSize: write.conductorSize ?? existing.conductorSize,
            cores: write.cores ?? existing.cores,
            insulation: write.insulation ?? existing.insulation,
            screen: write.screen ?? existing.screen,
            armour: write.armour ?? existing.armour,
            sheath: write.sheath ?? existing.sheath,
            sheathColour: write.sheathColour ?? existing.sheathColour,
            coreColour: write.coreColour ?? existing.coreColour,
            standard: write.standard ?? existing.standard,
          };
          // A changed description re-reads the values filled from the old one (not sheet values or edits).
          const previous = derivedRecords.get(cable.cableCode) ?? null;
          const { values, record } = rederiveCableConstruction(kept, previous, given);
          written = await tx.cableMaster.update({
            where: { materialNumber: cable.cableCode },
            data: { ...kept, ...values },
          });
          await writeCableDerivedRecord(tx, written.materialNumber, record, previous);
        }
        await createImportRecordLink(tx, committedBatch.id, 'CableMaster', written.materialNumber, cable.cableCode, existing ? 'UPDATE' : 'CREATE', existing, written);
      }
    }
    if (args.kind === 'raw_materials' && args.rawMaterials) {
      for (const rm of args.rawMaterials) {
        const sourcePriceDraft = rm.priceStatus === 'CONFIGURED' && rm.price != null;
        const hasApprovedPrice =
          (await tx.rawMaterialPrice.count({
            where: {
              rawMaterialCode: rm.rawMaterialCode,
              workflowStatus: 'APPROVED',
              status: 'ACTIVE',
              isCurrent: true,
            },
          })) > 0;
        const existing = await tx.rawMaterial.findUnique({ where: { code: rm.rawMaterialCode } });
        const written = await tx.rawMaterial.upsert({
          where: { code: rm.rawMaterialCode },
          create: {
            code: rm.rawMaterialCode,
            description: rm.description,
            shortDescription: rm.shortDescription || null,
            uom: rm.uom,
            category: rm.category || rm.materialType || null,
            pricingCategory: rm.pricingCategory || 'STANDARD_RAW_MATERIAL',
            metalType: rm.metalType || 'NONE',
            notes: rm.notes || null,
            supplier: rm.supplier || null,
            currency: rm.currency || null,
            priceStatus: hasApprovedPrice ? 'CONFIGURED' : 'PRICE_NOT_CONFIGURED',
            status: rm.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
            sourceBatch: rm.sourceBatch || null,
          },
          update: {
            description: rm.description,
            shortDescription: rm.shortDescription || null,
            uom: rm.uom,
            category: rm.category || rm.materialType || null,
            ...(rm.pricingCategory
              ? {
                pricingCategory: rm.pricingCategory,
                metalType: rm.metalType || 'NONE',
              }
              : {}),
            notes: rm.notes || null,
            supplier: rm.supplier || null,
            currency: rm.currency || null,
            priceStatus: hasApprovedPrice ? 'CONFIGURED' : 'PRICE_NOT_CONFIGURED',
            status: rm.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
            sourceBatch: rm.sourceBatch || null,
          },
        });
        await createImportRecordLink(tx, committedBatch.id, 'RawMaterial', written.code, rm.rawMaterialCode, existing ? 'UPDATE' : 'CREATE', existing, written);
        if (sourcePriceDraft) {
          const fromSource = rm.priceEffectiveFrom ? new Date(rm.priceEffectiveFrom) : null;
          const toSource = rm.priceEffectiveTo ? new Date(rm.priceEffectiveTo) : null;
          const datesValid = fromSource && !Number.isNaN(fromSource.getTime());
          const existingPrice = await tx.rawMaterialPrice.findFirst({
            where: { rawMaterialCode: rm.rawMaterialCode, isCurrent: true },
          });
          if (existingPrice) {
            if (existingPrice.workflowStatus !== 'APPROVED') {
              await tx.rawMaterialPrice.update({
                where: { id: existingPrice.id },
                data: {
                  price: rm.price,
                  currency: rm.currency || existingPrice.currency,
                  effectiveFrom: datesValid ? fromSource : existingPrice.effectiveFrom,
                  effectiveTo: toSource && !Number.isNaN(toSource.getTime()) ? toSource : existingPrice.effectiveTo,
                  temporalStatus: datesValid ? 'EFFECTIVE' : existingPrice.temporalStatus,
                  status: 'ACTIVE',
                  sourceBatch: rm.sourceBatch || existingPrice.sourceBatch,
                },
              });
            }
          } else {
            await tx.rawMaterialPrice.create({
              data: {
                rawMaterialCode: rm.rawMaterialCode,
                price: rm.price,
                currency: rm.currency || null,
                effectiveFrom: datesValid ? fromSource : null,
                effectiveTo: toSource && !Number.isNaN(toSource.getTime()) ? toSource : null,
                temporalStatus: datesValid ? 'EFFECTIVE' : 'DATA_REQUIRED',
                status: 'ACTIVE',
                sourceBatch: rm.sourceBatch || null,
              },
            });
          }
        }
      }
    }
    if (args.kind === 'boms' && args.boms) {
      // A cable that already has a BOM is never edited in place: the same lines change nothing, different lines become the next BOM version.
      const withBom = new Set((await tx.cableBomLine.findMany({ where: { cableMaterialNumber: { in: [...new Set(args.boms.map((b) => b.cableMaterialNumber))] } }, select: { cableMaterialNumber: true }, distinct: ['cableMaterialNumber'] })).map((l) => l.cableMaterialNumber));
      const existingByCable = new Map<string, CableBomRawMaterial[]>();
      for (const line of args.boms) if (withBom.has(line.cableMaterialNumber)) existingByCable.set(line.cableMaterialNumber, [...(existingByCable.get(line.cableMaterialNumber) ?? []), line]);
      for (const [material, lines] of existingByCable) {
        await applyLegacyBomToExistingCable(
          tx,
          material,
          lines.filter((l) => l.status !== 'INACTIVE').map((l) => ({ rawMaterialCode: l.rawMaterial, consumption: l.weight, uom: l.unitKm })),
          { id: committedBatch.id, fileName: args.batch.sourceFile || args.batch.batchNumber },
          { name: args.actor.name ?? null, id: args.actor.id ?? null }
        );
      }
      await writeImportedBomLines({
        boms: args.boms.filter((b) => !withBom.has(b.cableMaterialNumber)),
        batchNumber: args.batch.batchNumber,
        createChunk: (data) => tx.cableBomLine.createMany({ data, skipDuplicates: true }),
        readBatchLines: (sourceBatch) => tx.cableBomLine.findMany({ where: { sourceBatch } }),
        linkLine: (line, sourceKey) => createImportRecordLink(tx, committedBatch.id, 'CableBomLine', line.id, sourceKey, 'CREATE', null, line),
      });
    }
    if (args.kind === 'boms' && args.duplicateObservations) {
      for (const obs of args.duplicateObservations) {
        const existing = await tx.bomDuplicateObservation.findMany({
          where: {
            cableMaterialNumber: obs.cableMaterialNumber,
            rawMaterialCode: obs.rawMaterialCode,
          },
          orderBy: { createdAt: 'asc' },
        });
        const payload = {
          weightA: obs.weightA,
          weightB: obs.weightB,
          occurrenceCount: obs.occurrenceCount,
          sourceWorksheet: obs.sourceWorksheet || null,
          sourceFile: obs.sourceFile || args.batch.sourceFile,
          sourceRows: obs.sourceRowNumbers as Prisma.InputJsonValue,
          classification: obs.classification,
          sourceBatch: args.batch.batchNumber,
        };
        if (existing.length === 0) {
          await tx.bomDuplicateObservation.create({
            data: {
              cableMaterialNumber: obs.cableMaterialNumber,
              rawMaterialCode: obs.rawMaterialCode,
              ...payload,
            },
          });
          continue;
        }
        const keep = existing.find((row) => row.conflictId) || existing[0];
        await tx.bomDuplicateObservation.update({
          where: { id: keep.id },
          data: payload,
        });
        const extraIds = existing.filter((row) => row.id !== keep.id).map((row) => row.id);
        if (extraIds.length) {
          await tx.bomDuplicateObservation.deleteMany({ where: { id: { in: extraIds } } });
        }
      }
    }
    if (args.kind === 'drums' && args.drums) {
      for (const drum of args.drums) {
        const existing = await tx.drumMaster.findUnique({ where: { drumCode: drum.drumCode } });
        const written = await tx.drumMaster.upsert({
          where: { drumCode: drum.drumCode },
          create: {
            drumCode: drum.drumCode,
            drumType: drum.drumType || null,
            description: drum.description || null,
            flange: drum.flange,
            barrel: drum.barrel,
            barrelWidth: drum.barrelWidth ?? null,
            innerWidth: drum.innerWidth,
            outerWidth: drum.outerWidth,
            usableWidth: drum.usableWidth ?? null,
            capacity: drum.capacity,
            // MaxLoad = permitted cable payload kg. Import maps Capacity → MaxLoad when TO rule applies.
            maxWeight: drum.maxWeight ?? null,
            clearanceMm: drum.clearanceMm ?? null,
            emptyDrumNetWeightKg: drum.emptyDrumNetWeightKg ?? null,
            laggedEmptyDrumNetWeightKg: drum.laggedEmptyDrumNetWeightKg ?? null,
            laggedOuterDiameterMm: drum.laggedOuterDiameterMm ?? null,
            laggedOuterWidthMm: drum.laggedOuterWidthMm ?? null,
            capacityUom: 'CONFIGURATION_REQUIRED',
            dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE',
            status: drum.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
            sourceBatch: drum.sourceBatch || null,
          },
          update: {
            ...(drum.drumType ? { drumType: drum.drumType } : {}),
            ...(drum.description ? { description: drum.description } : {}),
            flange: drum.flange,
            barrel: drum.barrel,
            ...(drum.barrelWidth != null ? { barrelWidth: drum.barrelWidth } : {}),
            innerWidth: drum.innerWidth,
            outerWidth: drum.outerWidth,
            ...(drum.usableWidth != null ? { usableWidth: drum.usableWidth } : {}),
            capacity: drum.capacity,
            ...(drum.maxWeight != null ? { maxWeight: drum.maxWeight } : {}),
            ...(drum.clearanceMm != null ? { clearanceMm: drum.clearanceMm } : {}),
            ...(drum.emptyDrumNetWeightKg != null ? { emptyDrumNetWeightKg: drum.emptyDrumNetWeightKg } : {}),
            // R13-7B: a blank lagged cell in the file leaves what is stored; a number replaces it.
            ...(drum.laggedEmptyDrumNetWeightKg != null ? { laggedEmptyDrumNetWeightKg: drum.laggedEmptyDrumNetWeightKg } : {}),
            ...(drum.laggedOuterDiameterMm != null ? { laggedOuterDiameterMm: drum.laggedOuterDiameterMm } : {}),
            ...(drum.laggedOuterWidthMm != null ? { laggedOuterWidthMm: drum.laggedOuterWidthMm } : {}),
            status: drum.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
            sourceBatch: drum.sourceBatch || null,
          },
        });
        await createImportRecordLink(tx, committedBatch.id, 'DrumMaster', written.drumCode, drum.drumCode, existing ? 'UPDATE' : 'CREATE', existing, written);
      }
    }
  }, { timeout: txTimeoutMs });

  if (
    (args.kind === 'cables' || args.kind === 'boms') &&
    isOfficialEnergyaCableMasterSource(args.batch.sourceFile)
  ) {
    const { stampOfficialImportedMasterValidation } = await import('./governanceRepository');
    const materialNumbers =
      args.kind === 'cables'
        ? (args.cables || []).map((c) => c.cableCode)
        : [...new Set((args.boms || []).map((b) => b.cableMaterialNumber))];
    await stampOfficialImportedMasterValidation({
      materialNumbers,
      actor: args.actor,
      sourceFile: args.batch.sourceFile,
      batchNumber: args.batch.batchNumber,
    });
  }

  if (args.kind === 'cables') {
    // Colour coding comes from sibling cables, so it can only be filled once the whole batch is stored.
    try {
      await backfillCableConstructionFromDescriptions({ actor: args.actor });
    } catch (err) {
      console.warn('[CableMaster] construction backfill after import failed; run scripts/backfillCableConstruction.ts', err);
    }
  }

  const entity =
    args.kind === 'cables'
      ? 'CableMaster'
      : args.kind === 'boms'
        ? 'CableBom'
        : args.kind === 'drums'
          ? 'DrumMaster'
          : 'RawMaterial';
  const action =
    args.kind === 'boms' ? 'BOM_CHANGE' : args.kind === 'drums' ? 'DRUM_CHANGE' : args.kind === 'raw_materials' ? 'PRICE_CHANGE' : 'IMPORT';
  await writeAudit({
    actorId: args.actor.id,
    actorName: args.actor.name,
    entity,
    entityId: args.batch.batchNumber,
    action: args.kind === 'cables' ? 'IMPORT' : action,
    newValue: { kind: args.kind, successCount: args.batch.successCount },
    message: `Import ${args.batch.batchNumber} committed`,
  });

  if (newCables > 0) {
    const { tellImportedCablesWait } = await import('./cableLibrary/importedCablesWaiting');
    await tellImportedCablesWait(args.actor, { batchId: args.batch.batchNumber, fileName: args.batch.sourceFile, cables: newCables });
  }
}

export async function persistImportBatchOnly(batch: ImportBatchRecord, status: 'PREVIEWED' | 'COMMITTED' | 'REJECTED') {
  const prisma = getPrisma();
  if (!prisma) return;
  await prisma.importBatch.create({ data: importBatchData(batch, status) });
}

function importBatchData(batch: ImportBatchRecord, status: 'PREVIEWED' | 'COMMITTED' | 'ROLLED_BACK' | 'REJECTED') {
  return {
    batchNumber: batch.batchNumber,
    sourceFile: batch.sourceFile,
    importedBy: batch.importedBy,
    importedDate: new Date(batch.importedDate),
    dataType: batch.dataType,
    rowCount: batch.rowCount,
    successCount: batch.successCount,
    errorCount: batch.errorCount,
    warningCount: batch.warningCount,
    skippedCount: batch.skippedCount || 0,
    status,
    workbookSha256: batch.workbookSha256 || null,
    idempotencyKey: batch.idempotencyKey || null,
    jobId: batch.jobId || null,
    executedAt: batch.executedAt ? new Date(batch.executedAt) : null,
    approvedById: batch.approvedById || null,
    approvedBy: batch.approvedBy || null,
    approvedAt: batch.approvedAt ? new Date(batch.approvedAt) : null,
    approvalReason: batch.approvalReason || null,
    errorsJson: jsonSafe(batch.errors) ?? [],
    warningsJson: jsonSafe([...(batch.warnings || []), ...(batch.information || [])]) ?? [],
    rows: {
      create: [
        ...batch.errors.map((e) => ({
          rowNumber: e.rowNumber,
          severity: 'ERROR',
          field: e.field,
          code: e.code,
          message: e.message,
        })),
        ...batch.warnings.map((e) => ({
          rowNumber: e.rowNumber,
          severity: 'WARNING',
          field: e.field,
          code: e.code,
          message: e.message,
        })),
        ...(batch.information || []).map((e) => ({
          rowNumber: e.rowNumber,
          severity: 'INFORMATION',
          field: e.field,
          code: e.code,
          message: e.message,
        })),
        ...(batch.skipped || []).map((e) => ({
          rowNumber: e.rowNumber,
          severity: 'SKIPPED',
          field: e.field,
          code: e.code,
          message: e.message,
        })),
      ].slice(0, 500),
    },
  } satisfies Prisma.ImportBatchCreateInput;
}

async function writeAudit(entry: {
  actorId?: string;
  actorName?: string;
  entity: string;
  entityId: string;
  action: 'CREATE' | 'UPDATE' | 'ACTIVATE' | 'DEACTIVATE' | 'IMPORT' | 'PRICE_CHANGE' | 'BOM_CHANGE' | 'DRUM_CHANGE';
  oldValue?: unknown;
  newValue?: unknown;
  message?: string;
}) {
  appendAudit(entry);
  const prisma = getPrisma();
  if (!prisma) return;
  await prisma.auditEvent.create({
    data: {
      actorId: entry.actorId,
      actorName: entry.actorName,
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      oldValue: jsonSafe(entry.oldValue),
      newValue: jsonSafe(entry.newValue),
      message: entry.message,
    },
  });
}

function jsonSafe(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function recordSha256(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value === undefined ? null : JSON.parse(JSON.stringify(value)))).digest('hex');
}

async function createImportRecordLink(
  tx: any,
  batchId: string,
  entityType: string,
  entityId: string,
  sourceKey: string,
  operation: 'CREATE' | 'UPDATE',
  before: unknown,
  after: unknown,
) {
  await tx.importRecordLink.create({
    data: {
      batchId,
      entityType,
      entityId,
      sourceKey,
      operation,
      beforeJson: jsonSafe(before),
      afterSha256: recordSha256(after),
    },
  });
}

export class ImportRollbackError extends Error {
  constructor(public readonly code: 'IMPORT_ROLLBACK_UNAVAILABLE' | 'IMPORT_ROLLBACK_CONFLICT', message: string) {
    super(message);
    this.name = 'ImportRollbackError';
  }
}

function rollbackData(value: Prisma.JsonValue): Record<string, unknown> {
  const parsed = value as Record<string, unknown>;
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...data } = parsed;
  return data;
}

export async function rollbackImportBatch(batchNumber: string, actor: { id?: string; name?: string }) {
  const prisma = requirePrisma();
  const batch = await prisma.importBatch.findUnique({
    where: { batchNumber },
    include: { recordLinks: { orderBy: { createdAt: 'asc' } } },
  });
  if (!batch || batch.status !== 'COMMITTED' || batch.recordLinks.length === 0) {
    throw new ImportRollbackError('IMPORT_ROLLBACK_UNAVAILABLE', `Import ${batchNumber} has no committed rollback record.`);
  }

  const result = await prisma.$transaction(async (tx) => {
    let restored = 0;
    const conflicts: Array<{ entityType: string; entityId: string; reason: string }> = [];
    await setCableVersionContext(tx, { by: 'Import rollback', reason: `Import ${batchNumber} rolled back`, batch: batchNumber });
    for (const link of batch.recordLinks) {
      const current = link.entityType === 'CableMaster'
        ? await tx.cableMaster.findUnique({ where: { materialNumber: link.entityId } })
        : link.entityType === 'RawMaterial'
          ? await tx.rawMaterial.findUnique({ where: { code: link.entityId } })
          : link.entityType === 'DrumMaster'
            ? await tx.drumMaster.findUnique({ where: { drumCode: link.entityId } })
            : await tx.cableBomLine.findUnique({ where: { id: link.entityId } });
      if (!current || recordSha256(current) !== link.afterSha256) {
        conflicts.push({ entityType: link.entityType, entityId: link.entityId, reason: 'Record changed after import or no longer exists.' });
        continue;
      }
      if (link.operation === 'CREATE') {
        if (link.entityType === 'CableBomLine' && (await bomVersionIsUsed(tx, (current as { cableMaterialNumber: string }).cableMaterialNumber, (current as { bomVersion: number }).bomVersion))) {
          conflicts.push({ entityType: link.entityType, entityId: link.entityId, reason: 'The BOM is used by a quotation or an earlier cable version, so it is kept.' });
          continue;
        }
        if (link.entityType === 'CableMaster' && (await cableHasHistoryOrUse(tx, link.entityId))) {
          // R13-10A: a cable that has been changed or used (versions, lines, quotations) is history: it is never deleted.
          conflicts.push({ entityType: link.entityType, entityId: link.entityId, reason: 'The cable has versions or is used on a quotation, so it is kept.' });
          continue;
        }
        if (link.entityType === 'CableMaster') {
          // O51 (23 Dec): the round has no deletes. A cable the rolled-back import created is set INACTIVE and keeps its version 1 (and its BOM link).
          await tx.cableMaster.update({ where: { materialNumber: link.entityId }, data: { status: 'INACTIVE', updatedBy: actor.name || 'Import rollback' } });
        } else if (link.entityType === 'RawMaterial') await tx.rawMaterial.delete({ where: { code: link.entityId } });
        else if (link.entityType === 'DrumMaster') await tx.drumMaster.delete({ where: { drumCode: link.entityId } });
        else await tx.cableBomLine.delete({ where: { id: link.entityId } });
      } else if (link.beforeJson) {
        const data = rollbackData(link.beforeJson);
        if (link.entityType === 'CableMaster') await tx.cableMaster.update({ where: { materialNumber: link.entityId }, data: data as any });
        else if (link.entityType === 'RawMaterial') await tx.rawMaterial.update({ where: { code: link.entityId }, data: data as any });
        else if (link.entityType === 'DrumMaster') await tx.drumMaster.update({ where: { drumCode: link.entityId }, data: data as any });
      }
      await tx.importRecordLink.update({ where: { id: link.id }, data: { rolledBackAt: new Date() } });
      restored += 1;
    }
    // R13-10A: a cable that already had a BOM got the next BOM version from this import (never an edit in place). No record link
    // undoes that, so the rollback names those cables.
    const keptBomVersions = (
      await tx.bomVersion.findMany({
        where: { source: 'CABLE_IMPORT', sourceJobId: batch.id },
        orderBy: [{ cableMaterialNumber: 'asc' }, { versionNo: 'asc' }],
        select: { cableMaterialNumber: true, versionNo: true },
      })
    ).map((v) => ({ materialNumber: v.cableMaterialNumber, bomVersionNo: v.versionNo }));
    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'ROLLED_BACK',
        rolledBackAt: new Date(),
        rollbackSummary: { restored, conflicts, keptBomVersions },
      },
    });
    return { restored, conflicts, keptBomVersions };
  });
  await writeAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'ImportBatch',
    entityId: batchNumber,
    action: 'IMPORT',
    newValue: result,
    message: `Import ${batchNumber} rollback completed`,
  });
  return result;
}

export async function createRawMaterial(
  input: {
    code: string;
    description: string;
    shortDescription?: string;
    uom: string;
    category?: string;
    pricingCategory?: string;
    metalType?: string;
    notes?: string;
    supplier?: string;
    currency?: string;
    status?: 'ACTIVE' | 'INACTIVE';
  },
  actor: { id?: string; name?: string }
) {
  const prisma = requirePrisma();
  const { validateRawMaterialClassification, normalizePricingCategoryInput, normalizeMetalType } = await import(
    '../domain/rawMaterialClassification'
  );
  const pricingCategory = normalizePricingCategoryInput(input.pricingCategory);
  const metalType = normalizeMetalType(input.metalType);
  const classification = validateRawMaterialClassification({ pricingCategory, metalType });
  if (classification.ok === false) {
    const err = new Error(classification.message);
    (err as Error & { code: string }).code = classification.code;
    throw err;
  }
  const existing = await prisma.rawMaterial.findUnique({ where: { code: input.code } });
  if (existing) {
    const err = new Error('Raw Material code already exists.');
    (err as Error & { code: string }).code = 'DUPLICATE_RAW_MATERIAL';
    throw err;
  }
  const created = await prisma.rawMaterial.create({
    data: {
      code: input.code,
      description: input.description,
      shortDescription: input.shortDescription?.trim() || null,
      uom: input.uom,
      category: input.category || null,
      pricingCategory,
      metalType,
      notes: input.notes?.trim() || null,
      supplier: input.supplier || null,
      currency: input.currency || null,
      priceStatus: 'PRICE_NOT_CONFIGURED',
      status: input.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    },
    include: { prices: true },
  });
  await writeAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'RawMaterial',
    entityId: created.code,
    action: 'CREATE',
    newValue: created,
  });
  return rmFromRow(created);
}

export async function updateRawMaterial(
  code: string,
  input: Partial<{
    description: string;
    shortDescription: string;
    uom: string;
    category: string;
    pricingCategory: string;
    metalType: string;
    notes: string;
    supplier: string;
    currency: string;
    status: 'ACTIVE' | 'INACTIVE';
  }>,
  actor: { id?: string; name?: string }
) {
  const prisma = requirePrisma();
  const { validateRawMaterialClassification, normalizePricingCategoryInput, normalizeMetalType } = await import(
    '../domain/rawMaterialClassification'
  );
  const existing = await prisma.rawMaterial.findUnique({ where: { code }, include: { prices: { take: 1 } } });
  if (!existing) return null;
  const pricingCategory = normalizePricingCategoryInput(input.pricingCategory ?? existing.pricingCategory);
  const metalType = normalizeMetalType(input.metalType ?? existing.metalType);
  const classification = validateRawMaterialClassification({ pricingCategory, metalType });
  if (classification.ok === false) {
    const err = new Error(classification.message);
    (err as Error & { code: string }).code = classification.code;
    throw err;
  }
  const updated = await prisma.rawMaterial.update({
    where: { code },
    data: {
      description: input.description ?? existing.description,
      shortDescription:
        input.shortDescription !== undefined ? input.shortDescription.trim() || null : existing.shortDescription,
      uom: input.uom ?? existing.uom,
      category: input.category !== undefined ? input.category : existing.category,
      pricingCategory,
      metalType,
      notes: input.notes !== undefined ? input.notes.trim() || null : existing.notes,
      supplier: input.supplier !== undefined ? input.supplier : existing.supplier,
      currency: input.currency !== undefined ? input.currency : existing.currency,
      status: input.status === 'INACTIVE' ? 'INACTIVE' : input.status === 'ACTIVE' ? 'ACTIVE' : existing.status,
    },
    include: { prices: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  await writeAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'RawMaterial',
    entityId: code,
    action: 'UPDATE',
    oldValue: existing,
    newValue: updated,
  });
  return rmFromRow(updated);
}

/** Classify copper/aluminium RMs in place. Never creates codes, cables, BOM lines, or prices. */
export async function classifySuggestedRawMaterials(
  actor: { id?: string; name?: string },
  options?: { onlyUnclassified?: boolean }
) {
  const prisma = requirePrisma();
  const { suggestedClassificationFromCode, normalizePricingCategoryInput } = await import(
    '../domain/rawMaterialClassification'
  );
  const materials = await prisma.rawMaterial.findMany({
    select: { code: true, description: true, uom: true, pricingCategory: true, metalType: true },
  });
  const onlyUnclassified = options?.onlyUnclassified !== false;
  let copper = 0;
  let aluminium = 0;
  let skippedStandard = 0;
  let unchanged = 0;
  let reverted = 0;
  const updatedCodes: string[] = [];
  for (const rm of materials) {
    const suggested = suggestedClassificationFromCode(rm.code, rm.description, rm.uom);
    const current = normalizePricingCategoryInput(rm.pricingCategory);
    if (
      current !== 'STANDARD_RAW_MATERIAL' &&
      suggested.pricingCategory === 'STANDARD_RAW_MATERIAL'
    ) {
      await updateRawMaterial(
        rm.code,
        { pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE' },
        actor
      );
      reverted += 1;
      updatedCodes.push(rm.code);
      continue;
    }
    if (suggested.pricingCategory === 'STANDARD_RAW_MATERIAL') {
      skippedStandard += 1;
      continue;
    }
    if (onlyUnclassified && current !== 'STANDARD_RAW_MATERIAL') {
      unchanged += 1;
      continue;
    }
    if (rm.pricingCategory === suggested.pricingCategory && rm.metalType === suggested.metalType) {
      unchanged += 1;
      continue;
    }
    await updateRawMaterial(
      rm.code,
      { pricingCategory: suggested.pricingCategory, metalType: suggested.metalType },
      actor
    );
    updatedCodes.push(rm.code);
    if (suggested.pricingCategory === 'MARKET_METAL_COPPER') copper += 1;
    else aluminium += 1;
  }
  return {
    scanned: materials.length,
    copper,
    aluminium,
    skippedStandard,
    unchanged,
    reverted,
    updatedCodes,
  };
}

export async function appendRawMaterialPrice(
  code: string,
  input: { price: number | null; currency?: string; effectiveFrom?: string | null; effectiveTo?: string | null },
  actor: { id?: string; name?: string }
) {
  const prisma = requirePrisma();
  const rm = await prisma.rawMaterial.findUnique({ where: { code } });
  if (!rm) return null;
  if (input.price == null) {
    await prisma.rawMaterial.update({ where: { code }, data: { priceStatus: 'PRICE_NOT_CONFIGURED' } });
    return { priceStatus: 'PRICE_NOT_CONFIGURED' as const, created: false };
  }
  const fromSource = input.effectiveFrom ? new Date(input.effectiveFrom) : null;
  const datesValid = Boolean(fromSource && !Number.isNaN(fromSource.getTime()));
  const created = await prisma.rawMaterialPrice.create({
    data: {
      rawMaterialCode: code,
      price: input.price,
      currency: input.currency || rm.currency,
      effectiveFrom: datesValid ? fromSource : null,
      effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null,
      temporalStatus: datesValid ? 'EFFECTIVE' : 'DATA_REQUIRED',
      status: 'ACTIVE',
    },
  });
  await prisma.rawMaterial.update({ where: { code }, data: { priceStatus: 'PRICE_NOT_CONFIGURED' } });
  await writeAudit({
    actorId: actor.id,
    actorName: actor.name,
    entity: 'RawMaterial',
    entityId: code,
    action: 'PRICE_CHANGE',
    newValue: created,
    message: datesValid ? 'Price history row with source dates' : 'Price history row without invented dates (DATA_REQUIRED)',
  });
  return created;
}

export async function cableUniquenessReport() {
  const prisma = requirePrisma();
  const cables = await prisma.cableMaster.findMany({
    select: { materialNumber: true, itemCode: true, customerCode: true, status: true },
  });
  const countBy = (key: (c: (typeof cables)[number]) => string) => {
    const map = new Map<string, number>();
    cables.forEach((c) => {
      const k = key(c).toLowerCase();
      map.set(k, (map.get(k) || 0) + 1);
    });
    const duplicates = [...map.entries()].filter(([, n]) => n > 1);
    return { distinct: map.size, duplicateKeys: duplicates.length, duplicateExamples: duplicates.slice(0, 20) };
  };
  return {
    total: cables.length,
    active: cables.filter((c) => c.status === 'ACTIVE').length,
    materialNumber: { rule: 'unique (natural key)', ...countBy((c) => c.materialNumber) },
    itemCode: { rule: 'NOT globally unique in ENERGYA source', ...countBy((c) => c.itemCode) },
    customerCode: { rule: 'NOT globally unique in ENERGYA source', ...countBy((c) => c.customerCode) },
  };
}

export async function listBomDuplicateObservations() {
  const prisma = requirePrisma();
  return prisma.bomDuplicateObservation.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
}

export async function masterDataReadiness() {
  const prisma = getPrisma();
  const { inspectOfficialSourceAvailability } = await import('../services/officialSourceInspector');
  const official = inspectOfficialSourceAvailability();
  if (!prisma) {
    return {
      official,
      postgresql: false,
      cables: 0,
      activeCables: 0,
      bomLines: 0,
      rawMaterials: 0,
      pricesConfigured: 0,
      pricesNotConfigured: 0,
      priceRowsWithDataRequiredDates: 0,
      bomDuplicateObservations: 0,
    };
  }
  const [cables, activeCables, bomLines, rawMaterials, pricesNotConfigured, priceRowsWithDataRequiredDates, bomDuplicateObservations] =
    await Promise.all([
      prisma.cableMaster.count(),
      prisma.cableMaster.count({ where: { status: 'ACTIVE' } }),
      prisma.cableBomLine.count(),
      prisma.rawMaterial.count(),
      prisma.rawMaterial.count({ where: { priceStatus: 'PRICE_NOT_CONFIGURED' } }),
      prisma.rawMaterialPrice.count({ where: { temporalStatus: 'DATA_REQUIRED' } }),
      prisma.bomDuplicateObservation.count(),
    ]);
  return {
    official,
    postgresql: true,
    cables,
    activeCables,
    bomLines,
    rawMaterials,
    pricesConfigured: rawMaterials - pricesNotConfigured,
    pricesNotConfigured,
    priceRowsWithDataRequiredDates,
    bomDuplicateObservations,
    costing: 'NOT_IMPLEMENTED',
    drumOptimization: 'CONFIGURATION_REQUIRED',
  };
}

export async function increment5Readiness() {
  const base = await masterDataReadiness();
  const { engineeringMappingCounts, bomConflictCounts } = await import('./governanceRepository');
  let engineering: any = { total: 0, complete: 0, partial: 0, missing: 0, businessDecisionRequired: 0 };
  let bom: any = { totalLines: base.bomLines, validLines: base.bomLines, conflictGroups: 0, resolved: 0, unresolved: 0 };
  try {
    engineering = await engineeringMappingCounts();
    bom = await bomConflictCounts();
  } catch {
    /* mappings not populated yet */
  }
  return {
    ...base,
    cableMaster: { total: engineering.total || base.cables, active: base.activeCables },
    engineeringMapping: engineering,
    bom: {
      totalLines: bom.importedBomLines || base.bomLines,
      validLines: bom.importedBomLines || base.bomLines,
      conflictGroups: bom.conflictGroups || 0,
      resolved: bom.resolved || 0,
      unresolved: bom.unresolvedConflicts || bom.unresolved || 0,
      ...bom,
    },
    rawMaterials: {
      total: base.rawMaterials,
      priceConfigured: base.pricesConfigured,
      priceNotConfigured: base.pricesNotConfigured,
    },
    costing: 'NOT_IMPLEMENTED',
    drumOptimization: 'CONFIGURATION_REQUIRED',
  };
}
