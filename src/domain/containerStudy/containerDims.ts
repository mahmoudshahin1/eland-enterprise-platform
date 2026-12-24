import { activeSafetyVersion, CONTAINER_TYPE_CODES, type ContainerSafetyVersionView, type ContainerTypeCode } from '../stackingSafety/safetyTypes';
import type { ContainerDims } from './containerStudyTypes';

/**
 * R13-8A: what the container engine needs from a container type, read from its active VERIFIED specification
 * (the seeded values of the code, or a version someone entered later). A type with no active version, or with a missing
 * length, width, height or payload, cannot be planned: it is listed with the reason, and no other type's values are borrowed
 * (40OT included).
 */

const positive = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function containerDims(typeCode: ContainerTypeCode, versions: readonly ContainerSafetyVersionView[] | undefined, at: Date): ContainerDims {
  const spec = activeSafetyVersion(versions, at);
  if (!spec) {
    return { typeCode, lengthMm: null, widthMm: null, heightMm: null, payloadKg: null, unplannable: [`${typeCode}: no verified specification`] };
  }
  const unplannable: string[] = [];
  if (!positive(spec.internalLengthMm)) unplannable.push(`${typeCode}: internal length is missing in its verified specification`);
  if (!positive(spec.internalWidthMm)) unplannable.push(`${typeCode}: internal width is missing in its verified specification`);
  if (!positive(spec.internalHeightMm)) unplannable.push(`${typeCode}: internal height is missing in its verified specification`);
  if (!positive(spec.payloadKg)) unplannable.push(`${typeCode}: payload is missing in its verified specification`);
  return {
    typeCode,
    lengthMm: positive(spec.internalLengthMm) ? spec.internalLengthMm : null,
    widthMm: positive(spec.internalWidthMm) ? spec.internalWidthMm : null,
    heightMm: positive(spec.internalHeightMm) ? spec.internalHeightMm : null,
    payloadKg: positive(spec.payloadKg) ? spec.payloadKg : null,
    unplannable,
  };
}

export function allContainerDims(versions: Record<ContainerTypeCode, readonly ContainerSafetyVersionView[]>, at: Date): Record<ContainerTypeCode, ContainerDims> {
  const out = {} as Record<ContainerTypeCode, ContainerDims>;
  for (const code of CONTAINER_TYPE_CODES) out[code] = containerDims(code, versions[code], at);
  return out;
}

export const isPlannable = (d: ContainerDims): boolean => d.unplannable.length === 0;
