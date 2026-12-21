import type { Prisma, PrismaClient } from '@prisma/client';
import {
  SALES_OWNER_CHANGE_KEY,
  decideSalesOwners,
  latestSalesOwnerChange,
  readCreatedByUserId,
  readSalesOwnerChange,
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
 * an older version stored only a name (or email), so it is matched by that, exactly as the users query matches it
 * (id, the email as stored or in lower case, the full name): a user loaded for another reason (a sender, another
 * quotation of the same page) is never matched more loosely, so one quotation's owners do not depend on what else
 * was read with it.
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
  return users.filter((u) => isSalesUser(u) && (u.id === name || u.email === name || u.email === lower || u.fullName === name)).map((u) => u.id);
}

/** Works out the quotation's Sales owners from its versions (see decideSalesOwners for the rules). */
export async function loadQuotationSalesOwners(db: Prisma.TransactionClient, family: SalesOwnerFamilyRow[]): Promise<SalesOwners> {
  return (await loadSalesOwnersOfFamilies(db, [family]))[0];
}

/**
 * The Sales owners of several quotations at once (one result per family, in order), with the same rules as
 * loadQuotationSalesOwners and three reads in all: the Sales list asks it for a page of rows.
 */
export async function loadSalesOwnersOfFamilies(db: Prisma.TransactionClient, families: SalesOwnerFamilyRow[][]): Promise<SalesOwners[]> {
  const results: Array<SalesOwners | null> = families.map((family) => {
    const ownerChange = latestSalesOwnerChange(family);
    return ownerChange ? decideSalesOwners({ versions: [], ownerChange, senderUserIds: [] }) : null;
  });
  const open = families.map((family, i) => ({ family, i })).filter((f) => !results[f.i]);
  if (!open.length) return results as SalesOwners[];
  const rows = open.flatMap((f) => f.family);
  const familyOf = new Map<string, number>();
  for (const f of open) for (const row of f.family) familyOf.set(row.id, f.i);
  const sends = await db.quotationFlowEvent.findMany({
    where: { inquiryId: { in: rows.map((row) => row.id) }, action: 'send_to_technical_office', actorUserId: { not: null } },
    select: { inquiryId: true, actorUserId: true },
  });
  const sendersOf = new Map<number, string[]>();
  for (const s of sends) {
    const i = familyOf.get(s.inquiryId);
    if (i === undefined || !s.actorUserId) continue;
    const list = sendersOf.get(i) ?? [];
    if (!list.includes(s.actorUserId)) list.push(s.actorUserId);
    sendersOf.set(i, list);
  }
  const senderIds = [...new Set(sends.map((s) => s.actorUserId).filter((id): id is string => Boolean(id)))];
  const storedIds = rows.map((row) => readCreatedByUserId(row.commercialMetadata)).filter((id): id is string => Boolean(id));
  const names = [
    ...new Set(
      rows
        .filter((row) => !readCreatedByUserId(row.commercialMetadata))
        .map((row) => row.createdBy?.trim())
        .filter((n): n is string => Boolean(n))
    ),
  ];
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
  for (const { family, i } of open) {
    const senderUserIds = (sendersOf.get(i) ?? []).filter((id) => {
      const user = byId.get(id);
      return Boolean(user && isSalesUser(user) && !codesOf(user).some((c) => NOT_AN_OWNER_BY_SENDING.has(c)));
    });
    results[i] = decideSalesOwners({
      versions: family.map((row) => ({
        versionNo: row.versionNo ?? 1,
        assigneeUserId: row.salesAssigneeUserId ?? null,
        creatorSalesUserIds: creatorSalesUserIds(row, byId, users),
      })),
      ownerChange: null,
      senderUserIds,
    });
  }
  return results as SalesOwners[];
}

/** The market regions of the user's active Sales teams (the regions whose unowned quotations they may take). */
export async function salesTeamRegions(db: Prisma.TransactionClient, userId: string): Promise<string[]> {
  const rows = await db.orgTeamMember.findMany({
    where: { userId, isActive: true, team: { isActive: true, marketRegion: { not: null }, department: { code: 'SALES' } } },
    select: { team: { select: { marketRegion: true } } },
  });
  return [...new Set(rows.map((r) => r.team.marketRegion).filter((r): r is NonNullable<typeof r> => Boolean(r)))];
}

/** D8: Head of Sales scope = Admin or this flag; no managedRegions-count heuristic, no name/email comparison. */
export async function isUserHeadOfSales(db: Prisma.TransactionClient | PrismaClient, userId: string): Promise<boolean> {
  const row = await db.userAccount.findUnique({ where: { id: userId }, select: { isHeadOfSales: true } });
  return Boolean(row?.isHeadOfSales);
}

/** Every version's path row names this Sales user (the "mine" list, the dashboards and the notifications read it). */
export async function syncFamilyFlowSalesUser(db: Prisma.TransactionClient, familyIds: string[], userId: string): Promise<void> {
  if (!familyIds.length) return;
  await db.quotationFlow.updateMany({ where: { inquiryId: { in: familyIds } }, data: { salesUserId: userId } });
}

/**
 * Locks every version of the quotation in id order, the order Change owner and Copy to new version lock them in.
 * A transaction that writes the versions calls this before its first write, so two of them at the same moment
 * wait for each other instead of deadlocking.
 */
export async function lockSalesOwnerFamily(db: Prisma.TransactionClient, inquiryId: string): Promise<void> {
  const row = await db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { inquiryGroupKey: true, inquiryNumber: true, customerId: true } });
  if (!row) return;
  const group = row.inquiryGroupKey || row.inquiryNumber;
  await db.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} OR ("inquiryGroupKey" = ${group} AND "customerId" = ${row.customerId}) ORDER BY id FOR UPDATE`;
}

/**
 * A Sales assignment made after a manager's Change owner replaces it: the change is cleared from every version
 * (it carries over to later ones), so the owner rules read the new assignee, and the path rows follow them.
 * The caller locks the family first (lockSalesOwnerFamily), before it writes the assigned version.
 */
export async function clearSalesOwnerChangeOnAssign(db: Prisma.TransactionClient, inquiryId: string, assigneeUserId: string): Promise<void> {
  const row = await db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { inquiryGroupKey: true, inquiryNumber: true, customerId: true } });
  if (!row) return;
  const family = await db.commercialInquiry.findMany({
    where: { OR: [{ inquiryGroupKey: row.inquiryGroupKey || row.inquiryNumber, customerId: row.customerId }, { id: inquiryId }] },
    select: { id: true, commercialMetadata: true },
    orderBy: { id: 'asc' },
  });
  const changed = family.filter((f) => readSalesOwnerChange(f.commercialMetadata));
  if (!changed.length) return;
  for (const f of changed) {
    const meta = { ...(f.commercialMetadata as Record<string, unknown>) };
    delete meta[SALES_OWNER_CHANGE_KEY];
    await db.commercialInquiry.update({ where: { id: f.id }, data: { commercialMetadata: meta as Prisma.InputJsonValue } });
  }
  await syncFamilyFlowSalesUser(db, family.map((f) => f.id), assigneeUserId);
}
