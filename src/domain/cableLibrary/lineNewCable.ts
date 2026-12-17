/**
 * A new cable the Technical Office builds for a custom quotation line (pure).
 *
 * The engineer gives the custom cable its material number, construction and BOM: the cable goes into the
 * Cable Master (customer-only) waiting for the Technical Office manager. The line keeps the record of it in its
 * `configurationPayload` under `toNewCable`, and gets the material number only when the manager approves it,
 * so an unapproved cable is never quoted or costed.
 */

export const LINE_NEW_CABLE_KEY = 'toNewCable';

export type LineNewCableStatus = 'PENDING_APPROVAL' | 'APPROVED';

export interface LineNewCable {
  materialNumber: string;
  status: LineNewCableStatus;
  builtBy: string | null;
  builtAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function readLineNewCable(configurationPayload: unknown): LineNewCable | null {
  const entry = asRecord(asRecord(configurationPayload)?.[LINE_NEW_CABLE_KEY]);
  const materialNumber = str(entry?.materialNumber);
  if (!entry || !materialNumber) return null;
  return {
    materialNumber,
    status: entry.status === 'APPROVED' ? 'APPROVED' : 'PENDING_APPROVAL',
    builtBy: str(entry.builtBy),
    builtAt: str(entry.builtAt),
    approvedBy: str(entry.approvedBy),
    approvedAt: str(entry.approvedAt),
  };
}

/** The payload with the new-cable record written in; every other key of the payload is kept. */
export function writeLineNewCable(configurationPayload: unknown, value: LineNewCable): Record<string, unknown> {
  return { ...(asRecord(configurationPayload) ?? {}), [LINE_NEW_CABLE_KEY]: { ...value } };
}

/** A built cable still waiting for the manager (the line has no material number yet). */
export function lineNewCablePending(configurationPayload: unknown): LineNewCable | null {
  const cable = readLineNewCable(configurationPayload);
  return cable && cable.status === 'PENDING_APPROVAL' ? cable : null;
}

/** What Sales and the engineer read while the manager has not approved the cable yet. */
export function newCableAwaitingApprovalMessage(lineNumber: number, materialNumber: string): string {
  return `Line ${lineNumber}: the new cable ${materialNumber} built by the Technical Office is waiting for the Technical Office manager's approval.`;
}
