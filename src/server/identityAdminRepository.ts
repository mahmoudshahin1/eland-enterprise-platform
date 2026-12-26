import { IdentityStatus, IdentityUserType, type Prisma } from '@prisma/client';
import { lastRegionManagerRefusal } from './salesRegionCoverage';
import { hashPassword, hashOpaqueToken, randomOpaqueToken } from '../domain/passwordService';
import { requirePermission } from '../domain/rbacEngine';
import { SYSTEM_ADMIN_ROLE_CODE } from '../domain/permissionCatalog';
import { assertEnglishOnlyText } from '../domain/englishOnlyValidation';
import {
  acquireDepartmentHierarchyLock,
  assertNoReportingCycleTx,
  lockUsersOrderedTx,
} from './orgHierarchyConcurrency';
import { rerouteOpenEscalationsOnDeactivationTx } from './escalationRepository';
import { RequestActor } from './auth';
import { isResetMailReady, mailResetCode, mayResetOwnPassword, resetCodeHash } from './passwordResetMail';
import {
  requirePrisma,
  toSafeUser,
  writeAudit,
  loadPermissionCodes,
  countSystemAdministrators,
  revokeAllSessionsForUser,
} from './identityService';

function actorHasRole(actor: RequestActor, code: string): boolean {
  return (actor.roles || []).includes(code) || actor.role === code;
}

/** Password reset tokens are never returned in production, even if the env flag is set. */
export function includeAdminResetTokenInResponse(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  flag: string | undefined = process.env.ADMIN_RESET_TOKEN_IN_RESPONSE
): boolean {
  if (nodeEnv === 'production') {
    if (flag === 'true') {
      console.warn('ADMIN_RESET_TOKEN_IN_RESPONSE is ignored in production; reset tokens are never returned.');
    }
    return false;
  }
  return flag === 'true';
}

export async function listUsers(filter: {
  q?: string;
  status?: string;
  userType?: string;
  department?: string;
  customerId?: string;
  role?: string;
  sort?: string;
  skip?: number;
  take?: number;
}) {
  const prisma = requirePrisma();
  const where: any = {};
  if (filter.q) {
    where.OR = [
      { email: { contains: filter.q, mode: 'insensitive' } },
      { username: { contains: filter.q, mode: 'insensitive' } },
      { fullName: { contains: filter.q, mode: 'insensitive' } },
      { department: { contains: filter.q, mode: 'insensitive' } },
    ];
  }
  if (filter.userType) where.userType = filter.userType;
  if (filter.department) where.department = { contains: filter.department, mode: 'insensitive' };
  if (filter.customerId) where.customerId = filter.customerId;
  if (filter.role) where.roles = { some: { role: { code: filter.role } } };
  if (filter.status === 'LOCKED') where.isLocked = true;
  if (filter.status === 'INACTIVE') where.isActive = false;
  if (filter.status === 'ACTIVE') {
    where.isActive = true;
    where.isLocked = false;
  }
  const take = Math.min(filter.take || 50, 100);
  const skip = filter.skip || 0;
  const orderBy =
    filter.sort === 'lastLoginAt'
      ? { lastLoginAt: 'desc' as const }
      : filter.sort === 'fullName'
        ? { fullName: 'asc' as const }
        : filter.sort === 'email'
          ? { email: 'asc' as const }
          : { createdAt: 'desc' as const };
  const [total, rows] = await Promise.all([
    prisma.userAccount.count({ where }),
    prisma.userAccount.findMany({
      where,
      include: { roles: { include: { role: true } } },
      orderBy,
      skip,
      take,
    }),
  ]);
  const users = [];
  for (const row of rows) {
    const codes = await loadPermissionCodes(row.id);
    users.push(toSafeUser({ ...row, permissionCodes: codes }));
  }
  return { users, total, skip, take };
}

export async function getUserById(id: string) {
  const prisma = requirePrisma();
  const row = await prisma.userAccount.findUnique({
    where: { id },
    include: { roles: { include: { role: true } } },
  });
  if (!row) return null;
  const codes = await loadPermissionCodes(row.id);
  return toSafeUser({ ...row, permissionCodes: codes });
}

export async function createUser(
  input: {
    username: string;
    email: string;
    fullName: string;
    password: string;
    userType?: IdentityUserType;
    department?: string;
    jobTitle?: string;
    mobile?: string;
    employeeNumber?: string;
    customerId?: string;
    roleCodes?: string[];
  },
  actor: RequestActor
) {
  requirePermission(actor, 'ADMIN', 'USER', 'CREATE');
  const prisma = requirePrisma();
  const passwordHash = await hashPassword(input.password);
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.userAccount.create({
      data: {
        username: input.username.trim(),
        email: input.email.trim().toLowerCase(),
        fullName: input.fullName.trim(),
        passwordHash,
        passwordChangedAt: new Date(),
        userType: input.userType || 'internal',
        department: input.department,
        jobTitle: input.jobTitle,
        mobile: input.mobile,
        employeeNumber: input.employeeNumber,
        customerId: input.customerId,
        createdBy: actor.id,
      },
    });
    const codes = input.roleCodes?.length ? input.roleCodes : input.userType === 'customer' ? ['CUSTOMER_USER'] : ['REPORT_VIEWER'];
    if (codes.includes(SYSTEM_ADMIN_ROLE_CODE) && !actorHasRole(actor, SYSTEM_ADMIN_ROLE_CODE)) {
      throw Object.assign(new Error('Only a SYSTEM_ADMINISTRATOR can grant that role.'), {
        code: 'UNAUTHORIZED',
        http: 403,
      });
    }
    for (const code of codes) {
      const role = await tx.role.findUnique({ where: { code } });
      if (!role || !role.isActive) {
        throw Object.assign(new Error(`Role ${code} is not available.`), { code: 'VALIDATION_FAILED', http: 400 });
      }
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id, assignedBy: actor.id } });
    }
    return user;
  });
  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: created.id,
    action: 'CREATE_USER',
    newValue: { email: created.email, username: created.username },
  });
  return getUserById(created.id);
}

export async function updateUser(
  id: string,
  input: {
    fullName?: string;
    mobile?: string;
    employeeNumber?: string;
    jobTitle?: string;
    department?: string;
    section?: string | null;
    company?: string | null;
    reportToUserId?: string | null;
    isTechnicalOfficeDepartmentHead?: boolean;
    /** D8: Admin-only, audited below. The Head of Sales dashboard scope is Admin or this flag; no other heuristic. */
    isHeadOfSales?: boolean;
    /** R13-9 (D6): Admin-only label, audited below; it carries no permission (import approval is the TECHNICAL_OFFICE_MANAGER role). */
    isTechnicalOfficeSectionHead?: boolean;
    customerId?: string | null;
  },
  actor: RequestActor
) {
  requirePermission(actor, 'ADMIN', 'USER', 'UPDATE');
  if (input.fullName !== undefined) assertEnglishOnlyText(input.fullName, 'Full Name');
  if (input.jobTitle !== undefined && input.jobTitle !== null) assertEnglishOnlyText(input.jobTitle, 'Job Title');
  if (input.department !== undefined) assertEnglishOnlyText(input.department, 'Department');
  if (input.section !== undefined && input.section !== null) assertEnglishOnlyText(input.section, 'Section');
  if (input.company !== undefined && input.company !== null) assertEnglishOnlyText(input.company, 'Company');

  const prisma = requirePrisma();
  const { previous, updated } = await prisma.$transaction(async (tx) => {
    const prev = await tx.userAccount.findUnique({ where: { id } });
    if (!prev) throw Object.assign(new Error('User not found.'), { code: 'NOT_FOUND', http: 404 });

    const nextReportTo = input.reportToUserId !== undefined ? (input.reportToUserId || null) : prev.reportToUserId;
    await acquireDepartmentHierarchyLock(tx, [prev.department, input.department], 'EXCLUSIVE');
    await lockUsersOrderedTx(tx, [id, prev.reportToUserId, nextReportTo]);
    if (input.reportToUserId !== undefined) {
      await assertNoReportingCycleTx(tx, id, nextReportTo);
    }

    const next = await tx.userAccount.update({
      where: { id },
      data: {
        fullName: input.fullName ?? prev.fullName,
        mobile: input.mobile !== undefined ? input.mobile : prev.mobile,
        employeeNumber: input.employeeNumber !== undefined ? input.employeeNumber : prev.employeeNumber,
        jobTitle: input.jobTitle !== undefined ? input.jobTitle : prev.jobTitle,
        department: input.department !== undefined ? input.department : prev.department,
        section: input.section !== undefined ? input.section : prev.section,
        company: input.company !== undefined ? input.company : prev.company,
        reportToUserId: nextReportTo,
        isTechnicalOfficeDepartmentHead:
          input.isTechnicalOfficeDepartmentHead !== undefined
            ? Boolean(input.isTechnicalOfficeDepartmentHead)
            : prev.isTechnicalOfficeDepartmentHead,
        isHeadOfSales: input.isHeadOfSales !== undefined ? Boolean(input.isHeadOfSales) : prev.isHeadOfSales,
        isTechnicalOfficeSectionHead:
          input.isTechnicalOfficeSectionHead !== undefined ? Boolean(input.isTechnicalOfficeSectionHead) : prev.isTechnicalOfficeSectionHead,
        customerId: input.customerId !== undefined ? input.customerId : prev.customerId,
      },
    });
    return { previous: prev, updated: next };
  });

  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: id,
    action: 'UPDATE_USER',
    oldValue: {
      fullName: previous.fullName,
      department: previous.department,
      section: previous.section,
      company: previous.company,
      reportToUserId: previous.reportToUserId,
      isTechnicalOfficeDepartmentHead: previous.isTechnicalOfficeDepartmentHead,
      isHeadOfSales: previous.isHeadOfSales,
      isTechnicalOfficeSectionHead: previous.isTechnicalOfficeSectionHead,
    },
    newValue: {
      fullName: updated.fullName,
      department: updated.department,
      section: updated.section,
      company: updated.company,
      reportToUserId: updated.reportToUserId,
      isTechnicalOfficeDepartmentHead: updated.isTechnicalOfficeDepartmentHead,
      isHeadOfSales: updated.isHeadOfSales,
      isTechnicalOfficeSectionHead: updated.isTechnicalOfficeSectionHead,
    },
  });
  return getUserById(id);
}

/** R13-5: the last active Sales Manager of a region stays (the server refuses; see salesRegionCoverage). */
async function protectLastRegionManager(userId: string, kind: 'DEACTIVATE' | 'LOCK' | 'REMOVE_MANAGER_ROLE') {
  const reason = await lastRegionManagerRefusal(userId, { kind });
  if (reason) throw Object.assign(new Error(reason), { code: 'CONFLICT', http: 409 });
}

async function protectLastAdmin(userId: string) {
  const prisma = requirePrisma();
  const link = await prisma.userRole.findFirst({
    where: { userId, role: { code: SYSTEM_ADMIN_ROLE_CODE } },
  });
  if (!link) return;
  const remaining = await countSystemAdministrators();
  if (remaining <= 1) {
    throw Object.assign(new Error('Cannot remove or disable the last SYSTEM_ADMINISTRATOR.'), {
      code: 'CONFLICT',
      http: 409,
    });
  }
}

export async function setUserActive(id: string, active: boolean, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'USER', 'DEACTIVATE');
  if (!active) {
    await protectLastAdmin(id);
    await protectLastRegionManager(id, 'DEACTIVATE');
  }
  const prisma = requirePrisma();
  const previous = await prisma.$transaction(async (tx) => {
    const prev = await tx.userAccount.findUnique({ where: { id } });
    if (!prev) throw Object.assign(new Error('User not found.'), { code: 'NOT_FOUND', http: 404 });
    await acquireDepartmentHierarchyLock(tx, [prev.department, 'Technical Office', 'Administration'], 'EXCLUSIVE');
    await lockUsersOrderedTx(tx, [id]);
    if (!active) {
      await rerouteOpenEscalationsOnDeactivationTx(tx, id, actor);
      await tx.userDelegation.updateMany({
        where: { isActive: true, OR: [{ workOwnerUserId: id }, { delegateUserId: id }] },
        data: {
          isActive: false,
          revokedAt: new Date(),
          revokedByUserId: actor.id ?? null,
          revokeReason: 'Automatically deactivated because participant account was deactivated.',
        },
      });
    }
    await tx.userAccount.update({
      where: { id },
      data: {
        isActive: active,
        status: active ? (prev.isLocked ? IdentityStatus.LOCKED : IdentityStatus.ACTIVE) : IdentityStatus.INACTIVE,
      },
    });
    if (!active) await endOpenResetCodes(tx, id);
    return prev;
  });
  if (!active) await revokeAllSessionsForUser(id);
  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: id,
    action: active ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
    oldValue: { isActive: previous.isActive },
    newValue: { isActive: active },
  });
  return getUserById(id);
}

/** A code that was sent before the administrator locked or closed the account does not open it again. */
async function endOpenResetCodes(tx: Prisma.TransactionClient, userId: string) {
  await tx.passwordResetTicket.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
}

export async function setUserLocked(id: string, locked: boolean, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'USER', 'LOCK');
  if (locked) {
    await protectLastAdmin(id);
    await protectLastRegionManager(id, 'LOCK');
  }
  const prisma = requirePrisma();
  const previous = await prisma.userAccount.findUnique({ where: { id } });
  if (!previous) throw Object.assign(new Error('User not found.'), { code: 'NOT_FOUND', http: 404 });
  await prisma.$transaction(async (tx) => {
    await lockUsersOrderedTx(tx, [id]);
    if (locked) await endOpenResetCodes(tx, id);
    await tx.userAccount.update({
      where: { id },
      data: {
        isLocked: locked,
        status: locked ? IdentityStatus.LOCKED : previous.isActive ? IdentityStatus.ACTIVE : IdentityStatus.INACTIVE,
        // Also when it is locked here: an account locked by wrong passwords can be opened by its own reset, one the administrator locked cannot.
        failedLoginAttempts: 0,
      },
    });
  });
  if (locked) await revokeAllSessionsForUser(id);
  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: id,
    action: locked ? 'LOCK_USER' : 'UNLOCK_USER',
    oldValue: { isLocked: previous.isLocked },
    newValue: { isLocked: locked },
  });
  return getUserById(id);
}

export async function issueAdminPasswordReset(id: string, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'USER', 'RESET_PASSWORD');
  const prisma = requirePrisma();
  const user = await prisma.userAccount.findUnique({ where: { id } });
  if (!user) throw Object.assign(new Error('User not found.'), { code: 'NOT_FOUND', http: 404 });
  // The code goes to the person, not to the administrator, whenever the mail service is set up.
  const emailed = isResetMailReady() && user.isActive;
  const token = emailed ? null : randomOpaqueToken();
  if (!token) await mailResetCode(user, actor.id ?? 'administrator', 60);
  else await prisma.passwordResetTicket.create({
    data: {
      userId: id,
      tokenHash: hashOpaqueToken(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdBy: actor.id,
    },
  });
  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: id,
    action: 'RESET_PASSWORD',
    message: emailed ? 'Password reset code e-mailed to the user.' : 'Password reset code shown to the administrator, to hand to the user (the code is not kept in the audit).',
  });
  // Without a mail service the code reaches the person only through the administrator, who sees it this once (owner decision 9, 26 December 2026).
  // Only the system administrator: whoever reads the code can sign in as that person.
  const includeToken = (!isResetMailReady() && actorHasRole(actor, SYSTEM_ADMIN_ROLE_CODE)) || includeAdminResetTokenInResponse();
  return {
    resetIssued: true,
    expiresInMinutes: 60,
    emailed,
    resetToken: includeToken && token ? token : undefined,
  };
}

export async function consumePasswordReset(token: string, newPassword: string) {
  const prisma = requirePrisma();
  const ticket = await prisma.passwordResetTicket.findUnique({
    where: { tokenHash: resetCodeHash(token) },
    include: { user: { select: { isActive: true, status: true, isLocked: true, failedLoginAttempts: true } } },
  });
  if (!ticket || ticket.usedAt || ticket.expiresAt < new Date()) {
    throw Object.assign(new Error('Invalid or expired password reset token.'), { code: 'VALIDATION_FAILED', http: 400 });
  }
  // A code the person asked for themselves does not open an account the administrator locked or closed since.
  if (!ticket.createdBy && !mayResetOwnPassword(ticket.user)) {
    throw Object.assign(new Error('Invalid or expired password reset token.'), { code: 'VALIDATION_FAILED', http: 400 });
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    // One after the other with a lock by the administrator, which ends the codes in its own step.
    await lockUsersOrderedTx(tx, [ticket.userId]);
    // Taken first, and only while it is still open: the same code sent several times at once works for one of them.
    const taken = await tx.passwordResetTicket.updateMany({ where: { id: ticket.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (taken.count !== 1) throw Object.assign(new Error('Invalid or expired password reset token.'), { code: 'VALIDATION_FAILED', http: 400 });
    const user = await tx.userAccount.findUniqueOrThrow({ where: { id: ticket.userId }, select: { isActive: true } });
    await tx.userAccount.update({
      where: { id: ticket.userId },
      data: { passwordHash, passwordChangedAt: new Date(), failedLoginAttempts: 0, isLocked: false, ...(user.isActive ? { status: IdentityStatus.ACTIVE } : {}) },
    });
    await tx.passwordResetTicket.updateMany({ where: { userId: ticket.userId, usedAt: null }, data: { usedAt: new Date() } });
  });
  await revokeAllSessionsForUser(ticket.userId);
  await writeAudit({ entity: 'UserAccount', entityId: ticket.userId, action: 'RESET_PASSWORD', message: 'Password reset completed' });
  return { success: true };
}

export async function assignRole(userId: string, roleCode: string, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'ROLE', 'MANAGE');
  if (actor.id && actor.id === userId) {
    throw Object.assign(new Error('You cannot assign roles to your own account.'), {
      code: 'UNAUTHORIZED',
      http: 403,
    });
  }
  if (roleCode === SYSTEM_ADMIN_ROLE_CODE && !actorHasRole(actor, SYSTEM_ADMIN_ROLE_CODE)) {
    throw Object.assign(new Error('Only a SYSTEM_ADMINISTRATOR can grant that role.'), {
      code: 'UNAUTHORIZED',
      http: 403,
    });
  }
  const prisma = requirePrisma();
  const user = await prisma.userAccount.findUnique({ where: { id: userId } });
  const role = await prisma.role.findUnique({ where: { code: roleCode } });
  if (!user || !role) throw Object.assign(new Error('User or role not found.'), { code: 'NOT_FOUND', http: 404 });
  if (!role.isActive) throw Object.assign(new Error('Role is inactive.'), { code: 'VALIDATION_FAILED', http: 400 });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId, roleId: role.id } },
    create: { userId, roleId: role.id, assignedBy: actor.id },
    update: {},
  });
  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: userId,
    action: 'ASSIGN_ROLE',
    newValue: { roleCode },
  });
  return getUserById(userId);
}

export async function removeRole(userId: string, roleCode: string, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'ROLE', 'MANAGE');
  if (actor.id && actor.id === userId) {
    throw Object.assign(new Error('You cannot remove roles from your own account.'), {
      code: 'UNAUTHORIZED',
      http: 403,
    });
  }
  if (roleCode === SYSTEM_ADMIN_ROLE_CODE) await protectLastAdmin(userId);
  if (roleCode === 'SALES_MANAGER') await protectLastRegionManager(userId, 'REMOVE_MANAGER_ROLE');
  const prisma = requirePrisma();
  const role = await prisma.role.findUnique({ where: { code: roleCode } });
  if (!role) throw Object.assign(new Error('Role not found.'), { code: 'NOT_FOUND', http: 404 });
  await prisma.userRole.deleteMany({ where: { userId, roleId: role.id } });
  await writeAudit({
    actor,
    entity: 'UserAccount',
    entityId: userId,
    action: 'REMOVE_ROLE',
    oldValue: { roleCode },
  });
  return getUserById(userId);
}

export async function listRoles() {
  const prisma = requirePrisma();
  const roles = await prisma.role.findMany({
    include: { _count: { select: { users: true, permissions: true } } },
    orderBy: { code: 'asc' },
  });
  return roles.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    userType: r.userType,
    isSystem: r.isSystem,
    isActive: r.isActive,
    userCount: r._count.users,
    permissionCount: r._count.permissions,
  }));
}

export async function getRoleDetail(idOrCode: string) {
  const prisma = requirePrisma();
  const role = await prisma.role.findFirst({
    where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
    include: {
      permissions: { include: { permission: true } },
      users: { include: { user: true } },
    },
  });
  if (!role) return null;
  return {
    id: role.id,
    code: role.code,
    name: role.name,
    description: role.description,
    userType: role.userType,
    isSystem: role.isSystem,
    isActive: role.isActive,
    permissions: role.permissions.map((p) => ({
      module: p.permission.module,
      resource: p.permission.resource,
      action: p.permission.action,
      description: p.permission.description,
    })),
    users: role.users.map((u) => ({ id: u.user.id, email: u.user.email, fullName: u.user.fullName })),
  };
}

export async function createRole(
  input: { code: string; name: string; description?: string; userType?: IdentityUserType },
  actor: RequestActor
) {
  requirePermission(actor, 'ADMIN', 'ROLE', 'CREATE');
  const prisma = requirePrisma();
  const role = await prisma.role.create({
    data: {
      code: input.code.trim().toUpperCase().replace(/\s+/g, '_'),
      name: input.name.trim(),
      description: input.description,
      userType: input.userType || 'internal',
      isSystem: false,
      isActive: true,
    },
  });
  await writeAudit({ actor, entity: 'Role', entityId: role.id, action: 'CREATE_ROLE', newValue: { code: role.code } });
  return getRoleDetail(role.id);
}

export async function updateRole(id: string, input: { name?: string; description?: string }, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'ROLE', 'UPDATE');
  const prisma = requirePrisma();
  const previous = await prisma.role.findUnique({ where: { id } });
  if (!previous) throw Object.assign(new Error('Role not found.'), { code: 'NOT_FOUND', http: 404 });
  await prisma.role.update({
    where: { id },
    data: { name: input.name ?? previous.name, description: input.description ?? previous.description },
  });
  await writeAudit({ actor, entity: 'Role', entityId: id, action: 'UPDATE_ROLE', oldValue: { name: previous.name }, newValue: input });
  return getRoleDetail(id);
}

export async function setRoleActive(id: string, active: boolean, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'ROLE', 'UPDATE');
  const prisma = requirePrisma();
  const role = await prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
  if (!role) throw Object.assign(new Error('Role not found.'), { code: 'NOT_FOUND', http: 404 });
  if (!active && role.code === SYSTEM_ADMIN_ROLE_CODE) {
    throw Object.assign(new Error('SYSTEM_ADMINISTRATOR cannot be deactivated.'), { code: 'CONFLICT', http: 409 });
  }
  await prisma.role.update({ where: { id }, data: { isActive: active } });
  await writeAudit({
    actor,
    entity: 'Role',
    entityId: id,
    action: active ? 'ACTIVATE_ROLE' : 'DEACTIVATE_ROLE',
    oldValue: { isActive: role.isActive },
    newValue: { isActive: active },
  });
  return getRoleDetail(id);
}

export async function setRolePermissions(id: string, triples: Array<{ module: string; resource: string; action: string }>, actor: RequestActor) {
  requirePermission(actor, 'ADMIN', 'ROLE', 'MANAGE');
  const prisma = requirePrisma();
  const role = await prisma.role.findUnique({ where: { id } });
  if (!role) throw Object.assign(new Error('Role not found.'), { code: 'NOT_FOUND', http: 404 });
  if (actor.id) {
    const selfAssigned = await prisma.userRole.findFirst({ where: { userId: actor.id, roleId: id } });
    if (selfAssigned) {
      throw Object.assign(new Error('You cannot change permissions on a role assigned to your own account.'), {
        code: 'UNAUTHORIZED',
        http: 403,
      });
    }
  }
  if (role.code === SYSTEM_ADMIN_ROLE_CODE && !actorHasRole(actor, SYSTEM_ADMIN_ROLE_CODE)) {
    throw Object.assign(new Error('Only a SYSTEM_ADMINISTRATOR can change that role.'), {
      code: 'UNAUTHORIZED',
      http: 403,
    });
  }
  const catalog = await prisma.permission.findMany();
  const wanted = triples.map((t) => `${t.module}:${t.resource}:${t.action}`);
  const selected = catalog.filter((p) => wanted.includes(`${p.module}:${p.resource}:${p.action}`));
  if (selected.length !== triples.length) {
    throw Object.assign(new Error('One or more permissions are not in the controlled catalog.'), { code: 'VALIDATION_FAILED', http: 400 });
  }
  const previous = await prisma.rolePermission.findMany({
    where: { roleId: id },
    include: { permission: true },
  });
  const prevCodes = previous.map((p) => `${p.permission.module}:${p.permission.resource}:${p.permission.action}`);
  await prisma.$transaction(async (tx) => {
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    for (const perm of selected) {
      await tx.rolePermission.create({ data: { roleId: id, permissionId: perm.id } });
    }
  });
  const added = wanted.filter((c) => !prevCodes.includes(c));
  const removed = prevCodes.filter((c) => !wanted.includes(c));
  if (added.length) {
    await writeAudit({ actor, entity: 'Role', entityId: id, action: 'ASSIGN_PERMISSION', newValue: { permissions: added } });
  }
  if (removed.length) {
    await writeAudit({ actor, entity: 'Role', entityId: id, action: 'REMOVE_PERMISSION', oldValue: { permissions: removed } });
  }
  return getRoleDetail(id);
}

export async function securitySummary() {
  const prisma = requirePrisma();
  const [active, locked, inactive, roles, permissions, recentLogins, failedLogins, adminActions] = await Promise.all([
    prisma.userAccount.count({ where: { isActive: true, isLocked: false } }),
    prisma.userAccount.count({ where: { isLocked: true } }),
    prisma.userAccount.count({ where: { isActive: false } }),
    prisma.role.count(),
    prisma.permission.count(),
    prisma.userAccount.findMany({
      where: { lastLoginAt: { not: null } },
      orderBy: { lastLoginAt: 'desc' },
      take: 8,
      select: { id: true, email: true, fullName: true, lastLoginAt: true },
    }),
    prisma.auditEvent.count({ where: { action: 'LOGIN_FAILURE' } }),
    prisma.auditEvent.findMany({
      where: { action: { in: ['CREATE_USER', 'UPDATE_USER', 'ASSIGN_ROLE', 'LOCK_USER', 'RESET_PASSWORD', 'CREATE_ROLE'] } },
      orderBy: { at: 'desc' },
      take: 15,
    }),
  ]);
  return { activeUsers: active, lockedUsers: locked, inactiveUsers: inactive, roleCount: roles, permissionCount: permissions, recentLogins, failedLoginAttempts: failedLogins, recentAdminActions: adminActions };
}
