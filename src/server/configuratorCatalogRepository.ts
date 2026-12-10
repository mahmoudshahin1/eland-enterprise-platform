import type { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { cableSearchWhere } from './masterDataRepository';
import { cableFromRow } from './masterDataDto';
import { mergeCableConstructionDisplay } from '../domain/customerCableCatalog';
import { cableMatchesConfig, type CableMasterSnapshot } from '../domain/cableAuthority';
import type { ConfiguratorCatalogFilter } from '../domain/cableConfigurator/cableConfiguratorCatalog';

/**
 * Cable Master reads for the configurator: the customer's whole catalog (no page cap) and the exact matches of a
 * configured cable. Visibility is always GLOBAL plus the customer's own CUSTOMER_ONLY cables; test cables are excluded
 * for customers. Reads only.
 */

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

type CableMasterRow = Parameters<typeof cableFromRow>[0];

/** The Cable Master reads the customer catalog needs (the Prisma client in production). */
export interface CustomerCatalogReader {
  cableMaster: {
    findMany(args: { where: Prisma.CableMasterWhereInput; orderBy: { materialNumber: 'asc' } }): Promise<CableMasterRow[]>;
  };
}

/** Every ACTIVE cable the customer may see, with its total. Replaces the old 50-row customer page. */
export async function listConfiguratorCatalogForCustomer(
  customerMasterIds: string[],
  reader: CustomerCatalogReader = requirePrisma() as unknown as CustomerCatalogReader
) {
  const where = cableSearchWhere({ excludeTestCables: true, customerMasterIds });
  const rows = await reader.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' } });
  return { total: rows.length, page: 1, pageSize: rows.length, cables: rows.map(cableFromRow) };
}

/** Number of catalog cables the actor can match against (customer scope, or the whole active master). */
export async function countConfiguratorCatalog(customerMasterIds: string[] | null): Promise<number> {
  return requirePrisma().cableMaster.count({
    where: cableSearchWhere({ excludeTestCables: true, customerMasterIds }),
  });
}

export interface ConfiguratorCatalogMatch {
  materialNumber: string;
  description: string;
  weightKgKm: number | null;
  outerDiameterMm: number | null;
}

const ENGINEERING_FIELDS = ['family', 'voltage', 'conductor', 'conductorSize', 'cores', 'insulation', 'screen', 'armour', 'sheath'] as const;

type EngineeringValues = Record<(typeof ENGINEERING_FIELDS)[number], string | null>;

/** The reads the catalog match needs (the Prisma client in production). */
export interface CatalogMatchReader {
  cableMaster: {
    findMany(args: { where: Prisma.CableMasterWhereInput; orderBy: { materialNumber: 'asc' } }): Promise<
      Array<
        EngineeringValues & {
          id: string;
          materialNumber: string;
          itemCode: string;
          customerCode: string;
          description: string;
          status: string;
          weight: unknown;
          diameter: unknown;
        }
      >
    >;
  };
  cableEngineeringMapping: {
    findMany(args: { where: { status: 'APPROVED'; isCurrent: true } }): Promise<Array<Partial<EngineeringValues> & { materialNumber: string }>>;
  };
}

/** Every catalog cable of the actor's scope as a match snapshot (approved engineering mapping applied). */
export async function loadConfiguratorCatalogSnapshots(
  scope: { customerMasterIds: string[] | null },
  reader: CatalogMatchReader = requirePrisma() as unknown as CatalogMatchReader
): Promise<Array<{ snapshot: CableMasterSnapshot; match: ConfiguratorCatalogMatch }>> {
  const where: Prisma.CableMasterWhereInput = cableSearchWhere({
    excludeTestCables: scope.customerMasterIds != null,
    customerMasterIds: scope.customerMasterIds,
  });
  const [rows, mappings] = await Promise.all([
    reader.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' } }),
    reader.cableEngineeringMapping.findMany({ where: { status: 'APPROVED', isCurrent: true } }),
  ]);
  const mapped = new Map(mappings.map((m) => [m.materialNumber.toLowerCase(), m]));
  return rows.map((row) => {
    const approved = mapped.get(row.materialNumber.toLowerCase());
    // rc7 (Build via parameters): a field neither the master nor the approved mapping holds falls back to the
    // construction read from the description — the same values the Product Catalog shows and filters on.
    const parsed = mergeCableConstructionDisplay({ description: row.description });
    const parsedFor: Partial<Record<(typeof ENGINEERING_FIELDS)[number], string | null>> = {
      conductor: parsed.conductor,
      conductorSize: parsed.conductorSize,
      cores: parsed.cores,
      insulation: parsed.insulation,
      screen: parsed.screen,
      armour: parsed.armour,
      sheath: parsed.sheath,
    };
    const pick = (key: (typeof ENGINEERING_FIELDS)[number]) => approved?.[key] ?? row[key] ?? parsedFor[key] ?? null;
    return {
      snapshot: {
        id: row.id,
        materialNumber: row.materialNumber,
        itemCode: row.itemCode,
        customerCode: row.customerCode,
        description: row.description,
        family: pick('family'),
        voltage: pick('voltage'),
        conductor: pick('conductor'),
        conductorSize: pick('conductorSize'),
        cores: pick('cores'),
        insulation: pick('insulation'),
        screen: pick('screen'),
        armour: pick('armour'),
        sheath: pick('sheath'),
        status: row.status,
      },
      match: {
        materialNumber: row.materialNumber,
        description: row.description,
        weightKgKm: row.weight == null ? null : Number(row.weight),
        outerDiameterMm: row.diameter == null ? null : Number(row.diameter),
      },
    };
  });
}

/** Exact catalog matches of a configuration (legacy catalogFilters semantics), best known first. */
export async function findConfiguratorCatalogMatches(
  filter: ConfiguratorCatalogFilter,
  scope: { customerMasterIds: string[] | null },
  reader: CatalogMatchReader = requirePrisma() as unknown as CatalogMatchReader
): Promise<ConfiguratorCatalogMatch[]> {
  const where: Prisma.CableMasterWhereInput = cableSearchWhere({
    excludeTestCables: scope.customerMasterIds != null,
    customerMasterIds: scope.customerMasterIds,
  });
  const [rows, mappings] = await Promise.all([
    reader.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' } }),
    reader.cableEngineeringMapping.findMany({ where: { status: 'APPROVED', isCurrent: true } }),
  ]);
  const mapped = new Map(mappings.map((m) => [m.materialNumber.toLowerCase(), m]));
  const matches: ConfiguratorCatalogMatch[] = [];
  for (const row of rows) {
    const approved = mapped.get(row.materialNumber.toLowerCase());
    // An approved mapping refines the Cable Master per field; a field it leaves empty keeps the master's value.
    const pick = (key: (typeof ENGINEERING_FIELDS)[number]) => approved?.[key] ?? row[key];
    const snapshot: CableMasterSnapshot = {
      id: row.id,
      materialNumber: row.materialNumber,
      itemCode: row.itemCode,
      customerCode: row.customerCode,
      description: row.description,
      family: pick('family'),
      voltage: pick('voltage'),
      conductor: pick('conductor'),
      conductorSize: pick('conductorSize'),
      cores: pick('cores'),
      insulation: pick('insulation'),
      screen: pick('screen'),
      armour: pick('armour'),
      sheath: pick('sheath'),
      status: row.status,
    };
    if (!cableMatchesConfig(snapshot, filter)) continue;
    matches.push({
      materialNumber: row.materialNumber,
      description: row.description,
      weightKgKm: row.weight == null ? null : Number(row.weight),
      outerDiameterMm: row.diameter == null ? null : Number(row.diameter),
    });
  }
  return matches;
}
