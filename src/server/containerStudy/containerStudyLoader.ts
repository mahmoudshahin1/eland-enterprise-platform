import { currentContainerInputsHash } from './containerInputsHash';
import { cableAsOfVersion, lineCableVersionInfo } from '../cableVersions/cableVersionService';
import type { PrismaClient } from '@prisma/client';
import { drumFactsFromMasterRows, laggingForQuotation } from '../../domain/lagging/quotationLagging';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { technicalLineEngineering } from '../../domain/technicalOfficeLine';
import { buildLoadUnits, type BuiltLoadUnits, type DrumMasterFacts, type LineFacts, type LineLaggingRowFacts } from '../../domain/containerStudy/loadUnitBuilder';
import type { ContainerSpecs } from '../../domain/containerStudy/containerStudyTypes';
import { CONTAINER_TYPE_CODES, type DrumSafetyVersionView } from '../../domain/stackingSafety/safetyTypes';
import { QuotationFlowError } from '../quotationFlowService';
import { containerVersionView } from '../packing/containerSafetyService';
import { drumVersionView } from '../packing/drumSafetyService';
import { loadPackingCatalog } from '../packing/packingCatalogRepository';
import { packingCableForLine, resolveLinePackings } from '../packing/linePackingResolve';
import { loadFingerprintLines, technicalDrumFingerprint } from '../technicalContainerStamp';

/**
 * R13-8A: the facts of a quotation the container study needs, read from the database: its drums (with the lagged size and weight
 * where lagged), the packing plan of each cable whose Packing is on (its pallets), the pallet setting, the container
 * specifications and the drums' verified manufacturer data. The browser sends none of it; the server decides the units.
 */

export interface ContainerStudyInputs {
  inquiry: { id: string; inquiryNumber: string; isCurrent: boolean; status: string; commercialMetadata: unknown };
  built: BuiltLoadUnits;
  specs: ContainerSpecs;
  fingerprint: string;
  /** The hash of the Drum Master values read for this quotation's drums (saved with the plan; see inputsHash.ts). */
  inputsHash: string;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function loadContainerStudyInputs(prisma: PrismaClient, inquiryId: string, now: Date = new Date()): Promise<ContainerStudyInputs> {
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      inquiryNumber: true,
      isCurrent: true,
      status: true,
      commercialMetadata: true,
      lines: {
        orderBy: { lineNumber: 'asc' },
        select: {
          id: true,
          lineNumber: true,
          materialNumber: true,
          cableVersionId: true,
          itemCode: true,
          cableDescription: true,
          drumSchedule: true,
          configurationPayload: true,
          requestedLengthMeters: true,
          cuttingLengthMeters: true,
          packingEnabled: true,
          packingPlan: true,
        },
      },
    },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');

  const materials = [...new Set(inquiry.lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const cables = materials.length
    ? await prisma.cableMaster.findMany({
        where: { materialNumber: { in: materials } },
        select: { materialNumber: true, description: true, diameter: true, weight: true, family: true, conductor: true, conductorSize: true, cores: true, insulation: true, sheath: true, screen: true, armour: true },
      })
    : [];
  const byMaterial = new Map(cables.map((c) => [c.materialNumber, c]));
  // R13-10A: each line is planned with the cable version it was made with.
  const cableVersions = await lineCableVersionInfo(inquiry.lines, prisma);
  const cableOf = (l: { id: string; materialNumber: string | null }) => (l.materialNumber ? cableAsOfVersion(byMaterial.get(l.materialNumber), cableVersions.get(l.id)) : undefined);
  const kgPerKm = new Map(
    inquiry.lines.map((l) => {
      const master = cableOf(l);
      const eng = technicalLineEngineering({ masterDiameterMm: master?.diameter, masterWeightKgPerKm: master?.weight, configurationPayload: l.configurationPayload, description: l.cableDescription });
      return [l.id, eng.weightKgPerKm ?? null] as const;
    })
  );

  // The packing of every cable whose Packing button is on.
  const packings = await resolveLinePackings(
    prisma,
    inquiry.lines.map((l) => ({
      id: l.id,
      packingEnabled: l.packingEnabled,
      packingPlan: l.packingPlan,
      requestedLengthMeters: l.requestedLengthMeters,
      cuttingLengthMeters: l.cuttingLengthMeters,
      cable: packingCableForLine(l, cableOf(l) ?? null),
    })),
    now
  );
  const catalog = await loadPackingCatalog(prisma, { now });

  const scheduleDrumCodes = inquiry.lines.flatMap((l) => (parseInquiryDrumSchedule(l.drumSchedule)?.rows ?? []).map((r) => r.drumCode));
  const planDrumCodes = [...packings.values()].flatMap((p) => (p.plan?.rows ?? []).filter((r) => r.packingKind === 'DRUM').map((r) => r.code));
  const drumCodes = [...new Set([...scheduleDrumCodes, ...planDrumCodes].filter(Boolean))];
  const drumRows = drumCodes.length
    ? await prisma.drumMaster.findMany({
        where: { drumCode: { in: drumCodes } },
        select: { drumCode: true, flange: true, outerWidth: true, emptyDrumNetWeightKg: true, laggedEmptyDrumNetWeightKg: true, laggedOuterDiameterMm: true, laggedOuterWidthMm: true },
      })
    : [];
  const drums = new Map<string, DrumMasterFacts>(drumRows.map((d) => [d.drumCode, { code: d.drumCode, flangeMm: num(d.flange), outerWidthMm: num(d.outerWidth), emptyWeightKg: num(d.emptyDrumNetWeightKg) }]));

  // R13-7B: which rows are lagged and with what size and weight (the one function every screen and the PDF use).
  const lagging = laggingForQuotation({
    commercialMetadata: inquiry.commercialMetadata,
    canChange: false,
    drums: drumFactsFromMasterRows(drumRows),
    lines: inquiry.lines.map((l) => ({ id: l.id, configurationPayload: l.configurationPayload, drumSchedule: l.drumSchedule, cableWeightKgPerKm: kgPerKm.get(l.id) ?? null })),
  });

  const lineFacts: LineFacts[] = inquiry.lines.map((l) => {
    const view = lagging.byLine.get(l.id);
    const lag = new Map<string, LineLaggingRowFacts>(
      (view?.rows ?? []).map((r) => [r.key, { lagged: r.lagged, emptyWeightKg: r.emptyWeightKg, outerDiameterMm: r.outerDiameterMm, outerWidthMm: r.outerWidthMm, issueMessages: r.issues.map((i) => i.message) }])
    );
    const plan = packings.get(l.id)?.plan ?? null;
    return {
      id: l.id,
      lineNumber: l.lineNumber,
      cableDescription: l.cableDescription,
      cableCode: l.materialNumber ?? l.itemCode ?? null,
      kgPerKm: kgPerKm.get(l.id) ?? null,
      scheduleRows: (parseInquiryDrumSchedule(l.drumSchedule)?.rows ?? []).map((r) => ({ drumCode: r.drumCode, noOfDrums: Number(r.noOfDrums), cuttingLengthM: Number(r.cuttingLengthM) })),
      lagging: lag,
      packing: plan ? { rows: plan.rows } : null,
    };
  });

  // The manufacturer's verified drum data (empty today): it can only make a stacking answer stricter.
  const profiles = drumCodes.length ? await prisma.drumSafetyProfile.findMany({ where: { drumCode: { in: drumCodes } }, include: { versions: true } }) : [];
  const safety = new Map<string, readonly DrumSafetyVersionView[]>(profiles.map((p) => [p.drumCode, p.versions.map((v) => drumVersionView(v))]));

  const built = buildLoadUnits(
    lineFacts,
    drums,
    {
      footprintLengthMm: catalog.pallet.footprintLengthMm,
      footprintWidthMm: catalog.pallet.footprintWidthMm,
      footprintApproved: catalog.pallet.footprintStatus === 'APPROVED',
      emptyWeightKg: catalog.pallet.emptyWeightKg,
      ownHeightMm: catalog.pallet.ownHeightMm,
    },
    safety
  );

  const specRows = await prisma.containerSafetySpec.findMany({ include: { versions: true } });
  const specByCode = new Map(specRows.map((s) => [s.typeCode, s]));
  const versions = {} as ContainerSpecs['versions'];
  for (const code of CONTAINER_TYPE_CODES) versions[code] = (specByCode.get(code)?.versions ?? []).map((v) => containerVersionView(v));

  const fingerprint = technicalDrumFingerprint(await loadFingerprintLines(prisma, inquiry.id));
  return { inquiry, built, specs: { versions }, fingerprint, inputsHash: await currentContainerInputsHash(prisma, inquiry.id) };
}
