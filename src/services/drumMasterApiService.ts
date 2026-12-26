/**
 * PostgreSQL-backed Drum Master client (Task 04A).
 * Preserves capacity/clearance/suitability/ranking/optimization semantics —
 * this module only establishes read/write authority paths.
 */

import { DrumMasterRecord } from '../types';
import {
  type ResolvedMasterList,
} from './masterDataApiService';
import { getStoredDrumMaster } from './drumMasterService';

/**
 * Resolve drum list for UI selects.
 * When PG succeeds (including empty), never substitute stale LS.
 * LS only when PG failed (authoritative=false).
 */
export function resolveDrumListForSelect(
  pg: { ok: true; data: DrumMasterRecord[] } | { ok: false; error?: string }
): ResolvedMasterList<DrumMasterRecord[]> {
  if (pg.ok) {
    return {
      data: pg.data.filter((d) => d.status !== 'INACTIVE'),
      source: 'POSTGRESQL',
      authoritative: true,
    };
  }
  return {
    data: getStoredDrumMaster().filter((d) => d.status !== 'INACTIVE'),
    source: 'LOCALSTORAGE_FALLBACK',
    authoritative: false,
    error: pg.ok === false ? pg.error : undefined,
  };
}
