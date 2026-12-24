import {
  InquiryStatus,
  InquiryLineStatus,
  QuotationStatus,
} from '@prisma/client';
import { CableDecision, CableConfigInput } from './cableAuthority';
import { InquiryDrumSchedule } from './inquiryDrumSchedule';

export interface CreateInquiryInput {
  customerId?: string;
  /**
   * Sales-led RFQ (Workflow B): an internal user creates the inquiry for this Customer Master id.
   * Must resolve to an existing customer; ignored for customer users (they are bound to their own master).
   */
  customerMasterId?: string;
  customerName?: string;
  contactPerson?: string;
  customerReference?: string;
  inquiryDate?: string | Date;
  requestedDeliveryDate?: string | Date;
  currency?: string;
  incoterms?: string;
  paymentTerms?: string;
  deliveryTerms?: string;
  projectName?: string;
  notes?: string;
  salesAgent?: string;
  quotationOwner?: string;
  commercialMetadata?: Record<string, unknown>;
}

export interface UpdateInquiryInput {
  customerName?: string;
  contactPerson?: string;
  customerReference?: string;
  inquiryDate?: string | Date;
  requestedDeliveryDate?: string | Date;
  currency?: string;
  incoterms?: string;
  paymentTerms?: string;
  deliveryTerms?: string;
  projectName?: string;
  notes?: string;
  salesAgent?: string;
  quotationOwner?: string;
  commercialMetadata?: Record<string, unknown>;
}

export interface UpdateInquiryLineInput {
  materialNumber?: string | null;
  customerCode?: string;
  itemCode?: string;
  cableDescription?: string;
  requestedQuantity?: number;
  quantityUom?: string;
  requestedLengthMeters?: number;
  cuttingLengthMeters?: number;
  drumType?: string;
  /** null clears the line tolerance (Phase 6: then the drum lines' tolerances are free again). */
  cableTolerancePercent?: number | null;
  drumSchedule?: InquiryDrumSchedule | null;
  configurationPayload?: CableConfigInput | null;
  notes?: string;
  lineNumber?: number;
}

export interface AddInquiryLineInput {
  /**
   * Request a custom cable from the Technical Office even when the configuration already matches an
   * approved catalog cable ("Request custom cable anyway").
   */
  forceCustomCable?: boolean;
  materialNumber?: string;
  customerCode?: string;
  itemCode?: string;
  cableDescription?: string;
  requestedQuantity?: number;
  quantityUom?: string;
  requestedLengthMeters?: number;
  cuttingLengthMeters?: number;
  drumType?: string;
  cableTolerancePercent?: number;
  drumSchedule?: InquiryDrumSchedule | null;
  configurationPayload?: CableConfigInput | null;
  notes?: string;
}

export interface CreateQuotationInput {
  inquiryId: string;
  // No quotationNumber: the server numbers every offer (one rule; a client cannot name its own number).
  currency?: string;
  incoterms?: string;
  paymentTerms?: string;
  deliveryTerms?: string;
  validUntil?: string | Date;
  remarks?: string;
}

export interface LineCableValidationSummary {
  cableAuthorityStatus: string;
  materialNumber?: string;
  isExistingCable: boolean;
  technicalOfficeRequired: boolean;
  technicalOfficeRequestId?: string;
  costingReadinessStatus: string;
  materialCost?: number | null;
  materialCostCurrency?: string;
  blockingReasons: string[];
}
