import { getPrisma } from './db';
import { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { issue } from '../platform/errors/domainError';

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function listCountries(active?: boolean) {
  return db().country.findMany({ where: active === undefined ? undefined : { active }, orderBy: { code: 'asc' } });
}

export async function upsertCountry(actor: RequestActor, input: { code: string; name: string; active?: boolean }) {
  const code = String(input.code || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  if (!/^[A-Z]{2}$/.test(code) || !name) throw issue('VALIDATION_FAILED', 'Country code must be ISO-2 and name is required.');
  const prisma = db();
  const previous = await prisma.country.findUnique({ where: { code } });
  const country = await prisma.country.upsert({ where: { code }, create: { code, name, active: input.active ?? true }, update: { name, ...(input.active === undefined ? {} : { active: input.active }) } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'Country', entityId: code, action: previous ? 'UPDATE' : 'CREATE', oldValue: previous, newValue: country, message: `Country ${code} ${previous ? 'updated' : 'created'}` });
  return country;
}

export async function listTechnicalStandards(active?: boolean) {
  return db().technicalStandard.findMany({ where: active === undefined ? undefined : { active }, orderBy: { code: 'asc' } });
}

export async function upsertTechnicalStandard(actor: RequestActor, input: { code: string; title: string; issuingBody?: string | null; edition?: string | null; verified?: boolean; active?: boolean }) {
  const code = String(input.code || '').trim().toUpperCase();
  const title = String(input.title || '').trim();
  if (!code || !title) throw issue('VALIDATION_FAILED', 'Technical standard code and title are required.');
  const prisma = db();
  const previous = await prisma.technicalStandard.findUnique({ where: { code } });
  const standard = await prisma.technicalStandard.upsert({ where: { code }, create: { code, title, issuingBody: input.issuingBody ?? null, edition: input.edition ?? null, verified: input.verified ?? false, active: input.active ?? true }, update: { title, issuingBody: input.issuingBody === undefined ? undefined : input.issuingBody, edition: input.edition === undefined ? undefined : input.edition, verified: input.verified === undefined ? undefined : input.verified, active: input.active === undefined ? undefined : input.active } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'TechnicalStandard', entityId: code, action: previous ? 'UPDATE' : 'CREATE', oldValue: previous, newValue: standard, message: `Technical standard ${code} ${previous ? 'updated' : 'created'}` });
  return standard;
}

export async function listCableStandards(materialNumber: string) {
  return db().cableStandard.findMany({ where: { cableMaterialNumber: materialNumber }, include: { standard: true }, orderBy: [{ role: 'asc' }, { standardCode: 'asc' }] });
}

export async function replaceCableStandards(actor: RequestActor, materialNumber: string, rows: Array<{ standardCode: string; role?: string }>) {
  const prisma = db();
  const cable = await prisma.cableMaster.findUnique({ where: { materialNumber }, select: { materialNumber: true } });
  if (!cable) throw issue('NOT_FOUND', `Cable ${materialNumber} was not found.`);
  const normalized = rows.map((row) => ({ standardCode: String(row.standardCode || '').trim().toUpperCase(), role: String(row.role || 'ADDITIONAL').trim().toUpperCase() }));
  if (normalized.some((row) => !row.standardCode || !['PRIMARY', 'ADDITIONAL'].includes(row.role))) throw issue('VALIDATION_FAILED', 'Each cable standard requires a code and PRIMARY or ADDITIONAL role.');
  const standards = await prisma.technicalStandard.findMany({ where: { code: { in: normalized.map((row) => row.standardCode) }, active: true }, select: { code: true } });
  const allowed = new Set(standards.map((row) => row.code));
  const missing = normalized.find((row) => !allowed.has(row.standardCode));
  if (missing) throw issue('VALIDATION_FAILED', `Technical standard ${missing.standardCode} is missing or inactive.`);
  const result = await prisma.$transaction(async (tx) => {
    await tx.cableStandard.deleteMany({ where: { cableMaterialNumber: materialNumber } });
    return Promise.all(normalized.map((row) => tx.cableStandard.create({ data: { cableMaterialNumber: materialNumber, standardCode: row.standardCode, role: row.role }, include: { standard: true } })));
  });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CableStandard', entityId: materialNumber, action: 'REPLACE', newValue: result, message: `Cable standards replaced for ${materialNumber}` });
  return result;
}
