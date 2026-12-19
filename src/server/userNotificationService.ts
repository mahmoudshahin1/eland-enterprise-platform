/**
 * In-app notifications for the existing header bell.
 * Role fan-out uses UserRole; customer isolation is by userAccountId.
 */

import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { notificationRecordPath } from '../domain/notificationTargets';
import { CUSTOMER_OF_INACTIVE_COMPANY } from './customerCompanyStatus';

export interface CreateUserNotificationInput {
  userAccountId?: string | null;
  roleCode?: string | null;
  title: string;
  message: string;
  eventCode: string;
  entityType?: string;
  entityId?: string;
  /** In-app path opened when the notification is clicked (relative, e.g. /internal/costing?request=<id>). */
  link?: string;
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) {
    const err = new Error('Database is not configured.') as Error & { code: string };
    err.code = 'DB_UNAVAILABLE';
    throw err;
  }
  return prisma;
}

async function fanOutRole(roleCode: string, input: CreateUserNotificationInput) {
  const prisma = requirePrisma();
  const members = await prisma.userRole.findMany({
    // A6: a customer user of an INACTIVE company gets no notice through a role either.
    where: { role: { code: roleCode }, user: { NOT: CUSTOMER_OF_INACTIVE_COMPANY } },
    select: { userId: true },
  });
  const ids = [...new Set(members.map((m) => m.userId))];
  if (ids.length === 0) {
    return prisma.userNotification.create({
      data: {
        userAccountId: null,
        roleCode,
        title: input.title,
        message: input.message,
        eventCode: input.eventCode,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        link: input.link ?? null,
      },
    });
  }
  await prisma.userNotification.createMany({
    data: ids.map((userAccountId) => ({
      userAccountId,
      roleCode,
      title: input.title,
      message: input.message,
      eventCode: input.eventCode,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      link: input.link ?? null,
    })),
  });
  return { fannedOut: ids.length, roleCode };
}

/**
 * Every notification opens its own record (feedback item 5): a caller that passes no link gets the record
 * page built from its event and entity. The portal is the recipient's: customers get /customer pages.
 */
async function withRecordLink(input: CreateUserNotificationInput): Promise<CreateUserNotificationInput> {
  if (input.link) return input;
  let portal: 'internal' | 'customer' = /^CUSTOMER/i.test(input.roleCode || '') ? 'customer' : 'internal';
  const roles = input.roleCode ? [input.roleCode] : [];
  if (input.userAccountId) {
    const user = await requirePrisma().userAccount.findUnique({
      where: { id: input.userAccountId },
      select: { userType: true, roles: { select: { role: { select: { code: true } } } } },
    });
    if (user?.userType === 'customer') portal = 'customer';
    for (const r of user?.roles ?? []) if (r.role?.code) roles.push(r.role.code);
  }
  const link = notificationRecordPath({ eventCode: input.eventCode, entityType: input.entityType, entityId: input.entityId }, portal, roles);
  return link ? { ...input, link } : input;
}

/**
 * A6: true when the recipient is a customer user of an INACTIVE company. Such a user gets no in-app notice from any
 * path (the recipient queries also leave them out; this is the backstop for notices addressed by user id).
 */
export async function recipientIsCustomerOfInactiveCompany(userAccountId: string): Promise<boolean> {
  const found = await requirePrisma().userAccount.count({ where: { id: userAccountId, ...CUSTOMER_OF_INACTIVE_COMPANY } });
  return found > 0;
}

export async function createUserNotification(rawInput: CreateUserNotificationInput) {
  const prisma = requirePrisma();
  if (rawInput.userAccountId && (await recipientIsCustomerOfInactiveCompany(rawInput.userAccountId))) {
    return { skipped: true as const, reason: 'CUSTOMER_COMPANY_INACTIVE' as const, userAccountId: rawInput.userAccountId };
  }
  const input = await withRecordLink(rawInput);
  if (input.roleCode && !input.userAccountId) {
    return fanOutRole(input.roleCode, input);
  }
  return prisma.userNotification.create({
    data: {
      userAccountId: input.userAccountId ?? null,
      roleCode: input.roleCode ?? null,
      title: input.title,
      message: input.message,
      eventCode: input.eventCode,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      link: input.link ?? null,
    },
  });
}

export async function listUserNotifications(actor: RequestActor) {
  const prisma = requirePrisma();
  const roleCodes = actor.roles?.filter(Boolean) || (actor.role ? [actor.role] : []);
  if (!actor.id && roleCodes.length === 0) return [];
  // rc6: a role notice is fanned out as one row per member (userAccountId set). Only the user's own rows and
  // role rows without an owner (no member existed at the time) are listed — no duplicates of colleagues' copies.
  const rows = await prisma.userNotification.findMany({
    where: {
      OR: [
        ...(actor.id ? [{ userAccountId: actor.id }] : []),
        ...(roleCodes.length ? [{ roleCode: { in: roleCodes }, userAccountId: null }] : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows;
}

export async function markNotificationRead(id: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const row = await prisma.userNotification.findUnique({ where: { id } });
  if (!row) {
    const err = new Error('Notification not found.') as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  const roleCodes = actor.roles || [];
  const owns = (actor.id && row.userAccountId === actor.id) || (row.roleCode && roleCodes.includes(row.roleCode));
  if (!owns && actor.userType !== 'internal') {
    const err = new Error('Notification is outside your scope.') as Error & { code: string };
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  return prisma.userNotification.update({
    where: { id },
    data: { readAt: new Date() },
  });
}

export async function markAllNotificationsRead(actor: RequestActor) {
  const prisma = requirePrisma();
  const roleCodes = actor.roles?.filter(Boolean) || (actor.role ? [actor.role] : []);
  await prisma.userNotification.updateMany({
    where: {
      readAt: null,
      OR: [
        ...(actor.id ? [{ userAccountId: actor.id }] : []),
        ...(roleCodes.length ? [{ roleCode: { in: roleCodes }, userAccountId: null }] : []),
      ],
    },
    data: { readAt: new Date() },
  });
}
