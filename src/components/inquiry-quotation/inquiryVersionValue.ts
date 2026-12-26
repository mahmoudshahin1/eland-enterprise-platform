import { quotationFreightTotal } from '../../domain/costing/quotationFreight';
import { inquiryCommercialFiguresPending } from '../../domain/inquiryGrandTotal';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

/**
 * Item 5 / item 7: the value shown for one version, in the register's nested rows and on the
 * Versions tab. It is the version's own commercial (selling) total from its offer or quotation, the
 * same figure for the customer and for staff, so two versions always compare like with like. A
 * version with no offer yet has no value (no fallback to material cost). While the figures wait for a
 * recalculation the value is withheld, by the same rule the detail footer uses.
 */
export function inquiryVersionValue(version: CommercialInquiryDto): number | null {
  if (
    inquiryCommercialFiguresPending({
      commercialValueState: version.commercialValueState,
      commercialProductsTotal: version.commercialProductsTotal,
      lines: version.lines,
    })
  ) {
    return null;
  }
  const raw = version.commercialProductsTotal;
  if (raw == null) return null;
  const value = Number(raw);
  // With the freight Costing entered: what the offer charges.
  return Number.isFinite(value) ? value + (quotationFreightTotal(version.commercialMetadata, version.currency) ?? 0) : null;
}

export function inquiryVersionValueLabel(version: CommercialInquiryDto): string {
  const value = inquiryVersionValue(version);
  if (value == null) return '—';
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${version.currency || ''}`.trim();
}
