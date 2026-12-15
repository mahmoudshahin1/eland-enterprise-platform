import { inquiryCommercialFiguresPending } from '../../domain/inquiryGrandTotal';
import { inquiryEstimatedValue, type CommercialInquiryDto } from '../../services/commercialInquiryApiService';

/**
 * Item 5 / item 7: the value shown for one version, in the register's nested rows and on the
 * Versions tab. It is the version's own commercial total (offer or quotation, safe for the
 * customer); staff fall back to the line estimate. While the figures wait for a recalculation the
 * value is withheld, by the same rule the detail footer uses.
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
  const raw = version.commercialProductsTotal ?? inquiryEstimatedValue(version);
  if (raw == null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function inquiryVersionValueLabel(version: CommercialInquiryDto): string {
  const value = inquiryVersionValue(version);
  if (value == null) return '—';
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${version.currency || ''}`.trim();
}
