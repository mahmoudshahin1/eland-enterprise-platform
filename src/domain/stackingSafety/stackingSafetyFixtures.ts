import type { ContainerStackingInput, DrumStackingDrum } from './drumStacking';
import type { ContainerSafetyVersionView, DrumSafetyVersionView } from './safetyTypes';

/**
 * Test fixtures only. The figures below are made up to exercise the rules; they are NOT drum or container data and
 * no code or seed uses them. Real values arrive only through the verified-data screens.
 */

export function drumVersion(over: Partial<DrumSafetyVersionView> = {}): DrumSafetyVersionView {
  return {
    versionNo: 1,
    status: 'VERIFIED',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: null,
    manufacturer: 'Test Maker',
    manufacturerModel: 'T-1',
    stackingInstructionRef: 'TEST-DOC-1 rev A',
    stackingPermitted: true,
    maxVerticalLoadKg: 1000,
    supportArrangement: 'flange on flange',
    permittedOrientations: ['ON_SIDE', 'UPRIGHT'],
    maxTiers: 3,
    canBeStackedOn: ['*'],
    approvedSecuringMethod: 'strapping',
    ...over,
  };
}

export function drum(code: string, over: Partial<DrumStackingDrum> = {}, version: Partial<DrumSafetyVersionView> | null = {}): DrumStackingDrum {
  return {
    drumCode: code,
    flangeMm: 800,
    outerWidthMm: 500,
    loadedWeightKg: 300,
    versions: version === null ? [] : [drumVersion(version)],
    ...over,
  };
}

export function containerVersion(over: Partial<ContainerSafetyVersionView> = {}): ContainerSafetyVersionView {
  return {
    versionNo: 1,
    status: 'VERIFIED',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: null,
    payloadKg: 20000,
    internalLengthMm: 6000,
    internalWidthMm: 2300,
    internalHeightMm: 2200,
    doorWidthMm: 2300,
    doorHeightMm: 2200,
    loadingClearanceMm: 50,
    floorUniformLoadRating: 2000,
    floorUniformLoadUnit: 'KG_PER_M2',
    floorConcentratedLoadRating: 1500,
    floorConcentratedLoadUnit: 'KG_PER_CONTACT',
    loadTestBasis: 'test basis',
    concentratedLoadMethodRef: 'TEST-METHOD-1',
    sourceRef: 'TEST-SPEC-1',
    ...over,
  };
}

export function container(code: string, over: Partial<ContainerSafetyVersionView> | null = {}): ContainerStackingInput {
  return { typeCode: code, versions: over === null ? [] : [containerVersion(over)] };
}
