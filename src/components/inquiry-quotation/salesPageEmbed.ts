import type { SalesSection } from '../../domain/salesQuotationPage';
import type { V2QuotationOffer } from '../cable-configurator/v2/components/useV2QuotationOffer';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import type { InquiryWorkspaceTab } from './inquiryWorkspaceTabs';

/**
 * What the one Sales quotation page tells the quotation detail it embeds: the section to show (the page draws the
 * header, the section tabs and the next-step button, the detail only its part), and how the page hears back.
 */
export interface SalesPageEmbed {
  section: SalesSection;
  /** Bumped by the page header's Copy to new version: the detail opens its copy dialog (today's rules and dialog). */
  copyRequest: number;
  /** The offer the page holds; the Offer section's panel shows it without its own next-step button. */
  offer?: V2QuotationOffer;
  /** Another version was asked for (Versions, the older-version banner): the page opens it in its address. */
  onOpenVersion: (inquiryId: string) => void;
  /** Told the loaded version and its copy rules whenever they change. */
  onRecord: (record: SalesPageRecord) => void;
}

export interface SalesPageRecord {
  inquiry: CommercialInquiryDto;
  /** The register's Copy to new version rule for this version, and why it would be refused now. */
  copyOffered: boolean;
  copyBlockedReason: string | null;
  /** A V2 quotation whose offer this user manages (the Offer panel is shown). */
  offerManaged: boolean;
}

/** The detail's own tabs each section shows ([] for the sections the page draws itself, besides Details' form). */
export const SALES_SECTION_TABS: Record<SalesSection, InquiryWorkspaceTab[]> = {
  details: [],
  lines: ['lines', 'technical_offer'],
  technical: [],
  offer: ['quotation', 'documents'],
  drums: ['drum_plan', 'container_study'],
  versions: ['history'],
  workflow: ['workflow_status', 'activity'],
};

/** The detail's tab state for a section (drives the drums workbench, which reads the tab). */
export function salesSectionTab(section: SalesSection): InquiryWorkspaceTab {
  return SALES_SECTION_TABS[section][0] ?? 'overview';
}
