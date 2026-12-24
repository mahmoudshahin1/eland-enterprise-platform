import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { bomVersionForEdit } from './cableVersions/nextBomVersionForEdit';
import { usedBomSpansVersions } from './cableVersions/bomUseGuard';
import { bomLinesCostingReads, bomVersionsInForce } from './bomVersionRepository';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

function actorLabel(actor: { id?: string; name?: string; email?: string }) {
  return actor.name || actor.email || actor.id || 'system';
}

function toDisplayPercent(scrap: Prisma.Decimal | number | null | undefined): number | null {
  if (scrap == null) return null;
  const n = Number(scrap);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10000) / 100;
}

function fromDisplayPercent(percent: number): number {
  return Math.round((percent / 100) * 1000000) / 1000000;
}

async function appendBomScrapAudit(
  entityId: string,
  action: string,
  actor: { id?: string; name?: string; email?: string },
  oldValue?: unknown,
  newValue?: unknown,
  message?: string
) {
  const prisma = requirePrisma();
  await prisma.auditEvent.create({
    data: {
      actorId: actor.id,
      actorName: actorLabel(actor),
      entity: 'GovernedBomLine',
      entityId,
      action,
      oldValue: oldValue != null ? (oldValue as Prisma.InputJsonValue) : undefined,
      newValue: newValue != null ? (newValue as Prisma.InputJsonValue) : undefined,
      message,
    },
  });
}

export async function listCablesForBomScrap(search?: string) {
  const prisma = requirePrisma();
  const governed = await prisma.governedBomLine.findMany({
    where: { status: 'APPROVED' },
    select: { cableMaterialNumber: true },
    distinct: ['cableMaterialNumber'],
  });
  const source = await prisma.cableBomLine.findMany({
    where: { status: 'ACTIVE' },
    select: { cableMaterialNumber: true },
    distinct: ['cableMaterialNumber'],
  });
  const numbers = Array.from(
    new Set([...governed.map((g) => g.cableMaterialNumber), ...source.map((s) => s.cableMaterialNumber)])
  ).sort();

  const cables = await prisma.cableMaster.findMany({
    where: {
      materialNumber: { in: numbers },
      ...(search
        ? {
            OR: [
              { materialNumber: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    select: { materialNumber: true, description: true },
    orderBy: { materialNumber: 'asc' },
    take: search ? 200 : undefined,
  });

  const cableSet = new Set(cables.map((c) => c.materialNumber));
  const extras = numbers.filter((n) => !cableSet.has(n) && (!search || n.toLowerCase().includes(search.toLowerCase())));

  return [
    ...cables.map((c) => ({ materialNumber: c.materialNumber, description: c.description || c.materialNumber })),
    ...extras.map((n) => ({ materialNumber: n, description: n })),
  ];
}

export type BomScrapLineDto = {
  id: string;
  source: 'GOVERNED' | 'SOURCE';
  rawMaterialCode: string;
  rawMaterialDescription: string;
  consumptionPerKm: number;
  uom: string;
  scrapPercent: number | null;
  bomVersion: number;
  status: string;
};

/**
 * The BOM lines of a cable that the scrap screen shows and saves: the ones Costing reads for it. Of the BOM in force only
 * (bomLinesCostingReads): its approved governed lines, else its source lines.
 */
async function scrapLinesCostingReads(db: Prisma.TransactionClient, matNo: string): Promise<BomScrapLineDto[]> {
  const include = { rawMaterial: { select: { description: true } } } as const;
  const orderBy = { rawMaterialCode: 'asc' } as const;
  const governed = await bomLinesCostingReads(await db.governedBomLine.findMany({ where: { cableMaterialNumber: matNo, status: 'APPROVED' }, include, orderBy }), [matNo], db);
  if (governed.length > 0) {
    return governed.map((g) => ({
      id: g.id,
      source: 'GOVERNED' as const,
      rawMaterialCode: g.rawMaterialCode,
      rawMaterialDescription: g.rawMaterial.description,
      consumptionPerKm: Number(g.consumption),
      uom: g.uom,
      scrapPercent: toDisplayPercent(g.scrapPercentage),
      bomVersion: g.bomVersion,
      status: g.status,
    }));
  }
  const source = await bomLinesCostingReads(await db.cableBomLine.findMany({ where: { cableMaterialNumber: matNo, status: 'ACTIVE' }, include, orderBy }), [matNo], db);
  return source.map((s) => ({
    id: s.id,
    source: 'SOURCE' as const,
    rawMaterialCode: s.rawMaterialCode,
    rawMaterialDescription: s.rawMaterial?.description || s.rawMaterialCode,
    consumptionPerKm: Number(s.consumption),
    uom: s.uom,
    scrapPercent: toDisplayPercent(s.scrap),
    bomVersion: s.bomVersion,
    status: s.status,
  }));
}

export async function getBomScrapLines(cableMaterialNumber: string): Promise<{
  cableMaterialNumber: string;
  cableDescription: string | null;
  lines: BomScrapLineDto[];
}> {
  const prisma = requirePrisma();
  const matNo = cableMaterialNumber.trim();

  const cable = await prisma.cableMaster.findUnique({
    where: { materialNumber: matNo },
    select: { description: true },
  });

  return {
    cableMaterialNumber: matNo,
    cableDescription: cable?.description ?? null,
    lines: await scrapLinesCostingReads(prisma, matNo),
  };
}

export type BomScrapUpdateInput = {
  id: string;
  source: 'GOVERNED' | 'SOURCE';
  scrapPercent: number | null;
};

function validateScrapPercent(percent: number | null): string | null {
  if (percent == null) return null;
  if (!Number.isFinite(percent)) return 'Scrap must be a number.';
  if (percent < 0) return 'Scrap cannot be negative.';
  if (percent >= 100) return 'Scrap must be less than 100%.';
  return null;
}

/** A save the cable's BOM versions do not allow: nothing of that cable is written. */
const versionConflict = (message: string) => Object.assign(new Error(message), { code: 'BOM_VERSION_CONFLICT' });

/**
 * Checks one row before anything is written: it names a line of the BOM in force. A line of another version is refused. One exception, kept
 * from O50: a governed line the screen still holds from an earlier version, carried over unchanged into the version in force (an edit copies
 * the lines), takes the scrap there.
 */
async function assertScrapRow(tx: Prisma.TransactionClient, matNo: string, row: BomScrapUpdateInput, inForce: number | null): Promise<void> {
  const err = validateScrapPercent(row.scrapPercent);
  if (err) throw Object.assign(new Error(err), { code: 'INVALID_SCRAP_RATE' });
  const governed = row.source === 'GOVERNED';
  const line = governed ? await tx.governedBomLine.findUnique({ where: { id: row.id } }) : await tx.cableBomLine.findUnique({ where: { id: row.id } });
  if (!line || line.cableMaterialNumber !== matNo) {
    throw Object.assign(new Error(`${governed ? 'Governed' : 'Source'} BOM line not found: ${row.id}`), { code: 'NOT_FOUND' });
  }
  if (inForce === null || line.bomVersion === inForce) return;
  if (governed) {
    const { rawMaterialCode, processStage, consumption, uom } = line;
    const carried = await tx.governedBomLine.count({ where: { cableMaterialNumber: matNo, bomVersion: inForce, rawMaterialCode, processStage, consumption, uom, status: 'APPROVED' } });
    if (carried) return;
  }
  throw versionConflict(`BOM line ${line.rawMaterialCode} of cable ${matNo} belongs to BOM version ${line.bomVersion}, but the cable's BOM is now version ${inForce}. Reload the BOM and enter the scrap again.`);
}

export async function bulkUpdateBomScrap(
  cableMaterialNumber: string,
  updates: BomScrapUpdateInput[],
  actor: { id?: string; name?: string; email?: string }
) {
  const prisma = requirePrisma();
  const matNo = cableMaterialNumber.trim();
  const results: BomScrapLineDto[] = [];
  const audits: Array<Parameters<typeof appendBomScrapAudit>> = [];

  // O50: a scrap edit of a BOM that a quotation or an earlier cable version used is written as the NEXT BOM version (the lines are copied),
  // never in place. One new version serves every row of this save.
  await prisma.$transaction(async (tx) => {
  // One writer per cable: no import writes a new BOM version between the checks below and the edit.
  await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${matNo} FOR UPDATE`;
  const inForce = (await bomVersionsInForce([matNo], undefined, tx))(matNo);
  const versions = [...new Set((await scrapLinesCostingReads(tx, matNo)).map((l) => l.bomVersion))].sort((a, b) => a - b);
  if (await usedBomSpansVersions(tx, matNo, versions)) {
    throw versionConflict(`Cable ${matNo} has BOM lines of versions ${versions.join(', ')} and none is in force, and the BOM is used. Settle its BOM versions first; nothing was saved.`);
  }
  for (const row of updates) await assertScrapRow(tx, matNo, row, inForce);
  const forEdit = new Map<number, number>();
  const versionFor = async (lineVersion: number) => {
    const base = inForce ?? lineVersion;
    const known = forEdit.get(base);
    if (known != null) return known;
    const r = await bomVersionForEdit(tx, matNo, base, { by: actorLabel(actor), reason: 'Scrap edited', source: 'BOM_SCRAP', approverId: actor.id ?? null, exactVersion: true });
    forEdit.set(base, r.bomVersionNo);
    return r.bomVersionNo;
  };
  for (const row of updates) {
    const scrapDecimal = row.scrapPercent != null ? fromDisplayPercent(row.scrapPercent) : null;

    if (row.source === 'GOVERNED') {
      const existing = await tx.governedBomLine.findUniqueOrThrow({ where: { id: row.id } });
      const atVersion = await versionFor(existing.bomVersion);
      const updated = await tx.governedBomLine.update({
        where: atVersion === existing.bomVersion ? { id: row.id } : {
          cableMaterialNumber_rawMaterialCode_bomVersion_processStage: { cableMaterialNumber: matNo, rawMaterialCode: existing.rawMaterialCode, bomVersion: atVersion, processStage: existing.processStage },
        },
        data: {
          scrapPercentage: scrapDecimal,
          reviewer: actorLabel(actor),
        },
        include: { rawMaterial: { select: { description: true } } },
      });
      audits.push([
        updated.id,
        'BOM_SCRAP_UPDATED',
        actor,
        { scrapPercent: toDisplayPercent(existing.scrapPercentage), bomVersion: existing.bomVersion },
        { scrapPercent: row.scrapPercent, bomVersion: atVersion },
        `Cable ${matNo} / RM ${updated.rawMaterialCode}${atVersion !== existing.bomVersion ? ` (written as BOM version ${atVersion}, version ${existing.bomVersion} is in use)` : ''}`,
      ]);
      results.push({
        id: updated.id,
        source: 'GOVERNED',
        rawMaterialCode: updated.rawMaterialCode,
        rawMaterialDescription: updated.rawMaterial.description,
        consumptionPerKm: Number(updated.consumption),
        uom: updated.uom,
        scrapPercent: toDisplayPercent(updated.scrapPercentage),
        bomVersion: updated.bomVersion,
        status: updated.status,
      });
      continue;
    }

    const source = await tx.cableBomLine.findUniqueOrThrow({ where: { id: row.id } });
    const atVersion = await versionFor(source.bomVersion);

    const upserted = await tx.governedBomLine.upsert({
      where: {
        cableMaterialNumber_rawMaterialCode_bomVersion_processStage: {
          cableMaterialNumber: matNo,
          rawMaterialCode: source.rawMaterialCode,
          bomVersion: atVersion,
          processStage: source.processStage,
        },
      },
      create: {
        cableMaterialNumber: matNo,
        rawMaterialCode: source.rawMaterialCode,
        consumption: source.consumption,
        uom: source.uom,
        scrapPercentage: scrapDecimal,
        bomVersion: atVersion,
        processStage: source.processStage,
        status: 'APPROVED',
        approvedBy: actorLabel(actor),
        reviewer: actorLabel(actor),
      },
      update: {
        scrapPercentage: scrapDecimal,
        reviewer: actorLabel(actor),
      },
      include: { rawMaterial: { select: { description: true } } },
    });

    audits.push([
      upserted.id,
      'BOM_SCRAP_GOVERNED_FROM_SOURCE',
      actor,
      undefined,
      { scrapPercent: row.scrapPercent, sourceLineId: row.id, bomVersion: atVersion },
      `Cable ${matNo} / RM ${upserted.rawMaterialCode}${atVersion !== source.bomVersion ? ` (written as BOM version ${atVersion}, version ${source.bomVersion} is in use)` : ''}`,
    ]);

    results.push({
      id: upserted.id,
      source: 'GOVERNED',
      rawMaterialCode: upserted.rawMaterialCode,
      rawMaterialDescription: upserted.rawMaterial.description,
      consumptionPerKm: Number(upserted.consumption),
      uom: upserted.uom,
      scrapPercent: toDisplayPercent(upserted.scrapPercentage),
      bomVersion: upserted.bomVersion,
      status: upserted.status,
    });
  }
  }, { timeout: 30000 });
  for (const a of audits) await appendBomScrapAudit(...a);

  return { cableMaterialNumber: matNo, lines: results };
}
