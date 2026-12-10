/**
 * rc8: one way to show document numbers. A quotation is always shown with its version, like an inquiry
 * ("QUO26-00001 V1"); a Sales Order shows the offer it was made from ("SO26-00001 · QUO26-00001 V2").
 */
export function quotationRef(q: { quotationNumber?: string | null; versionNo?: number | null } | null | undefined): string {
  if (!q?.quotationNumber) return '';
  const v = Number(q.versionNo);
  return Number.isFinite(v) && v > 0 ? `${q.quotationNumber} V${v}` : q.quotationNumber;
}

export function salesOrderRef(so: { salesOrderNumber?: string | null } | null | undefined, q?: { quotationNumber?: string | null; versionNo?: number | null } | null): string {
  if (!so?.salesOrderNumber) return '';
  const offer = quotationRef(q);
  return offer ? `${so.salesOrderNumber} · ${offer}` : so.salesOrderNumber;
}
