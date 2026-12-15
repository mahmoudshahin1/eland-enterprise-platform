import { inquiryStage, type InquiryStage } from '../../domain/inquiryStage';
import {
  resolveInquiryLineDrumsQuantity,
  resolveInquiryLineTotalLengthMeters,
  type CommercialInquiryDto,
} from '../../services/commercialInquiryApiService';
import { inquiryVersionValue } from './inquiryVersionValue';

/** The placeholder project name the portal gives a new inquiry; it is never a card's lead line. */
export const DEFAULT_INQUIRY_PROJECT_NAME = 'Customer Cable Inquiry';

export interface InquiryCardLead {
  /** The offer value with its currency, or null when the inquiry has no offer value yet. */
  valueLabel: string | null;
  drumsLabel: string;
  lengthLabel: string;
  /** The dominant first line: value · drums · total length (value left out when there is none). */
  leadLine: string;
  /** Under the lead: the first line's material number (and how many more lines there are). */
  materialLine: string;
  /** Under the lead: a short cable description, never the default project name. */
  descriptionLine: string;
  stage: InquiryStage | null;
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString('en-GB')} ${count === 1 ? one : many}`;
}

/**
 * Item 9.1: an inquiry card leads with the commercial number (value, drum count, total length).
 * The material number and a short description sit under it. The value is the offer (selling) total,
 * the same figure the Versions tab shows, so the customer and staff read the same number.
 */
export function inquiryCardLead(inquiry: CommercialInquiryDto): InquiryCardLead {
  const lines = inquiry.lines || [];
  const drums = lines.reduce((sum, line) => sum + resolveInquiryLineDrumsQuantity(line), 0);
  const meters = lines.reduce((sum, line) => sum + resolveInquiryLineTotalLengthMeters(line), 0);
  const value = inquiryVersionValue(inquiry);
  const valueLabel =
    value == null
      ? null
      : `${value.toLocaleString('en-GB', { maximumFractionDigits: 0 })} ${inquiry.currency || ''}`.trim();
  const drumsLabel = lines.length ? plural(drums, 'drum', 'drums') : 'No cables yet';
  const lengthLabel = meters > 0 ? `${Math.round(meters).toLocaleString('en-GB')} m` : '— m';
  const leadLine = [valueLabel, drumsLabel, lines.length ? lengthLabel : null].filter(Boolean).join(' · ');

  const first = lines[0];
  const materialLine = first
    ? `${first.materialNumber || 'No material number'}${lines.length > 1 ? ` +${lines.length - 1} more` : ''}`
    : '';
  const description = (first?.cableDescription || '').trim();
  const project = (inquiry.projectName || '').trim();
  const descriptionLine = description
    ? description.length > 60
      ? `${description.slice(0, 57)}…`
      : description
    : project && project !== DEFAULT_INQUIRY_PROJECT_NAME
      ? project
      : '';

  return {
    valueLabel,
    drumsLabel,
    lengthLabel,
    leadLine,
    materialLine,
    descriptionLine,
    stage: inquiryRowStage(inquiry),
  };
}

/** The stage for a list row: the server's (decided before projection), else the same rule here. */
export function inquiryRowStage(inquiry: CommercialInquiryDto): InquiryStage | null {
  return inquiry.stage !== undefined ? inquiry.stage : inquiryStage(inquiry);
}
