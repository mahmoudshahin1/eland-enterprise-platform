/**
 * Modular monolith module map.
 * V1 logical names preserved; V2 catalog lives in moduleRegistry.ts (01–29).
 */

export { PLATFORM_MODULE_REGISTRY as V2_MODULE_REGISTRY } from './moduleRegistry';

/** Task 04A: PostgreSQL is primary for governed MD; LS may remain as non-authoritative mirror. Full SoT cutover = Task 04B. */
export const PERSISTENCE_MODE = 'POSTGRESQL_SOT_WITH_LOCALSTORAGE_COMPAT' as const;
