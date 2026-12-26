import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';

/** What a business rule is called on the Administration page, and the values it takes. A setting without it is a technical switch. */
export interface BusinessRuleText {
  label: string;
  help: string;
  unit?: string;
  min?: number;
  max?: number;
}

const between = (min: number, max: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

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
  // Business rules the owner may still change (26 Dec 2026): read by the server each time they are used.
  'cables.quotationWaitsForMaster': {
    defaultValue: false,
    validate: (v: unknown) => typeof v === 'boolean',
    rule: { label: 'A quotation waits until its new cables are in the Cable Master', help: 'Off: Release, Costing and the offer go on, and adding the cable to the master waits by itself.' },
  },
  'cables.approverMayAddOwnUpload': {
    defaultValue: true,
    validate: (v: unknown) => typeof v === 'boolean',
    rule: { label: 'Managers and Section Heads add their own uploads to the Cable Master', help: 'Off: another manager or Section Head has to add them.' },
  },
  'cables.bomWeightTolerancePercent': {
    defaultValue: 3,
    validate: between(0, 20),
    rule: { label: 'BOM file: allowed difference between the materials and the cable weight', help: 'A bigger difference is shown to the engineer to check.', unit: '%', min: 0, max: 20 },
  },
  'cables.m2WeightShortfallPercent': {
    defaultValue: 30,
    validate: between(0, 60),
    rule: { label: 'BOM file: allowed shortfall when some materials are in m2', help: 'The weight of m2 materials is not in the file, so the kg add up to less than the cable weight.', unit: '%', min: 0, max: 60 },
  },
  'costing.approximateTapeWeights': {
    defaultValue: true,
    validate: (v: unknown) => typeof v === 'boolean',
    rule: { label: 'Cost a tape with an approximate weight until its real one is entered', help: 'Costing sees a warning naming each such tape. Off: the tape is left out of the cost, and the offer then needs a Sales manager.' },
  },
  'costing.tapeKgPerM2Thin': { defaultValue: 0.08, validate: between(0.01, 5), rule: { label: 'Approximate weight: tape up to 0.20 mm thick', help: 'The thickness is read from the description of the material.', unit: 'kg/m2', min: 0.01, max: 5 } },
  'costing.tapeKgPerM2Middle': { defaultValue: 0.1, validate: between(0.01, 5), rule: { label: 'Approximate weight: tape from 0.21 to 0.35 mm thick', help: 'As above.', unit: 'kg/m2', min: 0.01, max: 5 } },
  'costing.tapeKgPerM2Thick': { defaultValue: 0.16, validate: between(0.01, 5), rule: { label: 'Approximate weight: thicker tape, or no thickness in its description', help: 'As above.', unit: 'kg/m2', min: 0.01, max: 5 } },
} as const satisfies Record<string, { defaultValue: boolean | number; validate: (v: unknown) => boolean; rule?: BusinessRuleText }>;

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
    rule: ('rule' in definition ? definition.rule : null) as BusinessRuleText | null,
  }));
}
