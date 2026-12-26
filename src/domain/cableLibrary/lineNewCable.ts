/**
 * A new cable the Technical Office builds for a custom quotation line (pure).
 *
 * The engineer gives the custom cable its material number, construction and BOM: the cable goes into the
 * Cable Master (customer-only) waiting for the Technical Office manager. The line takes its number at once and keeps the record of it in
 * its `configurationPayload` under `toNewCable`. The quotation goes on with it (owner decision, 26 Dec 2026); it is used nowhere else
 * until a manager or Section Head adds it to the master.
 */

export const LINE_NEW_CABLE_KEY = 'toNewCable';

export type LineNewCableStatus = 'PENDING_APPROVAL' | 'APPROVED';

export interface LineNewCable {
  materialNumber: string;
  status: LineNewCableStatus;
  builtBy: string | null;
  /** The account of who built it: a Section Head decides the cables of the own team only. Left out on records saved before it was kept. */
  builtByUserId?: string | null;
  builtAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  /** Returned to the engineer: it leaves the queue until it is saved again. */
  returned?: { by: string | null; at: string | null; reason: string } | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function readLineNewCable(configurationPayload: unknown): LineNewCable | null {
  const entry = asRecord(asRecord(configurationPayload)?.[LINE_NEW_CABLE_KEY]);
  const materialNumber = str(entry?.materialNumber);
  if (!entry || !materialNumber) return null;
  const returned = asRecord(entry.returned);
  return {
    materialNumber,
    status: entry.status === 'APPROVED' ? 'APPROVED' : 'PENDING_APPROVAL',
    builtBy: str(entry.builtBy),
    ...(str(entry.builtByUserId) ? { builtByUserId: str(entry.builtByUserId) } : {}),
    builtAt: str(entry.builtAt),
    approvedBy: str(entry.approvedBy),
    approvedAt: str(entry.approvedAt),
    ...(returned && str(returned.reason) ? { returned: { by: str(returned.by), at: str(returned.at), reason: str(returned.reason)! } } : {}),
  };
}

/** The payload with the new-cable record written in; every other key of the payload is kept. */
export function writeLineNewCable(configurationPayload: unknown, value: LineNewCable): Record<string, unknown> {
  return { ...(asRecord(configurationPayload) ?? {}), [LINE_NEW_CABLE_KEY]: { ...value } };
}

/** A built cable still waiting for the manager. */
export function lineNewCablePending(configurationPayload: unknown): LineNewCable | null {
  const cable = readLineNewCable(configurationPayload);
  return cable && cable.status === 'PENDING_APPROVAL' ? cable : null;
}

/** The waiting cable a line already uses: its record and its material number name the same cable. */
export function pendingCableOnLine(line: { materialNumber: string | null; configurationPayload: unknown }): LineNewCable | null {
  const cable = lineNewCablePending(line.configurationPayload);
  return cable && cable.materialNumber === line.materialNumber ? cable : null;
}

/** What Sales and the engineer read while the manager has not approved the cable yet. */
export function newCableAwaitingApprovalMessage(lineNumber: number, materialNumber: string): string {
  return `Line ${lineNumber}: the new cable ${materialNumber} built by the Technical Office is waiting for the Technical Office manager's approval.`;
}

/**
 * The Cable Master `sourceBatch` of a cable built on a quotation line: it names the quotation version and the
 * line it was built on, so the cable is only ever read, edited or approved through that line (or a later
 * version's copy of it).
 */
export const QUOTATION_CABLE_BATCH_PREFIX = 'TO-QUOTATION:';

export function quotationCableBatch(inquiryNumber: string, lineId: string): string {
  return `${QUOTATION_CABLE_BATCH_PREFIX}${inquiryNumber}:${lineId}`;
}

export function parseQuotationCableBatch(sourceBatch: string | null | undefined): { inquiryNumber: string; lineId: string } | null {
  if (!sourceBatch || !sourceBatch.startsWith(QUOTATION_CABLE_BATCH_PREFIX)) return null;
  const rest = sourceBatch.slice(QUOTATION_CABLE_BATCH_PREFIX.length);
  const cut = rest.lastIndexOf(':');
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { inquiryNumber: rest.slice(0, cut), lineId: rest.slice(cut + 1) };
}

/**
 * Cable Master approval states a quotation line may carry into Costing: approved, approved by its mapping, or
 * imported from the catalog. A cable waiting for approval (PENDING_TO_APPROVAL), rejected, or in any other state
 * is not offered, used or released on a Technical Office quotation.
 */
export const QUOTABLE_CABLE_APPROVAL_STATUSES = ['APPROVED', 'APPROVED_MAPPING', 'IMPORTED'] as const;

export function isQuotableCableApproval(status: string | null | undefined): boolean {
  return (QUOTABLE_CABLE_APPROVAL_STATUSES as readonly string[]).includes(String(status ?? ''));
}

/** The payload without the new-cable record (a copied line or a new line does not inherit it). */
export function withoutLineNewCable<T>(configurationPayload: T): T {
  const record = asRecord(configurationPayload);
  if (!record || !(LINE_NEW_CABLE_KEY in record)) return configurationPayload;
  const { [LINE_NEW_CABLE_KEY]: _dropped, ...rest } = record;
  return rest as T;
}

/**
 * A payload a client sent, with the new-cable record owned by the server: whatever the client put under
 * `toNewCable` is dropped, and the stored record is kept as it was (when `keepStored`; the server drops it when
 * the line's cable changes). A client can neither set nor erase it.
 */
export function withServerLineNewCable(clientPayload: unknown, storedPayload: unknown, keepStored: boolean): unknown {
  const stored = keepStored ? asRecord(asRecord(storedPayload)?.[LINE_NEW_CABLE_KEY]) : null;
  const clean = withoutLineNewCable(clientPayload);
  if (!stored) return clean;
  return { ...(asRecord(clean) ?? {}), [LINE_NEW_CABLE_KEY]: { ...stored } };
}
