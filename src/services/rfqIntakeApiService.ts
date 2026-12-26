import { httpClient } from '../api/httpClient';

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

export async function searchIntakeCustomers(token: string | null, q: string): Promise<IntakeCustomerOption[]> {
  const data = await httpClient.get<{ customers: IntakeCustomerOption[] }>(
    `/api/rfq-intake/customers?q=${encodeURIComponent(q)}`,
    { token }
  );
  return data.customers;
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
