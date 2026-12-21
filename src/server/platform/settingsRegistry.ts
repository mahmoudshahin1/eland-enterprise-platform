import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';

export const ADMIN_SETTING_DEFINITIONS = {
  'security.autoUnlockMinutes': { defaultValue: 0, validate: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'notifications.emailEnabled': { defaultValue: false, validate: (v: unknown) => typeof v === 'boolean' },
  'storage.maxImportBytes': { defaultValue: 50 * 1024 * 1024, validate: (v: unknown) => Number.isInteger(v) && (v as number) > 0 },
  'storage.maxDocumentBytes': { defaultValue: 10 * 1024 * 1024, validate: (v: unknown) => Number.isInteger(v) && (v as number) > 0 },
  'workflow.emergencyPublishEnabled': { defaultValue: false, validate: (v: unknown) => typeof v === 'boolean' },
  // Flow switches are explicit rollout controls. STANDARD stays on for compatibility;
  // the other flows remain opt-in until their parity transcripts are approved.
  'workflow.engine.standard': { defaultValue: true, validate: (v: unknown) => typeof v === 'boolean' },
  'workflow.engine.vip': { defaultValue: false, validate: (v: unknown) => typeof v === 'boolean' },
  'workflow.engine.customCable': { defaultValue: false, validate: (v: unknown) => typeof v === 'boolean' },
  'workflow.engine.orderRelease': { defaultValue: false, validate: (v: unknown) => typeof v === 'boolean' },
  // R13-2 (D9): the UI_PILOT_R13 pilot look's admin-wide kill switch. On by default; turned off here, it is off
  // for every internal user with no exception, whatever their own per-user switch says.
  'ui.pilotR13Enabled': { defaultValue: true, validate: (v: unknown) => typeof v === 'boolean' },
} as const;

export type AdminSettingKey = keyof typeof ADMIN_SETTING_DEFINITIONS;

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function getAdminSetting<T>(key: AdminSettingKey): Promise<T> {
  const definition = ADMIN_SETTING_DEFINITIONS[key];
  const row = await requirePrisma().adminSetting.findUnique({ where: { key } });
  return (row?.valueJson ?? definition.defaultValue) as T;
}

export async function setAdminSetting(
  key: AdminSettingKey,
  value: Prisma.InputJsonValue,
  updatedById?: string,
) {
  const definition = ADMIN_SETTING_DEFINITIONS[key];
  if (!definition.validate(value)) {
    throw Object.assign(new Error(`Invalid value for admin setting ${key}`), {
      code: 'VALIDATION_FAILED',
      http: 400,
    });
  }

  const prisma = requirePrisma();
  return prisma.adminSetting.upsert({
    where: { key },
    create: { key, valueJson: value, updatedById },
    update: { valueJson: value, version: { increment: 1 }, updatedById },
  });
}

export async function listAdminSettings() {
  const rows = await requirePrisma().adminSetting.findMany({ orderBy: { key: 'asc' } });
  const persisted = new Map(rows.map((row) => [row.key, row.valueJson]));
  return Object.entries(ADMIN_SETTING_DEFINITIONS).map(([key, definition]) => ({
    key,
    valueJson: persisted.get(key) ?? definition.defaultValue,
    persisted: persisted.has(key),
  }));
}
