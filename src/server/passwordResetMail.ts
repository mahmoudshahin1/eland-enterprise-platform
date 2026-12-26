/**
 * A forgotten password, by e-mail (owner decision 9 of 26 December 2026): the person types their address, the mail service the app already has
 * sends them a one-time code, and they choose a new password with it. Where that service is not set up, the administrator issues the code as before.
 *
 * What a stranger can learn from it: nothing. The answer is the same whether the address has an account or not, and it is given before the search.
 */
import crypto from 'node:crypto';
import { hashOpaqueToken } from '../domain/passwordService';
import { getPrisma } from './db';
import { enqueueEmail } from './emailOutboxService';
import { readMailConfig } from './email/mailConfig';
import { LOGIN_LOCK_THRESHOLD, writeAudit } from './identityService';

export const RESET_MAIL_EVENT = 'PASSWORD_RESET';
export const RESET_CODE_MINUTES = 30;
/** One mail per person in this time, however often the button is pressed. */
const PAUSE_MS = 2 * 60_000;

/** 80 random bits, written so that they can be read from one screen and typed on another: no 0/O, 1/I/L. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newResetCode(): string {
  const letters = Array.from({ length: 16 }, () => LETTERS[crypto.randomInt(LETTERS.length)]);
  return [0, 4, 8, 12].map((at) => letters.slice(at, at + 4).join('')).join('-');
}

/** The code as it is stored: typed in small letters or without its dashes it is still the same code. A code of the administrator is left as it is. */
export function resetCodeHash(typed: string): string {
  const plain = typed.trim().replace(/[\s-]/g, '').toUpperCase();
  return hashOpaqueToken(plain.length === 16 ? plain : typed.trim());
}

export type ResetAccount = { isActive: boolean; status: string; isLocked: boolean; failedLoginAttempts: number };

/** An account the administrator closed or locked is not opened by its own reset. One that locked itself by wrong passwords is. */
export function mayResetOwnPassword(user: ResetAccount): boolean {
  if (!user.isActive || user.status === 'INACTIVE') return false;
  const locked = user.isLocked || user.status === 'LOCKED';
  return !locked || user.failedLoginAttempts >= LOGIN_LOCK_THRESHOLD;
}

export function resetMailText(fullName: string, code: string, publicUrl: string | null): string {
  return [
    `Hello ${fullName},`,
    '',
    'Someone asked to set a new password for your account. If it was you, enter this code on the "Forgot password" page:',
    '',
    code,
    '',
    `The code works once, for ${RESET_CODE_MINUTES} minutes.${publicUrl ? ` The app: ${publicUrl}` : ''}`,
    'If it was not you, ignore this mail: your password stays as it is.',
  ].join('\n');
}

export function isResetMailReady(): boolean {
  return readMailConfig().transport !== 'off';
}

/** Makes a code for one person and queues its mail. The code itself is not kept anywhere but in that mail. */
export async function mailResetCode(user: { id: string; email: string; fullName: string }, issuedBy: string | null, minutes = RESET_CODE_MINUTES): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const code = newResetCode();
  await prisma.passwordResetTicket.create({
    data: { userId: user.id, tokenHash: resetCodeHash(code), expiresAt: new Date(Date.now() + minutes * 60_000), createdBy: issuedBy },
  });
  await enqueueEmail({
    toAddress: user.email,
    subject: 'Your code for a new password',
    bodyText: resetMailText(user.fullName, code, readMailConfig().publicUrl),
    eventCode: RESET_MAIL_EVENT,
    entityType: 'UserAccount',
    entityId: user.id,
  });
}

/** What happens after "send me a code". Says nothing to the caller about what it found. */
export async function sendResetCodeTo(email: string): Promise<void> {
  const prisma = getPrisma();
  const address = email.trim().toLowerCase();
  if (!prisma || !address || !isResetMailReady()) return;
  const user = await prisma.userAccount.findFirst({
    where: { email: { equals: address, mode: 'insensitive' } },
    select: { id: true, email: true, fullName: true, isActive: true, status: true, isLocked: true, failedLoginAttempts: true },
  });
  if (!user || !mayResetOwnPassword(user)) return;
  const recent = await prisma.passwordResetTicket.findFirst({ where: { userId: user.id, createdBy: null, createdAt: { gt: new Date(Date.now() - PAUSE_MS) } }, select: { id: true } });
  if (recent) return;
  await mailResetCode(user, null);
  await writeAudit({ entity: 'UserAccount', entityId: user.id, action: 'RESET_PASSWORD', message: 'Password reset code e-mailed at the request of the sign-in page' });
}
