/**
 * Who owns a quotation on the Sales side (item 0: only the owner sends it to the Technical Office).
 * Pure rules: the server loads the facts (users, roles, send events) and asks here.
 */

/** commercialMetadata key: the user id of whoever made this version (names can repeat, ids cannot). */
export const CREATED_BY_USER_ID_KEY = 'createdByUserId';
/** commercialMetadata key: the last "Change owner" by a Sales manager. It carries over to later versions. */
export const SALES_OWNER_CHANGE_KEY = 'salesOwnerChange';

export interface SalesOwnerChange {
  userId: string;
  at: string;
  byUserId: string | null;
  byName: string | null;
  previousUserId: string | null;
}

function metaOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function readCreatedByUserId(metadata: unknown): string | null {
  const v = metaOf(metadata)[CREATED_BY_USER_ID_KEY];
  return typeof v === 'string' && v.trim() ? v : null;
}

export function readSalesOwnerChange(metadata: unknown): SalesOwnerChange | null {
  const v = metaOf(metaOf(metadata)[SALES_OWNER_CHANGE_KEY]);
  if (typeof v.userId !== 'string' || !v.userId || typeof v.at !== 'string') return null;
  return {
    userId: v.userId,
    at: v.at,
    byUserId: typeof v.byUserId === 'string' ? v.byUserId : null,
    byName: typeof v.byName === 'string' ? v.byName : null,
    previousUserId: typeof v.previousUserId === 'string' ? v.previousUserId : null,
  };
}

/** The newest Change owner recorded on any version of the quotation. */
export function latestSalesOwnerChange(rows: Array<{ commercialMetadata?: unknown }>): SalesOwnerChange | null {
  let latest: SalesOwnerChange | null = null;
  for (const row of rows) {
    const change = readSalesOwnerChange(row.commercialMetadata);
    if (change && (!latest || change.at > latest.at)) latest = change;
  }
  return latest;
}

export interface SalesOwnerFacts {
  /** Every version, any order. creatorSalesUserIds: the version's creator, only when that creator is a Sales user. */
  versions: Array<{ versionNo: number; assigneeUserId: string | null; creatorSalesUserIds: string[] }>;
  ownerChange: SalesOwnerChange | null;
  /** Sales representatives who sent a version (a Sales manager's or an administrator's send does not make an owner). */
  senderUserIds: string[];
}

export type SalesOwnerSource = 'CHANGED' | 'ASSIGNED' | 'CREATED' | 'SENT' | 'FIRST_STAFF_VERSION' | 'NONE';

export interface SalesOwners {
  ownerUserIds: string[];
  /** The one owner shown on screen. */
  primaryOwnerUserId: string | null;
  source: SalesOwnerSource;
}

/**
 * The owner rules, in order:
 * 1. A Sales manager's Change owner names the only owner.
 * 2. Otherwise the Sales user assigned to any version, any Sales representative who sent a version, and the creator
 *    of the first version when that creator is a Sales user.
 * 3. When none of those exists (for example a customer created the first version and nobody took it), the creator
 *    of the first version a Sales user made is the owner, so a copy made by Sales is never left without one.
 */
export function decideSalesOwners(facts: SalesOwnerFacts): SalesOwners {
  if (facts.ownerChange) return { ownerUserIds: [facts.ownerChange.userId], primaryOwnerUserId: facts.ownerChange.userId, source: 'CHANGED' };
  const versions = [...facts.versions].sort((a, b) => a.versionNo - b.versionNo);
  const assignees = versions.map((v) => v.assigneeUserId).filter((id): id is string => Boolean(id));
  const firstCreators = versions[0]?.creatorSalesUserIds ?? [];
  const owners = [...new Set([...assignees, ...facts.senderUserIds, ...firstCreators])];
  if (owners.length > 0) {
    const latestAssignee = assignees.length ? assignees[assignees.length - 1] : null;
    if (latestAssignee) return { ownerUserIds: owners, primaryOwnerUserId: latestAssignee, source: 'ASSIGNED' };
    if (firstCreators.length) return { ownerUserIds: owners, primaryOwnerUserId: firstCreators[0], source: 'CREATED' };
    return { ownerUserIds: owners, primaryOwnerUserId: facts.senderUserIds[0] ?? null, source: 'SENT' };
  }
  const firstStaff = versions.find((v) => v.creatorSalesUserIds.length > 0);
  if (firstStaff) {
    return { ownerUserIds: [...firstStaff.creatorSalesUserIds], primaryOwnerUserId: firstStaff.creatorSalesUserIds[0], source: 'FIRST_STAFF_VERSION' };
  }
  return { ownerUserIds: [], primaryOwnerUserId: null, source: 'NONE' };
}

export const CHANGE_SALES_OWNER_MANAGER_ONLY = 'Only a Sales manager changes the owner of a quotation.';

/** Change owner is the Sales manager's (and a system administrator's) action. */
export function canChangeSalesOwner(actor: { roles?: readonly string[]; role?: string | null } | null | undefined): boolean {
  if (!actor) return false;
  const roles = new Set([...(actor.roles || []), actor.role || ''].map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')));
  return roles.has('SALES_MANAGER') || roles.has('SYSTEM_ADMINISTRATOR');
}
