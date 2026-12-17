import type { Prisma } from '@prisma/client';
import {
  decideSalesOwners,
  latestSalesOwnerChange,
  readCreatedByUserId,
  type SalesOwners,
} from '../domain/quotationSalesOwner';

/** One version of a quotation, as much as the owner rules read. */
export interface SalesOwnerFamilyRow {
  id: string;
  versionNo: number | null;
  salesAssigneeUserId?: string | null;
  createdBy?: string | null;
  commercialMetadata?: unknown;
}

const SALES_ROLES = new Set(['SALES_REPRESENTATIVE', 'SALES_MANAGER']);
const NOT_AN_OWNER_BY_SENDING = new Set(['SALES_MANAGER', 'SYSTEM_ADMINISTRATOR']);

interface UserWithRoles {
  id: string;
  email: string;
  fullName: string;
  userType: string;
  roles: Array<{ role: { code: string } }>;
}

const codesOf = (u: UserWithRoles) => u.roles.map((r) => r.role.code);
const isSalesUser = (u: UserWithRoles) => u.userType === 'internal' && codesOf(u).some((c) => SALES_ROLES.has(c));

/**
 * The creator's Sales user ids for one version. A version that stored the creator's id is matched by id only;
 * an older version stored only a name (or email), so it is matched by that.
 */
function creatorSalesUserIds(row: SalesOwnerFamilyRow, byId: Map<string, UserWithRoles>, users: UserWithRoles[]): string[] {
  const storedId = readCreatedByUserId(row.commercialMetadata);
  if (storedId) {
    const user = byId.get(storedId);
    return user && isSalesUser(user) ? [user.id] : [];
  }
  const name = row.createdBy?.trim();
  if (!name) return [];
  const lower = name.toLowerCase();
  return users.filter((u) => isSalesUser(u) && (u.id === name || u.email.toLowerCase() === lower || u.fullName === name)).map((u) => u.id);
}

/** Works out the quotation's Sales owners from its versions (see decideSalesOwners for the rules). */
export async function loadQuotationSalesOwners(db: Prisma.TransactionClient, family: SalesOwnerFamilyRow[]): Promise<SalesOwners> {
  const ownerChange = latestSalesOwnerChange(family);
  if (ownerChange) return decideSalesOwners({ versions: [], ownerChange, senderUserIds: [] });
  const sends = await db.quotationFlowEvent.findMany({
    where: { inquiryId: { in: family.map((row) => row.id) }, action: 'send_to_technical_office', actorUserId: { not: null } },
    select: { actorUserId: true },
    distinct: ['actorUserId'],
  });
  const senderIds = sends.map((s) => s.actorUserId).filter((id): id is string => Boolean(id));
  const storedIds = family.map((row) => readCreatedByUserId(row.commercialMetadata)).filter((id): id is string => Boolean(id));
  const names = family
    .filter((row) => !readCreatedByUserId(row.commercialMetadata))
    .map((row) => row.createdBy?.trim())
    .filter((n): n is string => Boolean(n));
  const users = (await db.userAccount.findMany({
    where: {
      OR: [
        { id: { in: [...senderIds, ...storedIds, ...names] } },
        ...(names.length ? [{ email: { in: names.map((n) => n.toLowerCase()) } }, { email: { in: names } }, { fullName: { in: names } }] : []),
      ],
    },
    select: { id: true, email: true, fullName: true, userType: true, roles: { select: { role: { select: { code: true } } } } },
  })) as UserWithRoles[];
  const byId = new Map(users.map((u) => [u.id, u]));
  const senderUserIds = senderIds.filter((id) => {
    const user = byId.get(id);
    return Boolean(user && isSalesUser(user) && !codesOf(user).some((c) => NOT_AN_OWNER_BY_SENDING.has(c)));
  });
  return decideSalesOwners({
    versions: family.map((row) => ({
      versionNo: row.versionNo ?? 1,
      assigneeUserId: row.salesAssigneeUserId ?? null,
      creatorSalesUserIds: creatorSalesUserIds(row, byId, users),
    })),
    ownerChange: null,
    senderUserIds,
  });
}
