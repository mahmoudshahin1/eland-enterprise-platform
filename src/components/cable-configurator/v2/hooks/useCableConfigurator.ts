import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  applySelectionPruned,
  configuratorVerdict,
  describeConfiguration,
  sectionStatus,
  validateConfiguration,
  type ConfiguratorVerdict,
  type SectionStatus,
} from '../../../../domain/cableConfigurator/cableConfiguratorEngine';
import {
  CONFIGURATOR_FIELD_BY_KEY,
  type ConfiguratorFieldKey,
  type ConfiguratorSelections,
} from '../../../../domain/cableConfigurator/cableConfiguratorFields';
import { evaluateConfiguration, type ConfiguratorEvaluationDto } from '../../../../api/cableConfiguratorApi';

/**
 * Configurator state. Every change goes through the domain `applySelection` (legacy cascade); validation runs locally
 * at once (same rules as the server) and the server re-check + catalog match is debounced. Errors are shown for touched
 * fields only until "Validate all fields" is pressed (legacy builder behaviour).
 */

export interface CableConfiguratorState {
  selections: ConfiguratorSelections;
  /** Local validation (identical rules to the server). */
  errors: Record<string, string>;
  warnings: Record<string, string>;
  sections: SectionStatus[];
  verdict: ConfiguratorVerdict;
  /** The configuration is valid but the server has not answered the catalog check for it yet. */
  catalogPending: boolean;
  construction: string;
  /** Last server evaluation (catalog matches + totals); null until the first answer. */
  evaluation: ConfiguratorEvaluationDto | null;
  /** Catalog cables this user can match against (kept from the last answer). */
  catalogTotal: number | null;
  evaluating: boolean;
  evaluateError: string | null;
  cleared: ConfiguratorFieldKey[];
  showAllErrors: boolean;
  isTouched(key: string): boolean;
  /** Error text to show for a field right now (respects touched / validate-all). */
  visibleError(key: string): string | undefined;
  update(key: ConfiguratorFieldKey, value: string): void;
  setCoreColour(index: number, colour: string): void;
  validateAll(): void;
  reset(): void;
}

const DEBOUNCE_MS = 300;

export function useCableConfigurator(
  token: string | null | undefined,
  opts?: { withFacets?: boolean; initial?: ConfiguratorSelections | (() => ConfiguratorSelections) }
): CableConfiguratorState {
  const [selections, setSelections] = useState<ConfiguratorSelections>(() => {
    const init = opts?.initial;
    const value = typeof init === 'function' ? init() : init;
    return value && typeof value === 'object' ? value : {};
  });
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [showAllErrors, setShowAllErrors] = useState(false);
  const [cleared, setCleared] = useState<ConfiguratorFieldKey[]>([]);
  const [evaluated, setEvaluated] = useState<{ key: string; result: ConfiguratorEvaluationDto } | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evaluateError, setEvaluateError] = useState<string | null>(null);

  const local = useMemo(() => validateConfiguration(selections), [selections]);
  const sections = useMemo(() => sectionStatus(selections, local), [selections, local]);
  const construction = useMemo(() => describeConfiguration(selections), [selections]);
  const selectionKey = useMemo(() => JSON.stringify(selections), [selections]);
  // The server owns catalog matches; an answer for an older selection never counts as a match.
  const evaluation = evaluated && evaluated.key === selectionKey ? evaluated.result : null;
  const verdict = configuratorVerdict(local, evaluation?.matchTotal ?? 0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setEvaluating(true);
      setEvaluateError(null);
      evaluateConfiguration(selections, token, controller.signal, { withFacets: opts?.withFacets })
        .then((result) => setEvaluated({ key: JSON.stringify(selections), result }))
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setEvaluateError(err instanceof Error ? err.message : 'Catalog check failed.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setEvaluating(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selections, token, opts?.withFacets]);

  const update = useCallback((key: ConfiguratorFieldKey, value: string) => {
    setSelections((prev) => {
      const next = applySelectionPruned(prev, key, value);
      setCleared(next.cleared);
      return next.selections;
    });
    setTouched((prev) => new Set(prev).add(key));
  }, []);

  const setCoreColour = useCallback((index: number, colour: string) => {
    setSelections((prev) => {
      const colours = [...(prev.coreColors ?? [])];
      colours[index] = colour;
      return { ...prev, coreColors: colours };
    });
    setTouched((prev) => new Set(prev).add(`coreColors.${index + 1}`).add('cores'));
  }, []);

  const isTouched = useCallback((key: string) => showAllErrors || touched.has(key), [showAllErrors, touched]);

  const visibleError = useCallback(
    (key: string) => {
      const message = local.errors[key];
      if (!message) return undefined;
      const owner = key.startsWith('coreColors.') ? 'cores' : key;
      return isTouched(key) || isTouched(owner) ? message : undefined;
    },
    [local.errors, isTouched]
  );

  return {
    selections,
    errors: local.errors,
    warnings: local.warnings,
    sections,
    verdict,
    catalogPending: local.ok && !evaluation,
    construction,
    evaluation,
    catalogTotal: evaluated?.result.catalogTotal ?? null,
    evaluating,
    evaluateError,
    cleared,
    showAllErrors,
    isTouched,
    visibleError,
    update,
    setCoreColour,
    validateAll: () => setShowAllErrors(true),
    reset: () => {
      setSelections({});
      setTouched(new Set());
      setShowAllErrors(false);
      setCleared([]);
    },
  };
}

/** Field label lookup for messages (e.g. the cleared-values notice). */
export function configuratorFieldLabel(key: string): string {
  return CONFIGURATOR_FIELD_BY_KEY[key as ConfiguratorFieldKey]?.label ?? key;
}
