/** Read-only: the released cable closest to a custom cable request's new design (Technical Office approval). */
import type { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { getCustomCableDetail } from './customCableDetailRepository';
import { bomLinesCostingReads } from './bomVersionRepository';
import { cableSpecOf, closestCable, compareRows, type CableSpec, type CompareRow } from '../domain/nearestCable';
import { compareCableParams } from '../domain/cableLibrary/cableRematch';
import { cableMasterParams, CABLE_MASTER_SELECT, loadCableLibrary } from './cableLibrary/cableLibraryRepository';

export interface NearestCableView {
  design: { materialNumber: string; description: string } | null;
  /** `score` is the library's parameter score / 100 (the number Rematch gives for the same pair); the BOM overlap is a separate figure. */
  nearest: { materialNumber: string; description: string; approvalStatus: string; score: number; bomOverlapPercent: number | null } | null;
  rows: CompareRow[];
}

type CableRow = Prisma.CableMasterGetPayload<{ select: typeof CABLE_MASTER_SELECT }>;

const numOrNull = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

function toSpec(c: CableRow, bomCodes: string[]): CableSpec {
  return cableSpecOf({
    materialNumber: c.materialNumber,
    description: c.description,
    params: cableMasterParams(c),
    diameterMm: numOrNull(c.diameter),
    weightKgKm: numOrNull(c.weight),
    bomCodes,
  });
}

export async function getNearestCable(requestId: string, actor: RequestActor): Promise<NearestCableView> {
  // Scope and visibility checks live in the detail repository (404 outside the actor's scope).
  const detail = await getCustomCableDetail(requestId, actor);
  const materialNumber = detail.request.createdMaterialNumber || detail.cable?.materialNumber;
  if (!materialNumber) return { design: null, nearest: null, rows: [] };
  const db = getPrisma();
  const own = (await db.cableMaster.findUnique({ where: { materialNumber }, select: CABLE_MASTER_SELECT })) as CableRow | null;
  if (!own) return { design: null, nearest: null, rows: [] };

  // The released cables come from the cable library (one matcher, one source); the closest by the library's parameter score are then looked at
  // for their BOM, which only decides between equal scores.
  const library = (await loadCableLibrary({ approvedCableMasterOnly: true }, ['CABLE_MASTER'])).filter((c) => c.materialNumber !== materialNumber);
  if (!library.length) return { design: { materialNumber, description: own.description }, nearest: null, rows: [] };
  const ownParams = cableMasterParams(own);
  const ranked = library
    .map((c) => ({ c, cmp: compareCableParams(ownParams, c.params) }))
    .sort((x, y) => Number(y.cmp.coreMatch) - Number(x.cmp.coreMatch) || y.cmp.matchPercent - x.cmp.matchPercent || String(x.c.materialNumber).localeCompare(String(y.c.materialNumber)));
  // Every cable tied with the best score keeps its place for the BOM tie-break (a cut at five could drop the better BOM match); at least five are looked at.
  const topOne = ranked[0];
  const tied = ranked.filter((x) => x.cmp.coreMatch === topOne.cmp.coreMatch && x.cmp.matchPercent === topOne.cmp.matchPercent);
  const shortlist = (tied.length >= 5 ? tied : ranked.slice(0, 5)).slice(0, 200);
  // The design and every candidate are compared on the BOM lines Costing reads for each.
  const compared = [materialNumber, ...shortlist.map((x) => String(x.c.materialNumber))];
  const bom = await bomLinesCostingReads(
    await db.cableBomLine.findMany({ where: { cableMaterialNumber: { in: compared }, status: 'ACTIVE' }, select: { cableMaterialNumber: true, bomVersion: true, rawMaterialCode: true } }),
    compared
  );
  const codes = new Map<string, string[]>();
  for (const b of bom) codes.set(b.cableMaterialNumber, [...(codes.get(b.cableMaterialNumber) || []), b.rawMaterialCode]);
  const design = toSpec(own, codes.get(materialNumber) || []);
  const specs = shortlist.map(({ c }) => cableSpecOf({ materialNumber: String(c.materialNumber), description: c.description, params: c.params, bomCodes: [...new Set(codes.get(String(c.materialNumber)) || [])] }));
  const best = closestCable(design, specs);
  if (!best) return { design: { materialNumber, description: own.description }, nearest: null, rows: [] };
  const status = shortlist.find((x) => x.c.materialNumber === best.cable.materialNumber)?.c.status ?? '';
  return {
    design: { materialNumber, description: own.description },
    nearest: { materialNumber: best.cable.materialNumber, description: best.cable.description, approvalStatus: status, score: best.score, bomOverlapPercent: best.bomOverlapPercent },
    rows: compareRows({ ...design, bomCodes: [...new Set(design.bomCodes)] }, best.cable),
  };
}
