import type { ContainerSafetyVersionView, ContainerTypeCode } from '../stackingSafety/safetyTypes';
import type { ContainerSpecs, LoadUnit } from './containerStudyTypes';

/**
 * Test fixtures only. The SEEDED values below are the ones the code holds (width 2350, lengths 5900 / 12000, payload 26000,
 * heights 2390 / 2700); the FULL values add a door and floor ratings that are made up to exercise the rules and are not
 * container data: no code or seed uses them.
 */

const base = {
  versionNo: 1,
  status: 'VERIFIED' as const,
  validFrom: null,
  validTo: null,
  payloadKg: 26000,
  internalWidthMm: 2350,
  doorWidthMm: null,
  doorHeightMm: null,
  loadingClearanceMm: null,
  floorUniformLoadRating: null,
  floorUniformLoadUnit: null,
  floorConcentratedLoadRating: null,
  floorConcentratedLoadUnit: null,
  loadTestBasis: null,
  concentratedLoadMethodRef: null,
  sourceRef: 'values in code, approved by the business owner 2026-12-21',
};

const SEEDED: Record<ContainerTypeCode, Pick<ContainerSafetyVersionView, 'internalLengthMm' | 'internalHeightMm'>> = {
  '20STD': { internalLengthMm: 5900, internalHeightMm: 2390 },
  '40STD': { internalLengthMm: 12000, internalHeightMm: 2390 },
  '40HQ': { internalLengthMm: 12000, internalHeightMm: 2700 },
  '40OT': { internalLengthMm: 12000, internalHeightMm: 2390 },
};

export function seededSpecs(over: Partial<Record<ContainerTypeCode, Partial<ContainerSafetyVersionView> | null>> = {}): ContainerSpecs {
  const versions = {} as ContainerSpecs['versions'];
  for (const code of Object.keys(SEEDED) as ContainerTypeCode[]) {
    const o = over[code];
    versions[code] = o === null ? [] : [{ ...base, ...SEEDED[code], ...(o ?? {}) }];
  }
  return { versions };
}

/** Every value present, so a plan can be FINAL (invented numbers: tests only). */
export function fullSpecs(over: Partial<Record<ContainerTypeCode, Partial<ContainerSafetyVersionView> | null>> = {}): ContainerSpecs {
  const full = {
    doorWidthMm: 2340,
    doorHeightMm: 2580,
    loadingClearanceMm: 50,
    floorUniformLoadRating: 5000,
    floorUniformLoadUnit: 'KG_PER_M2',
    floorConcentratedLoadRating: 20000,
    floorConcentratedLoadUnit: 'KG_PER_CONTACT',
    loadTestBasis: 'test basis',
    concentratedLoadMethodRef: 'TEST-METHOD-1',
  };
  const merged: Partial<Record<ContainerTypeCode, Partial<ContainerSafetyVersionView> | null>> = {};
  for (const code of Object.keys(SEEDED) as ContainerTypeCode[]) merged[code] = over[code] === null ? null : { ...full, ...(over[code] ?? {}) };
  return seededSpecs(merged);
}

export function drumUnit(id: string, code: string, flange: number, width: number, gross: number | null, over: Partial<LoadUnit> = {}): LoadUnit {
  return {
    id,
    kind: 'DRUM',
    code,
    label: `Drum ${code}`,
    lineId: 'l1',
    lineNumber: 1,
    lengthMm: flange,
    widthMm: width,
    heightMm: flange,
    grossWeightKg: gross,
    lagged: false,
    missing: [],
    fallback: { lengthMm: flange, widthMm: width, heightMm: flange, grossWeightKg: gross ?? 500 },
    ...over,
  };
}

export function palletUnit(id: string, gross: number | null, over: Partial<LoadUnit> = {}): LoadUnit {
  return {
    id,
    kind: 'PALLET',
    code: 'PWD02',
    label: 'Pallet of PWD02',
    lineId: 'l2',
    lineNumber: 2,
    lengthMm: 1200,
    widthMm: 800,
    heightMm: 444,
    grossWeightKg: gross,
    lagged: false,
    missing: [],
    fallback: { lengthMm: 1200, widthMm: 800, heightMm: 444, grossWeightKg: gross ?? 200 },
    ...over,
  };
}
