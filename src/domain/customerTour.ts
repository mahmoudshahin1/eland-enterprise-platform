import type { UserAccount } from '../types';

/** Tour catalog version — bump when step copy/anchors change so seen state resets. */
export const CUSTOMER_TOUR_VERSION = 1;

export type CustomerTourTier = 'vip' | 'standard';

export type CustomerTourPageKey = 'home' | 'products' | 'inquiry' | 'sales_orders';

export const CUSTOMER_TOUR_STORAGE_PREFIX = 'eland.customerTour.seen';
export const CUSTOMER_TOUR_DISABLE_FLAG = 'eland.customerTour.off';

/** True when URL or localStorage asks to suppress tours (walk harnesses set both). */
export function isCustomerTourDisabled(search?: string, storage?: Storage | null): boolean {
  const q = typeof search === 'string' ? search : typeof window !== 'undefined' ? window.location.search : '';
  if (/(?:^|[?&])tour=off(?:&|$)/i.test(q)) return true;
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (store?.getItem(CUSTOMER_TOUR_DISABLE_FLAG) === '1') return true;
  } catch {
    /* private mode */
  }
  return false;
}

/**
 * VIP_FAST_TRACK customers: prefer explicit defaultInquiryProcessCode / inquiryProcessCode
 * exposed on the session user (/api/auth/me and login); keep the name/code regex only as
 * a fallback for older cached sessions or demo-mode payloads.
 */
export function resolveCustomerTourTier(
  user: Pick<UserAccount, 'userType' | 'customerCode' | 'companyName' | 'fullName' | 'defaultInquiryProcessCode'> & {
    inquiryProcessCode?: string | null;
  } | null | undefined
): CustomerTourTier | null {
  if (!user || user.userType !== 'customer') return null;
  const process =
    String(user.inquiryProcessCode || user.defaultInquiryProcessCode || '')
      .trim()
      .toUpperCase();
  if (process === 'VIP_FAST_TRACK') return 'vip';
  if (process === 'STANDARD_WORKFLOW') return 'standard';
  const blob = `${user.customerCode || ''} ${user.companyName || ''} ${user.fullName || ''}`.toUpperCase();
  if (/\bVIP\b/.test(blob) || /DEMO-VIP/.test(blob)) return 'vip';
  return 'standard';
}

export function customerTourSeenKey(userId: string, page: CustomerTourPageKey, version = CUSTOMER_TOUR_VERSION): string {
  return `${CUSTOMER_TOUR_STORAGE_PREFIX}.${userId}.${page}.v${version}`;
}

export function hasSeenCustomerTour(
  userId: string,
  page: CustomerTourPageKey,
  storage?: Storage | null,
  version = CUSTOMER_TOUR_VERSION
): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    return store?.getItem(customerTourSeenKey(userId, page, version)) === '1';
  } catch {
    return false;
  }
}

export function markCustomerTourSeen(
  userId: string,
  page: CustomerTourPageKey,
  storage?: Storage | null,
  version = CUSTOMER_TOUR_VERSION
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    store?.setItem(customerTourSeenKey(userId, page, version), '1');
  } catch {
    /* ignore */
  }
}

export function clearCustomerTourSeen(
  userId: string,
  page: CustomerTourPageKey,
  storage?: Storage | null,
  version = CUSTOMER_TOUR_VERSION
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    store?.removeItem(customerTourSeenKey(userId, page, version));
  } catch {
    /* ignore */
  }
}
