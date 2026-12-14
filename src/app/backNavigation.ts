import type { PlatformMode } from '../types';
import {
  CUSTOMER_HOME_PATH,
  INTERNAL_HOME_PATH,
  customerPathForTab,
  customerTabFromPath,
  internalPathForTab,
  internalTabFromPath,
  normalizeAppPath,
} from './shellRoutes';

const CUSTOMER_HOME_PATHS = new Set(['/customer', '/customer/dashboard']);
const INTERNAL_HOME_PATHS = new Set(['/internal', '/internal/dashboard', '/internal/overview']);

export function isBackHiddenForPath(pathname: string, platformMode: PlatformMode): boolean {
  const path = normalizeAppPath(pathname);
  if (platformMode === 'customer') return CUSTOMER_HOME_PATHS.has(path);
  return INTERNAL_HOME_PATHS.has(path);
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
