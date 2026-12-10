/** Read-only: the released cable closest to a custom cable request's new design (Technical Office approval). */
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { getCustomCableDetail } from './customCableDetailRepository';
import { compareRows, mergedAttributes, pickNearest, type CableSpec, type CompareRow } from '../domain/nearestCable';

export interface NearestCableView {
  design: { materialNumber: string; description: string } | null;
  nearest: { materialNumber: string; description: string; approvalStatus: string; score: number } | null;
  rows: CompareRow[];
}

type CableRow = {
  materialNumber: string;
  description: string;
  approvalStatus: string;
  voltage: string | null;
  standard: string | null;
  cores: string | null;
  conductor: string | null;
  conductorSize: string | null;
  insulation: string | null;
  screen: string | null;
  armour: string | null;
  sheath: string | null;
  sheathColour: string | null;
  diameter: unknown;
  weight: unknown;
};

const SELECT = {
  materialNumber: true, description: true, approvalStatus: true, voltage: true, standard: true, cores: true, conductor: true,
  conductorSize: true, insulation: true, screen: true, armour: true, sheath: true, sheathColour: true, diameter: true, weight: true,
} as const;

const numOrNull = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

function toSpec(c: CableRow, bomCodes: string[]): CableSpec {
  const { voltage, standard, cores, conductor, conductorSize, insulation, screen, armour, sheath, sheathColour } = c;
  return {
    materialNumber: c.materialNumber,
    description: c.description,
    attributes: mergedAttributes({ voltage, standard, cores, conductor, conductorSize, insulation, screen, armour, sheath, sheathColour }, c.description),
    diameterMm: numOrNull(c.diameter),
    weightKgKm: numOrNull(c.weight),
    bomCodes,
  };
}

export async function getNearestCable(requestId: string, actor: RequestActor): Promise<NearestCableView> {
  // Scope and visibility checks live in the detail repository (404 outside the actor's scope).
  const detail = await getCustomCableDetail(requestId, actor);
  const materialNumber = detail.request.createdMaterialNumber || detail.cable?.materialNumber;
  if (!materialNumber) return { design: null, nearest: null, rows: [] };
  const db = getPrisma();
  const own = (await db.cableMaster.findUnique({ where: { materialNumber }, select: SELECT })) as CableRow | null;
  if (!own) return { design: null, nearest: null, rows: [] };
  const design = toSpec(own, detail.bom.map((b) => b.rawMaterialCode));

  // The master holds a few thousand cables at most: score the active ones of the same voltage in memory.
  const candidates = (await db.cableMaster.findMany({
    where: { materialNumber: { not: materialNumber }, status: 'ACTIVE', approvalStatus: { notIn: ['PENDING_TO_APPROVAL', 'REJECTED'] } },
    select: SELECT,
    take: 5000,
  })) as CableRow[];
  if (!candidates.length) return { design: { materialNumber, description: own.description }, nearest: null, rows: [] };

  const sameVoltage = candidates.filter((c) => toSpec(c, []).attributes.voltage === design.attributes.voltage);
  const pool = sameVoltage.length ? sameVoltage : candidates;
  const bom = await db.cableBomLine.findMany({
    where: { cableMaterialNumber: { in: pool.map((c) => c.materialNumber) }, status: 'ACTIVE' },
    select: { cableMaterialNumber: true, rawMaterialCode: true },
  });
  const codes = new Map<string, string[]>();
  for (const b of bom) codes.set(b.cableMaterialNumber, [...(codes.get(b.cableMaterialNumber) || []), b.rawMaterialCode]);
  const best = pickNearest(design, pool.map((c) => toSpec(c, [...new Set(codes.get(c.materialNumber) || [])])));
  if (!best) return { design: { materialNumber, description: own.description }, nearest: null, rows: [] };
  const row = pool.find((c) => c.materialNumber === best.cable.materialNumber)!;
  return {
    design: { materialNumber, description: own.description },
    nearest: { materialNumber: row.materialNumber, description: row.description, approvalStatus: row.approvalStatus, score: best.score },
    rows: compareRows({ ...design, bomCodes: [...new Set(design.bomCodes)] }, best.cable),
  };
}
