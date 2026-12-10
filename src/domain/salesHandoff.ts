/**
 * "Customer accepted, ready for Sales" is announced to Sales once per inquiry version, whichever call records it
 * first. The version that was announced is kept on commercialMetadata.
 */
export const SALES_HANDOFF_MARKER = 'salesHandoffNotifiedVersion';

export function shouldEmitSalesHandoff(metadata: unknown, versionNo: number): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return true;
  return (metadata as Record<string, unknown>)[SALES_HANDOFF_MARKER] !== versionNo;
}

export function withSalesHandoffMarker(metadata: unknown, versionNo: number): Record<string, unknown> {
  const base = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  return { ...base, [SALES_HANDOFF_MARKER]: versionNo };
}
