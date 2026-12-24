/**
 * Item 12 / 16: the few inquiry fields the shared VersionLabel needs ("V3 · Current"), without the rest of
 * the inquiry's commercial metadata, so Technical Office rows and pages can show which version a request
 * belongs to.
 */
export interface InquiryVersionRef {
  versionNo: number;
  isCurrent: boolean;
  status: string | null;
  commercialMetadata: { portalLifecycle?: string };
}

export const INQUIRY_VERSION_REF_SELECT = {
  versionNo: true,
  isCurrent: true,
  status: true,
  commercialMetadata: true,
} as const;

export function inquiryVersionRef(
  inquiry: { versionNo?: number | null; isCurrent?: boolean | null; status?: string | null; commercialMetadata?: unknown } | null | undefined
): InquiryVersionRef | null {
  if (!inquiry) return null;
  const meta = inquiry.commercialMetadata && typeof inquiry.commercialMetadata === 'object' ? (inquiry.commercialMetadata as Record<string, unknown>) : {};
  const lifecycle = typeof meta.portalLifecycle === 'string' ? meta.portalLifecycle : undefined;
  return {
    versionNo: Number(inquiry.versionNo) || 1,
    isCurrent: inquiry.isCurrent !== false,
    status: inquiry.status ?? null,
    commercialMetadata: lifecycle ? { portalLifecycle: lifecycle } : {},
  };
}
