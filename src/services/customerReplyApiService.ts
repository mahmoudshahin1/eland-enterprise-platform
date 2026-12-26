import type { CustomerDecision, CustomerReplyRecord } from '../domain/customerDecisionOnBehalf';

/** B2: the customer's reply to a Sales quotation's offer, recorded by Sales on the customer's behalf. */

export interface CustomerReplyStateDto {
  canRecord: boolean;
  recordRefusedReason: string | null;
  canCloseAsLost: boolean;
  vipCustomer?: boolean;
  decision: { decision: string; at: string | null; by: string | null; reason: string | null } | null;
  record: CustomerReplyRecord | null;
  salesOutcome: string | null;
  salesOutcomeReason: string | null;
}

export interface CustomerReplyBody {
  decision: CustomerDecision;
  customerReference?: string;
  customerDecisionDate?: string;
  reason?: string;
  attachment?: { fileName: string; mimeType: string; contentBase64: string } | null;
}

const base = (inquiryId: string) => `/api/v2/inquiries/${encodeURIComponent(inquiryId)}/quotation`;

async function call<T>(token: string, url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

export const customerReplyApi = {
  get: (token: string, inquiryId: string) =>
    call<{ reply: CustomerReplyStateDto }>(token, `${base(inquiryId)}/customer-reply`).then((r) => r.reply),
  record: (token: string, inquiryId: string, body: CustomerReplyBody) =>
    call<{ reply: CustomerReplyStateDto }>(token, `${base(inquiryId)}/customer-reply`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.reply),
  closeAsLost: (token: string, inquiryId: string, reason: string) =>
    call<{ reply: CustomerReplyStateDto }>(token, `${base(inquiryId)}/close-as-lost`, { method: 'POST', body: JSON.stringify({ reason }) }).then((r) => r.reply),
};

/** Reads a picked file as base64 (without the data: prefix) for the reply's attachment. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result);
    };
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}
