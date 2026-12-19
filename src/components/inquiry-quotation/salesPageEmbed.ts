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
  /**
   * Another version was asked for (Versions, the older-version banner) or made (Copy to new version): the page
   * opens it in its address, with the notice to show on it (the copy's confirmation).
   */
  onOpenVersion: (inquiryId: string, notice?: string) => void;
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

/**
 * The detail's own tabs each section shows ([] for the sections the page draws itself, besides Details' form).
 * Only the tabs this user's tab list allows are shown (resolveInquiryWorkspaceTabs): the Costing workbench under
 * Technical Office & Costing is for a Sales manager, never for a Sales representative. The quotation's
 * attachments sit with its lines (the plan's order: header, lines, attachments, send).
 */
export const SALES_SECTION_TABS: Record<SalesSection, InquiryWorkspaceTab[]> = {
  details: [],
  lines: ['lines', 'documents', 'technical_offer'],
  technical: ['costing'],
  offer: ['quotation'],
  drums: ['drum_plan', 'container_study'],
  versions: ['history'],
  workflow: ['workflow_status', 'activity'],
};

/** The detail's tabs a section shows for this user: the section's tabs that the user's tab list allows. */
export function salesSectionShownTabs(section: SalesSection, allowed: readonly InquiryWorkspaceTab[]): InquiryWorkspaceTab[] {
  return SALES_SECTION_TABS[section].filter((id) => allowed.includes(id));
}

/**
 * The detail's tab state for a section (drives the drums workbench and the Costing workbench, which read the tab):
 * the section's first tab this user's tab list allows, never a tab the user may not open (a Sales representative
 * on Technical Office & Costing gets no Costing tab, so nothing loads the line costing).
 */
export function salesSectionTab(section: SalesSection, allowed: readonly InquiryWorkspaceTab[]): InquiryWorkspaceTab {
  return salesSectionShownTabs(section, allowed)[0] ?? 'overview';
}
