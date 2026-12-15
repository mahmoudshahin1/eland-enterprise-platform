/**
 * Item 3: the customer register keeps its filters and page while an inquiry is open. The state lives
 * in memory only (no storage), so a reload or a new visit starts from the defaults.
 */
export interface CustomerListMemory {
  page: number;
  pageSize: number;
  statusFilter: string;
  search: string;
  cableType: string;
  dateFrom: string;
  dateTo: string;
}

const memory = new Map<string, CustomerListMemory>();
let lastListPath: string | undefined;

export function rememberCustomerList(key: string, state: CustomerListMemory): void {
  memory.set(key, { ...state });
  lastListPath = key;
}

/** The register the user opened the inquiry from (Inquiries or Quotations), for the Back button. */
export function lastCustomerListPath(): string | undefined {
  return lastListPath;
}

/**
 * Returns the remembered state without consuming it: React StrictMode calls state initialisers
 * twice, so a read that forgets would restore nothing on the second call.
 */
export function readCustomerList(key: string): CustomerListMemory | undefined {
  const state = memory.get(key);
  return state ? { ...state } : undefined;
}

/** True when the list is shown again after leaving it for an inquiry (Back, or the browser's back). */
export function shouldRestoreCustomerList(input: { navigationType: string; state: unknown }): boolean {
  if (input.navigationType === 'POP') return true;
  return Boolean(input.state && typeof input.state === 'object' && (input.state as { restoreList?: unknown }).restoreList === true);
}
