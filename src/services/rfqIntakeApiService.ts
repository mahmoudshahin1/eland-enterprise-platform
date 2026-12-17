import { httpClient } from '../api/httpClient';
import type { IntakeOutcome, ParsedCableRequest } from '../domain/rfqIntakeAgent';

export interface IntakeCustomerOption {
  id: string;
  code: string;
  name: string;
  defaultInquiryProcessCode: 'STANDARD_WORKFLOW' | 'VIP_FAST_TRACK' | string;
  defaultCurrency: string | null;
  /** The customer's default market region; New Quotation proposes it for the quotation. */
  defaultMarketRegion?: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' | null;
  countryCode?: string | null;
  paymentTerms: string | null;
  contacts: Array<{ id: string; name: string; isPrimary: boolean }>;
}

export interface IntakeCandidateDto {
  materialNumber: string;
  description: string;
  coreMatch: boolean;
  matched: string[];
  differs: Array<{ param: string; requested: string; offered: string }>;
  score: number;
}

export interface IntakeProposalDto {
  lineNo: number;
  text: string;
  source?: string;
  parsed: ParsedCableRequest;
  quantity: number | null;
  uom: string | null;
  outcome: IntakeOutcome;
  confidence: number;
  reason: string;
  best?: IntakeCandidateDto;
  alternatives: IntakeCandidateDto[];
  questions: string[];
}

export interface IntakePreviewDto {
  proposals: IntakeProposalDto[];
  summary: { total: number; exists: number; close: number; newDesign: number; needsInfo: number; missingQuantity: number };
  questions: string[];
  warnings: string[];
  catalogueSize: number;
}

export interface IntakeCommitLine {
  lineNo: number;
  text: string;
  quantity: number;
  uom: string;
  outcome: IntakeOutcome;
  materialNumber?: string | null;
  requestDesign?: boolean;
  parsed?: ParsedCableRequest;
  source?: string;
}

export async function searchIntakeCustomers(token: string | null, q: string): Promise<IntakeCustomerOption[]> {
  const data = await httpClient.get<{ customers: IntakeCustomerOption[] }>(
    `/api/rfq-intake/customers?q=${encodeURIComponent(q)}`,
    { token }
  );
  return data.customers;
}

export async function previewIntake(
  token: string | null,
  input: { files: Array<{ name: string; contentBase64: string }>; text?: string }
): Promise<IntakePreviewDto> {
  return httpClient.post<IntakePreviewDto>('/api/rfq-intake/preview', input, { token });
}

export async function commitIntake(
  token: string | null,
  inquiryId: string,
  lines: IntakeCommitLine[]
): Promise<{ inquiryNumber: string; added: Array<{ lineNo?: number; materialNumber: string | null; technicalOfficeRequest?: string }> }> {
  return httpClient.post(`/api/rfq-intake/inquiries/${encodeURIComponent(inquiryId)}/commit`, { lines }, { token });
}

/** Read a browser File as base64 (without the data: prefix). */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Could not read the file.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}
