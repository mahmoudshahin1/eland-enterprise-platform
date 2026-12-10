import { httpClient } from '../api/httpClient';

export interface CrmAccountRow {
  id: string;
  code: string;
  name: string;
  status: string;
  workflow: 'VIP' | 'STANDARD';
  openOpportunities: number;
  openByCurrency: Record<string, number>;
  inquiries: number;
}

export interface CrmOpportunityDto {
  id: string;
  number: string;
  name: string;
  stage: 'QUALIFYING' | 'TECHNICAL_REVIEW' | 'QUOTING' | 'NEGOTIATION' | 'WON' | 'LOST';
  estimatedValue: number | null;
  currency: string;
  expectedCloseDate: string | null;
  ownerName: string | null;
  inquiryId: string | null;
  quotationNumber: string | null;
  lossReason: string | null;
  lossNote: string | null;
  closedAt: string | null;
}

export interface CrmActivityDto {
  id: string;
  type: 'CALL' | 'EMAIL' | 'MEETING' | 'VISIT' | 'TASK' | 'NOTE';
  subject: string;
  body: string | null;
  dueAt: string | null;
  completedAt: string | null;
  ownerName: string | null;
  opportunityId: string | null;
  createdAt: string;
}

export interface CrmAccountDetail {
  account: { id: string; code: string; name: string; status: string; workflow: 'VIP' | 'STANDARD'; currency: string | null; paymentTerms: string | null };
  contacts: Array<{ id: string; name: string; isPrimary: boolean; email: string | null; phone: string | null }>;
  opportunities: CrmOpportunityDto[];
  activities: CrmActivityDto[];
  inquiries: Array<{ id: string; inquiryNumber: string; status: string; projectName: string | null; createdAt: string }>;
  summary: {
    openCount: number;
    openByCurrency: Record<string, number>;
    wonCount12m: number;
    wonByCurrency12m: Record<string, number>;
    lostCount12m: number;
    winRate12m: number | null;
    lossReasons12m: Record<string, number>;
  };
}

export const listCrmAccounts = (token: string | null, q: string) =>
  httpClient.get<{ accounts: CrmAccountRow[] }>(`/api/crm/accounts?q=${encodeURIComponent(q)}`, { token }).then((d) => d.accounts);

export const getCrmAccount = (token: string | null, id: string) =>
  httpClient.get<CrmAccountDetail>(`/api/crm/accounts/${encodeURIComponent(id)}`, { token });

export const getCrmMeta = (token: string | null) => httpClient.get<{ lossReasons: string[] }>('/api/crm/meta', { token });

export const createCrmOpportunity = (token: string | null, body: Record<string, unknown>) =>
  httpClient.post<{ opportunity: CrmOpportunityDto }>('/api/crm/opportunities', body, { token });

export const updateCrmOpportunity = (token: string | null, id: string, body: Record<string, unknown>) =>
  httpClient.patch<{ opportunity: CrmOpportunityDto }>(`/api/crm/opportunities/${encodeURIComponent(id)}`, body, { token });

export const createCrmActivity = (token: string | null, body: Record<string, unknown>) =>
  httpClient.post<{ activity: CrmActivityDto }>('/api/crm/activities', body, { token });

export const completeCrmActivity = (token: string | null, id: string) =>
  httpClient.patch<{ activity: CrmActivityDto }>(`/api/crm/activities/${encodeURIComponent(id)}/complete`, {}, { token });
