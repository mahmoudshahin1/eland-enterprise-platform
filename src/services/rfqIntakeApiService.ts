import { httpClient } from '../api/httpClient';
import type { ParsedCableRequest } from '../domain/cableLibrary/cableRequestParser';
import type { IntakeOutcome } from '../domain/rfqIntakeAgent';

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

/** One proposed cable with its own scores (R13-9): the exact material number counts 100%; the parameter score and the text similarity are separate. */
export interface IntakeCandidateDto {
  source: 'CABLE_MASTER' | 'C2_LIBRARY' | 'QUOTATION' | 'VIP_REQUEST';
  id: string;
  materialNumber: string | null;
  description: string;
  reference: string | null;
  exactMaterialNumber: boolean;
  matchPercent: number;
  parameterScore: number;
  textSimilarity: number;
  exact: boolean;
  coreMatch: boolean;
  matched: string[];
  differences: Array<{ key: string; label: string; requested: string; candidate: string }>;
  unknown: string[];
  materialNumberConflict: boolean;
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
  /** The Material No. column of the file, when it had one. */
  materialNumber?: string | null;
  /** Up to three candidates, best first. Nothing is chosen: Sales presses "Use this". */
  candidates: IntakeCandidateDto[];
  questions: string[];
}

export interface IntakePreviewDto {
  proposals: IntakeProposalDto[];
  summary: { total: number; exists: number; close: number; newDesign: number; needsInfo: number; missingQuantity: number; exactMaterialNumber?: number };
  questions: string[];
  warnings: string[];
  catalogueSize: number;
}

export interface IntakeCommitLine {
  lineNo: number;
  text: string;
  quantity: number;
  uom: string;
  /** The cable Sales chose with "Use this". The server looks it up and works the match out again; any outcome or percent is ignored. */
  materialNumber?: string | null;
  requestDesign?: boolean;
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
  input: { files: Array<{ name: string; contentBase64: string }>; text?: string; customerMasterId?: string }
): Promise<IntakePreviewDto> {
  return httpClient.post<IntakePreviewDto>('/api/rfq-intake/preview', input, { token });
}

export async function commitIntake(
  token: string | null,
  inquiryId: string,
  lines: IntakeCommitLine[]
): Promise<{ inquiryNumber: string; added: Array<{ lineNo?: number; materialNumber: string | null; matchPercent?: number; technicalOfficeRequest?: string }> }> {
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
