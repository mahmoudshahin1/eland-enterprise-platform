import type { ConfiguratorSelections } from '../../domain/cableConfigurator/cableConfiguratorFields';

/** Cable Studio ⇄ Build via parameters hand-over (session only). */
export const STUDIO_STORAGE_KEY = 'eq.cableStudio.design';
export const BUILD_SEED_KEY = 'eq.buildViaParameters.seed';

export interface BuildSeed {
  selections: ConfiguratorSelections;
  pick?: { materialNumber: string; description: string } | null;
}

export function readSession<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* the hand-over is a convenience; the page works without it */
  }
}

/** Old studio entries stored a reduced design; only configurator selections are used now. */
export function selectionsFromStorage(value: unknown): ConfiguratorSelections {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const v = value as Record<string, unknown>;
  if ('conductor' in v && !('conductorMaterial' in v)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') out[k] = x;
    else if (k === 'coreColors' && Array.isArray(x)) out[k] = x.map(String);
  }
  return out as ConfiguratorSelections;
}
