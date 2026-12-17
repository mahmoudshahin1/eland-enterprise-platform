import type { PlatformMode } from '../types';
import {
  CUSTOMER_HOME_PATH,
  INTERNAL_HOME_PATH,
  customerPathForTab,
  customerTabFromPath,
  internalHomePathForRoles,
  internalPathForTab,
  internalTabFromPath,
  normalizeAppPath,
} from './shellRoutes';

const CUSTOMER_HOME_PATHS = new Set(['/customer', '/customer/dashboard']);
const INTERNAL_HOME_PATHS = new Set(['/internal', '/internal/dashboard', '/internal/overview']);

/**
 * True on the signed-in user's own landing page (for example the Costing box for Costing users):
 * the path matches and every query value the landing sets matches (other query values are ignored).
 */
export function isRoleLandingPath(pathname: string, search: string, roles: readonly string[]): boolean {
  if (!roles.length) return false;
  const home = internalHomePathForRoles(roles);
  const [homePath, homeQuery = ''] = home.split('?');
  if (normalizeAppPath(pathname) !== normalizeAppPath(homePath)) return false;
  const current = new URLSearchParams(search);
  for (const [key, value] of new URLSearchParams(homeQuery)) {
    if (current.get(key) !== value) return false;
  }
  return true;
}

export function isBackHiddenForPath(
  pathname: string,
  platformMode: PlatformMode,
  landing?: { search?: string; roles?: readonly string[] }
): boolean {
  const path = normalizeAppPath(pathname);
  if (platformMode === 'customer') return CUSTOMER_HOME_PATHS.has(path);
  if (INTERNAL_HOME_PATHS.has(path)) return true;
  return Boolean(landing?.roles && isRoleLandingPath(path, landing.search ?? '', landing.roles));
}

/**
 * Resolves the safe fallback destination when Back is clicked on a deep link
 * or fresh tab with no prior in-app history entry.
 */
export function resolveBackFallbackPath(pathname: string, platformMode: PlatformMode): string {
  const path = normalizeAppPath(pathname);
  if (platformMode === 'customer') {
    const tab = customerTabFromPath(path);
    if (tab && tab !== 'dashboard') {
      const sectionPath = customerPathForTab(tab);
      if (path !== sectionPath) return sectionPath;
    }
    const parts = path.split('/').filter(Boolean);
    if (parts[0] === 'customer' && parts.length > 2) {
      const parentTab = customerTabFromPath(`/customer/${parts[1]}`);
      if (parentTab && parentTab !== 'dashboard') return customerPathForTab(parentTab);
    }
    return CUSTOMER_HOME_PATH;
  }

  const tab = internalTabFromPath(path);
  if (tab && tab !== 'overview') {
    const sectionPath = internalPathForTab(tab);
    if (path !== sectionPath) return sectionPath;
  }
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'internal' && parts.length > 2) {
    const parentTab = internalTabFromPath(`/internal/${parts[1]}`);
    if (parentTab && parentTab !== 'overview') return internalPathForTab(parentTab);
  }
  return INTERNAL_HOME_PATH;
}

export function shouldUseHistoryBack(locationKey: string | undefined, historyIdx: unknown): boolean {
  return Boolean(locationKey && locationKey !== 'default' && typeof historyIdx === 'number' && historyIdx > 0);
}
