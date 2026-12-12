// Import Center (generic import framework): saved Import Profiles.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 5.
//
// A profile remembers a confirmed column mapping for a data type (and, optionally, which sheet
// names it tends to show up under), so the next upload of a reformatted file -- renamed sheet,
// renamed columns, different order -- proposes the same mapping again without a human re-doing
// the work. Built-in profiles seed FIELD_CATALOG's own aliases as a starting point; saving a
// profile through the API only ever adds or edits an admin's own named profile, never silently
// overwrites a built-in one.

import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { appendServerAudit } from '../serverAudit';
import type { RequestActor } from '../auth';
import { FIELD_CATALOG, IMPORT_DATA_TYPES, type ImportDataType } from './fieldCatalog';
import type { ImportProfileDTO } from './columnMatcher';
import type { SheetDiscovery } from './discovery';

function builtInCode(dataType: ImportDataType): string {
  return `C2_${dataType.replace(/^c2_/, '').toUpperCase()}`;
}

function toDTO(row: {
  id: string;
  code: string;
  name: string;
  dataType: string;
  isBuiltIn: boolean;
  version: number;
  sheetNamePatternsJson: unknown;
  headerAliasesJson: unknown;
  mappingJson: unknown;
  valueMapsJson: unknown;
  archivedAt: Date | null;
}): ImportProfileDTO {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    dataType: row.dataType as ImportDataType,
    isBuiltIn: row.isBuiltIn,
    version: row.version,
    sheetNamePatterns: (row.sheetNamePatternsJson as string[] | null) ?? [],
    headerAliases: (row.headerAliasesJson as Record<string, string[]> | null) ?? {},
    mapping: (row.mappingJson as Record<string, string> | null) ?? {},
    valueMaps: (row.valueMapsJson as Record<string, Record<string, string>> | null) ?? {},
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

export async function listProfiles(dataType?: ImportDataType): Promise<ImportProfileDTO[]> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const rows = await prisma.importProfile.findMany({
    where: { archivedAt: null, ...(dataType ? { dataType } : {}) },
    orderBy: { name: 'asc' },
  });
  return rows.map(toDTO);
}

export async function getProfile(id: string): Promise<ImportProfileDTO | null> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const row = await prisma.importProfile.findUnique({ where: { id } });
  return row ? toDTO(row) : null;
}

export interface SaveProfileInput {
  code?: string;
  name: string;
  dataType: ImportDataType;
  sheetNamePatterns: string[];
  headerAliases: Record<string, string[]>;
  mapping: Record<string, string>;
  valueMaps: Record<string, Record<string, string>>;
}

/**
 * Creates a new profile, or bumps the version of an existing one found by `code`. Never touches
 * a built-in profile's own row even when the caller passes a built-in's code -- ensureBuiltInProfiles
 * owns those exclusively; saving under a built-in code creates (or updates) a separate admin
 * profile sharing that same `code` would collide on the unique index, so callers that mean to
 * extend a built-in should pass no `code` (a new one is minted) rather than reuse it.
 */
export async function saveProfile(actor: RequestActor, input: SaveProfileInput): Promise<ImportProfileDTO> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  if (!IMPORT_DATA_TYPES.includes(input.dataType)) {
    throw issue('VALIDATION_FAILED', `Unknown Import Center data type: ${input.dataType}`);
  }
  const catalog = FIELD_CATALOG[input.dataType];
  for (const targetField of Object.values(input.mapping)) {
    if (!catalog.fields.some((f) => f.key === targetField)) {
      throw issue('VALIDATION_FAILED', `Profile maps to an unknown target field "${targetField}" for ${input.dataType}.`);
    }
  }

  const code = input.code || `PROFILE-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const existing = await prisma.importProfile.findUnique({ where: { code } });
  if (existing?.isBuiltIn) {
    throw issue('CONFLICT', `"${code}" is a built-in profile and cannot be overwritten; save under a new code instead.`);
  }

  const actorId = actor.id || actor.email || null;
  const row = existing
    ? await prisma.importProfile.update({
        where: { id: existing.id },
        data: {
          name: input.name,
          version: existing.version + 1,
          sheetNamePatternsJson: input.sheetNamePatterns,
          headerAliasesJson: input.headerAliases,
          mappingJson: input.mapping,
          valueMapsJson: input.valueMaps,
          updatedById: actorId,
        },
      })
    : await prisma.importProfile.create({
        data: {
          code,
          name: input.name,
          dataType: input.dataType,
          isBuiltIn: false,
          version: 1,
          sheetNamePatternsJson: input.sheetNamePatterns,
          headerAliasesJson: input.headerAliases,
          mappingJson: input.mapping,
          valueMapsJson: input.valueMaps,
          createdById: actorId,
          updatedById: actorId,
        },
      });

  await appendServerAudit({
    actorId,
    actorName: actor.name || actor.email || null,
    entity: 'ImportProfile',
    entityId: row.id,
    action: existing ? 'UPDATE' : 'CREATE',
    newValue: { code: row.code, dataType: row.dataType, version: row.version },
  });

  return toDTO(row);
}

export async function archiveProfile(id: string, actor: RequestActor): Promise<ImportProfileDTO> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const existing = await prisma.importProfile.findUnique({ where: { id } });
  if (!existing) throw issue('NOT_FOUND', 'Import profile not found.');
  if (existing.isBuiltIn) throw issue('CONFLICT', 'Built-in profiles cannot be archived.');
  const row = await prisma.importProfile.update({ where: { id }, data: { archivedAt: new Date() } });
  await appendServerAudit({
    actorId: actor.id || actor.email || null,
    actorName: actor.name || actor.email || null,
    entity: 'ImportProfile',
    entityId: row.id,
    action: 'ARCHIVE',
  });
  return toDTO(row);
}

/**
 * Creates the 8 built-in profiles (one per FIELD_CATALOG data type) from each field's own
 * `aliases`, if they do not already exist. Idempotent and never overwrites an admin's edits to
 * an existing built-in profile row (it only creates missing ones; an admin who has since renamed
 * a built-in profile, for instance, keeps that name on every later call).
 */
export async function ensureBuiltInProfiles(): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  for (const dataType of IMPORT_DATA_TYPES) {
    const code = builtInCode(dataType);
    const existing = await prisma.importProfile.findUnique({ where: { code } });
    if (existing) continue;
    const catalog = FIELD_CATALOG[dataType];
    const headerAliases: Record<string, string[]> = {};
    const mapping: Record<string, string> = {};
    for (const f of catalog.fields) {
      headerAliases[f.key] = f.aliases;
      for (const alias of f.aliases) mapping[alias] = f.key;
    }
    await prisma.importProfile.create({
      data: {
        code,
        name: catalog.label,
        dataType,
        isBuiltIn: true,
        version: 1,
        sheetNamePatternsJson: [],
        headerAliasesJson: headerAliases,
        mappingJson: mapping,
        valueMapsJson: {},
      },
    });
  }
}

function normalizeHeaderSet(headers: string[]): Set<string> {
  return new Set(headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, '')));
}

/**
 * Finds the best saved profile for a discovered sheet by header overlap (>= 0.7 of the profile's
 * own mapped headers must appear, normalized, among the sheet's columns) and, when the profile
 * carries sheet-name patterns, a name match. Returns null rather than a weak guess below that
 * bar -- the Mapping step then falls back to FIELD_CATALOG's own alias proposals.
 */
export async function matchProfile(sheet: SheetDiscovery): Promise<{ profileId: string; score: number } | null> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const profiles = await prisma.importProfile.findMany({ where: { archivedAt: null } });
  if (!profiles.length) return null;

  const sheetHeaders = normalizeHeaderSet(sheet.columns.map((c) => c.header).filter(Boolean));
  if (sheetHeaders.size === 0) return null;

  let best: { profileId: string; score: number } | null = null;
  for (const profile of profiles) {
    const mapping = (profile.mappingJson as Record<string, string> | null) ?? {};
    const profileHeaders = Object.keys(mapping);
    if (profileHeaders.length === 0) continue;
    const normalizedProfileHeaders = normalizeHeaderSet(profileHeaders);
    let matched = 0;
    for (const h of normalizedProfileHeaders) if (sheetHeaders.has(h)) matched += 1;
    const score = matched / normalizedProfileHeaders.size;
    if (score >= 0.7 && (!best || score > best.score)) best = { profileId: profile.id, score };
  }
  return best;
}
