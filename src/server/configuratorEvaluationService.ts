import {
  optionsFor,
  configuratorVerdict,
  describeConfiguration,
  sectionStatus,
  validateConfiguration,
  type ConfiguratorVerdict,
  type SectionStatus,
} from '../domain/cableConfigurator/cableConfiguratorEngine';
import { catalogFilterOf, isCatalogSearchable, type ConfiguratorCatalogFilter } from '../domain/cableConfigurator/cableConfiguratorCatalog';
import type { ConfiguratorFieldKey, ConfiguratorSelections } from '../domain/cableConfigurator/cableConfiguratorFields';
import { cableMatchesConfig, type CableMasterSnapshot } from '../domain/cableAuthority';
import type { ConfiguratorCatalogMatch } from './configuratorCatalogRepository';

/**
 * Server re-check of a configurator selection (legacy POST /api/portal/tcr/check plus the catalog search):
 * the full legacy validation with per-core colours required, the verdict and the exact catalog matches.
 */

export interface ConfiguratorEvaluationDeps {
  findMatches(filter: ConfiguratorCatalogFilter, scope: { customerMasterIds: string[] | null }): Promise<ConfiguratorCatalogMatch[]>;
  countCatalog(customerMasterIds: string[] | null): Promise<number>;
  /** Optional (rc7): whole catalog snapshots, used for the "values that still match" counts per option. */
  loadSnapshots?(scope: { customerMasterIds: string[] | null }): Promise<Array<{ snapshot: CableMasterSnapshot; match?: ConfiguratorCatalogMatch }>>;
}

/** Fields the Cable Master can express; their option lists show how many released cables still match. */
export const FACET_FIELDS: readonly ConfiguratorFieldKey[] = [
  'conductorMaterial',
  'voltage',
  'conductorSize',
  'cores',
  'insulation',
  'screenType',
  'armour',
  'sheathing',
];

/**
 * For each catalog-expressible field: option value -> number of released cables that match the configuration
 * with that option chosen (the other choices kept). A value the catalog cannot express is left out (no count).
 */
export function configuratorFacetCounts(
  selections: ConfiguratorSelections,
  snapshots: ReadonlyArray<{ snapshot: CableMasterSnapshot }>
): Partial<Record<ConfiguratorFieldKey, Record<string, number>>> {
  const out: Partial<Record<ConfiguratorFieldKey, Record<string, number>>> = {};
  for (const key of FACET_FIELDS) {
    const counts: Record<string, number> = {};
    for (const option of optionsFor(key, selections)) {
      const filter = catalogFilterOf({ ...selections, [key]: option });
      let n = 0;
      for (const { snapshot } of snapshots) if (cableMatchesConfig(snapshot, filter)) n += 1;
      counts[option] = n;
    }
    out[key] = counts;
  }
  return out;
}

export interface ConfiguratorEvaluation {
  validation: { ok: boolean; errors: Record<string, string>; warnings: Record<string, string> };
  verdict: ConfiguratorVerdict;
  construction: string;
  sections: SectionStatus[];
  matches: ConfiguratorCatalogMatch[];
  matchTotal: number;
  catalogTotal: number;
  /** rc7: released cables still matching per option (see configuratorFacetCounts). */
  facets?: Partial<Record<ConfiguratorFieldKey, Record<string, number>>>;
  /** rc7: released cables matching the stated parameters so far (even before the search minimum). */
  partialMatchTotal?: number;
}

export const MAX_RETURNED_MATCHES = 20;

export async function evaluateConfiguratorSelections(
  selections: ConfiguratorSelections,
  scope: { customerMasterIds: string[] | null },
  deps: ConfiguratorEvaluationDeps
): Promise<ConfiguratorEvaluation> {
  const validation = validateConfiguration(selections);
  const filter = catalogFilterOf(validation.clean);
  const [found, catalogTotal, snapshots] = await Promise.all([
    isCatalogSearchable(filter) ? deps.findMatches(filter, scope) : Promise.resolve([]),
    deps.countCatalog(scope.customerMasterIds),
    deps.loadSnapshots ? deps.loadSnapshots(scope).catch(() => null) : Promise.resolve(null),
  ]);
  const matches = [...found];
  const facets = snapshots ? configuratorFacetCounts(validation.clean, snapshots) : undefined;
  const partialMatchTotal = snapshots ? snapshots.filter(({ snapshot }) => cableMatchesConfig(snapshot, filter)).length : undefined;
  // rc7 Build page: the matches come from the same (catalog-consistent) snapshots as the counts.
  if (snapshots && isCatalogSearchable(filter)) {
    const enriched = (snapshots as Array<{ snapshot: CableMasterSnapshot; match?: ConfiguratorCatalogMatch }>)
      .filter(({ snapshot, match }) => match && cableMatchesConfig(snapshot, filter))
      .map(({ match }) => match as ConfiguratorCatalogMatch);
    const known = new Set(matches.map((m) => m.materialNumber));
    for (const m of enriched) if (!known.has(m.materialNumber)) matches.push(m);
  }
  return {
    validation: { ok: validation.ok, errors: validation.errors, warnings: validation.warnings },
    verdict: configuratorVerdict(validation, matches.length),
    construction: describeConfiguration(validation.clean),
    sections: sectionStatus(validation.clean, validation),
    matches: matches.slice(0, MAX_RETURNED_MATCHES),
    matchTotal: matches.length,
    catalogTotal,
    ...(facets ? { facets, partialMatchTotal } : {}),
  };
}
