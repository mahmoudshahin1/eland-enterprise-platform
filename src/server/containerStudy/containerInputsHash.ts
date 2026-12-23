import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { drumDataSignature } from '../../domain/containerStudy/drumDataSignature';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { resolveLineLagging } from '../../domain/lagging/laggingChoice';
import { readLineLaggingState, readQuotationLaggingMode } from '../../domain/lagging/laggingStorage';
import { activeSafetyVersion, CONTAINER_TYPE_CODES } from '../../domain/stackingSafety/safetyTypes';
import { containerVersionView } from '../packing/containerSafetyService';
import { readStoredPacking } from '../packing/linePackingResolve';

type Db = PrismaClient | Prisma.TransactionClient;

const figure = (v: unknown): string => {
  if (v === null || v === undefined) return '-';
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : String(v);
};

/**
 * R13-8A: the hash of everything outside the cable lines themselves that a saved container plan was worked out from, for one
 * quotation. It is saved with the plan and worked out again on every read: when it differs the plan reads as out of date. One
 * function builds it for the save and for every read, so they always agree. It covers:
 *   - the Drum Master values of the drums used (empty weight, flange, width; the lagged values while a row is lagged);
 *   - each cable's Packing: on or off, and the rows of its stored packing plan (kind, code, pieces, piece length), with the packing
 *     rules in force and the spool and coil weights (an automatic plan follows them);
 *   - the pallet setting in force (footprint and its approval, weights, heights);
 *   - for each container type, the active verified specification and the draft whose door is used as a limit;
 *   - the verified manufacturer data of the drums used.
 * Values count, not version numbers: putting a value back puts the hash back.
 */
export async function currentContainerInputsHash(db: Db, inquiryId: string): Promise<string> {
  const now = new Date();
  const validNow = { validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] };
  const [inquiry, lines, pallet, rules, items, specs] = await Promise.all([
    db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { commercialMetadata: true } }),
    db.commercialInquiryLine.findMany({ where: { inquiryId }, select: { id: true, drumSchedule: true, packingPlan: true, packingEnabled: true, configurationPayload: true } }),
    db.packingPalletSetting.findFirst({ where: { validTo: null }, orderBy: { versionNo: 'desc' } }),
    db.packingOption.findMany({ where: validNow, select: { id: true } }),
    db.packingItem.findMany({ where: validNow, select: { code: true, emptyWeightKg: true, heightMm: true } }),
    db.containerSafetySpec.findMany({ include: { versions: true } }),
  ]);
  const quotation = readQuotationLaggingMode(inquiry?.commercialMetadata);
  const codes = new Set<string>();
  const laggedCodes = new Set<string>();
  const packing: string[] = [];
  for (const l of [...lines].sort((a, b) => a.id.localeCompare(b.id))) {
    const schedule = (parseInquiryDrumSchedule(l.drumSchedule)?.rows ?? []).filter((r) => r.drumCode);
    for (const r of schedule) codes.add(r.drumCode);
    // The lagged values of a drum matter only where a row of it is lagged now (the quotation, the cable or the drum row says so).
    const state = readLineLaggingState(l.configurationPayload);
    const resolved = resolveLineLagging({ quotation, lineChoice: state.choice, drumChoices: state.drumChoices, rows: schedule.map((r) => ({ drumCode: r.drumCode, cuttingLengthM: Number(r.cuttingLengthM) })) });
    resolved.rows.forEach((r) => {
      if (r.lagged) laggedCodes.add(r.drumCode);
    });
    const stored = readStoredPacking(l.packingPlan);
    for (const r of stored.rows) if (r.packingKind === 'DRUM' && r.code) codes.add(r.code);
    packing.push(`${l.id}:${l.packingEnabled ? 'on' : 'off'}:${stored.source}:${stored.rows.map((r) => [r.packingKind, r.code, figure(r.pieces), figure(r.pieceLengthM)].join('/')).join(',')}`);
  }
  const [drumRows, profiles] = codes.size
    ? await Promise.all([
        db.drumMaster.findMany({
          where: { drumCode: { in: [...codes] } },
          select: { drumCode: true, flange: true, outerWidth: true, emptyDrumNetWeightKg: true, laggedEmptyDrumNetWeightKg: true, laggedOuterDiameterMm: true, laggedOuterWidthMm: true },
        }),
        db.drumSafetyProfile.findMany({ where: { drumCode: { in: [...codes] } }, include: { versions: true } }),
      ])
    : [[], []];

  const palletPart = pallet
    ? [pallet.maxStackHeightMm, pallet.footprintLengthMm, pallet.footprintWidthMm, pallet.footprintStatus, pallet.emptyWeightKg, pallet.ownHeightMm, pallet.maxPayloadKg].map(figure).join('/')
    : 'none';
  // Each container type: the specification that counts now, and the newest draft that carries a door (used as a limit, not verified).
  const specByType = new Map(specs.map((s) => [s.typeCode, s.versions.map((v) => containerVersionView(v))]));
  const containerPart = CONTAINER_TYPE_CODES.map((type) => {
    const versions = specByType.get(type) ?? [];
    const active = activeSafetyVersion(versions, now);
    const draft = [...versions].filter((v) => v.status === 'DRAFT' && v.doorWidthMm !== null && v.doorHeightMm !== null).sort((a, b) => b.versionNo - a.versionNo)[0];
    const sig = (v: (typeof versions)[number] | null | undefined) =>
      v ? [v.versionNo, v.payloadKg, v.internalLengthMm, v.internalWidthMm, v.internalHeightMm, v.doorWidthMm, v.doorHeightMm, v.loadingClearanceMm, v.floorUniformLoadRating, v.floorUniformLoadUnit, v.floorConcentratedLoadRating, v.floorConcentratedLoadUnit, v.concentratedLoadMethodRef].map(figure).join('/') : '-';
    return `${type}:${sig(active)}:${sig(draft)}`;
  }).join(';');
  // Only verified versions count (a draft changes nothing), so a drum with none is not in it at all.
  const safetyPart = [...profiles]
    .sort((a, b) => a.drumCode.localeCompare(b.drumCode))
    .map((p) => ({ drumCode: p.drumCode, ids: p.versions.filter((v) => v.status === 'VERIFIED').map((v) => v.id).sort() }))
    .filter((p) => p.ids.length > 0)
    .map((p) => `${p.drumCode}:${p.ids.join(',')}`)
    .join(';');

  const text = [
    drumDataSignature([...codes], drumRows, laggedCodes),
    packing.join(';'),
    `rules:${rules.map((r) => r.id).sort().join(',')}`,
    `items:${[...items].sort((a, b) => a.code.localeCompare(b.code)).map((i) => `${i.code}/${figure(i.emptyWeightKg)}/${figure(i.heightMm)}`).join(',')}`,
    `pallet:${palletPart}`,
    `containers:${containerPart}`,
    `drumSafety:${safetyPart}`,
  ].join('\n');
  return createHash('sha1').update(text).digest('hex');
}
