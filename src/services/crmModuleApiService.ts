/** Client for the full CRM module API (/api/crm, see src/server/crmModuleRoutes.ts). */
import { httpClient } from '../api/httpClient';
import type { CrmSettings } from '../domain/crmModule';

async function raw<T>(method: string, url: string, token: string | null, body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  return { ok: res.ok, status: res.status, data };
}

async function must<T>(method: string, url: string, token: string | null, body?: unknown): Promise<T> {
  const r = await raw<T>(method, url, token, body);
  if (!r.ok) throw new Error(r.data.error || `Request failed (${r.status})`);
  return r.data;
}

const enc = encodeURIComponent;
const qp = (o: Record<string, string | number | undefined | null>) =>
  Object.entries(o)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}=${enc(String(v))}`)
    .join('&');

export type CrmStageCode = 'QUALIFYING' | 'TECHNICAL_REVIEW' | 'QUOTING' | 'NEGOTIATION' | 'WON' | 'LOST';

export type CrmOpp = {
  id: string;
  number: string;
  name: string;
  stage: CrmStageCode;
  pipeline: string;
  estimatedValue: number | null;
  currency: string;
  probability: number | null;
  effectiveProbability: number;
  expectedCloseDate: string | null;
  ownerName: string | null;
  inquiryId: string | null;
  quotationNumber: string | null;
  lossReason: string | null;
  lossNote: string | null;
  competitor: string | null;
  priceGapPct: number | null;
  source: string | null;
  projectId: string | null;
  contactId: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customerId: string;
  customer?: { id?: string; name: string; code: string; contacts?: Array<{ id: string; name: string; jobTitle: string | null; email: string | null; phone: string | null; crmRole: string | null; isPrimary: boolean }> };
  project?: { id: string; name: string } | null;
  idle?: boolean;
  lastActivityAt?: string | null;
  nextActivity?: { subject: string; type: string; dueAt: string | null } | null;
};

export type CrmActivityRow = {
  id: string;
  type: string;
  subject: string;
  body: string | null;
  dueAt: string | null;
  completedAt: string | null;
  ownerName: string | null;
  createdAt: string;
  createdBy: string | null;
  customerId: string;
  opportunityId: string | null;
  customer?: { id: string; name: string };
  opportunity?: { id: string; number: string; name: string } | null;
};

export type CrmLeadRow = {
  id: string;
  number: string;
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  country: string | null;
  segment: string | null;
  source: string;
  need: string | null;
  estimatedValue: number | null;
  currency: string;
  score: number;
  status: string;
  qualification: { budget?: boolean | null; authority?: boolean | null; need?: boolean | null; timing?: boolean | null };
  log: Array<{ at: string; by: string; text: string }>;
  ownerName: string | null;
  campaign?: { id: string; name: string } | null;
  convertedOpportunityId: string | null;
  createdAt: string;
};

export type CrmProjectRow = {
  id: string;
  number: string;
  name: string;
  country: string | null;
  endClient: string | null;
  consultant: string | null;
  epc: string | null;
  cableScope: string | null;
  phase: string;
  estimatedValue: number | null;
  currency: string;
  nextDeadline: string | null;
  nextDeadlineLabel: string | null;
  milestones: Array<{ date: string; label: string }>;
  requirements: Array<{ label: string; done: boolean }>;
  ownerName: string | null;
  opportunities: Array<{ id: string; number: string; name: string; stage: string; estimatedValue: number | null; customer: { name: string } }>;
};

export type CrmCampaignRow = {
  id: string;
  name: string;
  type: string;
  status: string;
  startDate: string | null;
  budget: number | null;
  audience: string | null;
  sent: number;
  opened: number;
  clicked: number;
  leadCount: number;
  pipelineValue: number;
  wonValue: number;
};

export type FinanceView = {
  id: string;
  customerId: string;
  asOfDate: string;
  currency: string;
  creditLimit: number | null;
  creditUsed: number | null;
  openInvoices: number | null;
  overdueAmount: number | null;
  paymentTerms: string | null;
  source: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  credit: { status: 'UNKNOWN' | 'OK' | 'NEAR_LIMIT' | 'OVER_LIMIT' | 'OVERDUE'; headroom: number | null; label: string };
};

export type FinanceImportResult = {
  results: Array<{ line: number; customerCode: string; customerName?: string; ok: boolean; errors: string[] }>;
  saved: number;
  valid: number;
  invalid: number;
};

export const crmApi = {
  settings: (t: string | null) => httpClient.get<{ settings: CrmSettings; automationRules: Array<{ key: string; when: string; then: string }> }>('/api/crm/settings', { token: t }),
  saveSettings: (t: string | null, s: Partial<CrmSettings>) => must<{ settings: CrmSettings }>('PUT', '/api/crm/settings', t, s),
  dashboard: (t: string | null, scope: 'me' | 'all', period?: string) => httpClient.get<DashboardDto>(`/api/crm/dashboard?${qp({ scope, period })}`, { token: t }),
  opportunities: (t: string | null, q: { pipeline?: string; owner?: string; q?: string; stage?: string }) =>
    httpClient.get<{ opportunities: CrmOpp[]; settings: CrmSettings }>(`/api/crm/opportunities?${qp(q)}`, { token: t }),
  opportunity: (t: string | null, id: string) => httpClient.get<OpportunityDetailDto>(`/api/crm/opportunities/${enc(id)}`, { token: t }),
  updateOpportunity: (t: string | null, id: string, body: Record<string, unknown>) => httpClient.patch<{ opportunity: CrmOpp }>(`/api/crm/opportunities/${enc(id)}`, body, { token: t }),
  createOpportunity: (t: string | null, body: Record<string, unknown>) => httpClient.post<{ opportunity: CrmOpp }>('/api/crm/opportunities', body, { token: t }),
  createInquiryFromOpportunity: (t: string | null, id: string) =>
    httpClient.post<{ inquiry: { id: string; inquiryNumber: string }; created: boolean }>(`/api/crm/opportunities/${enc(id)}/create-inquiry`, {}, { token: t }),
  createActivity: (t: string | null, body: Record<string, unknown>) => httpClient.post<{ activity: CrmActivityRow }>('/api/crm/activities', body, { token: t }),
  completeActivity: (t: string | null, id: string) => httpClient.patch<{ activity: CrmActivityRow }>(`/api/crm/activities/${enc(id)}/complete`, {}, { token: t }),
  activities: (t: string | null, q: { from?: string; to?: string; owner?: 'me' | 'all'; open?: '1' }) =>
    httpClient.get<{ activities: CrmActivityRow[]; counts: { dueToday: number; overdue: number; done7: number } }>(`/api/crm/activities?${qp(q)}`, { token: t }),
  leads: (t: string | null, q: { status?: string; source?: string; q?: string; owner?: string }) =>
    httpClient.get<{ leads: CrmLeadRow[]; sources: Array<{ source: string; count: number }> }>(`/api/crm/leads?${qp(q)}`, { token: t }),
  /** Returns duplicates instead of throwing when the server reports a possible duplicate (409). */
  createLead: async (t: string | null, body: Record<string, unknown>) => {
    const r = await raw<{ lead?: CrmLeadRow; duplicates?: { customers: Array<{ id: string; name: string; code: string }>; leads: Array<{ id: string; number: string; company: string; status: string }> } }>('POST', '/api/crm/leads', t, body);
    if (r.status === 409) return { duplicates: r.data.duplicates! };
    if (!r.ok) throw new Error(r.data.error || 'The lead could not be saved.');
    return { lead: r.data.lead! };
  },
  updateLead: (t: string | null, id: string, body: Record<string, unknown>) => httpClient.patch<{ lead: CrmLeadRow }>(`/api/crm/leads/${enc(id)}`, body, { token: t }),
  convertLead: (t: string | null, id: string, body: Record<string, unknown>) =>
    httpClient.post<{ opportunity: CrmOpp; customerId: string; createdProspectCustomer: boolean }>(`/api/crm/leads/${enc(id)}/convert`, body, { token: t }),
  projects: (t: string | null, phase?: string) => httpClient.get<{ projects: CrmProjectRow[] }>(`/api/crm/projects?${qp({ phase })}`, { token: t }),
  createProject: (t: string | null, body: Record<string, unknown>) => httpClient.post<{ project: CrmProjectRow }>('/api/crm/projects', body, { token: t }),
  updateProject: (t: string | null, id: string, body: Record<string, unknown>) => httpClient.patch<{ project: CrmProjectRow }>(`/api/crm/projects/${enc(id)}`, body, { token: t }),
  campaigns: (t: string | null) => httpClient.get<{ campaigns: CrmCampaignRow[] }>('/api/crm/campaigns', { token: t }),
  createCampaign: (t: string | null, body: Record<string, unknown>) => httpClient.post<{ campaign: CrmCampaignRow }>('/api/crm/campaigns', body, { token: t }),
  updateCampaign: (t: string | null, id: string, body: Record<string, unknown>) => httpClient.patch<{ campaign: CrmCampaignRow }>(`/api/crm/campaigns/${enc(id)}`, body, { token: t }),
  quotas: (t: string | null, period?: string) => httpClient.get<{ period: string; quotas: Array<{ ownerName: string; amount: number }> }>(`/api/crm/quotas?${qp({ period })}`, { token: t }),
  saveQuotas: (t: string | null, period: string, quotas: Array<{ ownerName: string; amount: number | string }>) => must<{ period: string; quotas: Array<{ ownerName: string; amount: number }> }>('PUT', '/api/crm/quotas', t, { period, quotas }),
  reports: (t: string | null, period?: string) => httpClient.get<ReportsDto>(`/api/crm/reports?${qp({ period })}`, { token: t }),
  sync: (t: string | null) => httpClient.post<{ changes: string[] }>('/api/crm/sync', {}, { token: t }),
  finance: (t: string | null, q?: string) =>
    httpClient.get<{ customers: Array<{ id: string; code: string; name: string; status: string; latest: FinanceView | null }>; source: string }>(`/api/crm/finance?${qp({ q })}`, { token: t }),
  financeHistory: (t: string | null, customerId: string) => httpClient.get<{ history: FinanceView[] }>(`/api/crm/finance/${enc(customerId)}`, { token: t }),
  saveFinance: (t: string | null, row: Record<string, unknown>) => must<FinanceImportResult>('POST', '/api/crm/finance', t, row),
  importFinance: (t: string | null, rows: Array<Record<string, unknown>>, dryRun: boolean) => must<FinanceImportResult>('POST', '/api/crm/finance/import', t, { rows, dryRun }),
};

export type DashboardDto = {
  period: string;
  kpis: {
    openCount: number;
    openValue: number;
    weighted: number;
    wonPeriod: number;
    forecastPeriod: number;
    quotaPeriod: number | null;
    winRate12m: number | null;
    winRateByValue12m: number | null;
    leads30: number;
    overdueActivities: number;
  };
  stages: Array<{ stage: string; label: string; count: number; value: number; weighted: number }>;
  months: Array<{ month: string; won: number; open: number }>;
  activities: CrmActivityRow[];
  attention: {
    idle: Array<{ id: string; number: string; name: string; stage: string; idleDays: number }>;
    unassignedLeads: number;
    deadlines: Array<{ id: string; name: string; nextDeadline: string; nextDeadlineLabel: string | null }>;
  };
  leaderboard: Array<{ owner: string; won: number }>;
  currencyNote: string;
};

export type OpportunityDetailDto = {
  opportunity: CrmOpp & { activities: CrmActivityRow[] };
  inquiry: { id: string; inquiryNumber: string; status: string; projectName: string | null; currency: string } | null;
  quotations: Array<{ id: string; quotationNumber: string; versionNo: number; status: string; currency: string; sellingPrice: number | null; createdAt: string }>;
  finance: FinanceView | null;
  settings: CrmSettings;
};

export type ReportsDto = {
  period: string;
  forecast: Array<{ owner: string; won: number; commit: number; best: number; pipeline: number; forecast: number; quota: number | null; attainment: number | null }>;
  winLoss: {
    wonCount: number;
    lostCount: number;
    winRateByCount: number | null;
    winRateByValue: number | null;
    byReason: Record<string, { count: number; value: number }>;
    byCompetitor: Record<string, { met: number; won: number }>;
  };
  stages: Array<{ stage: string; label: string; count: number; value: number; weighted: number }>;
  cycle: { wonDeals: number; averageDaysToWin: number | null };
  byPipeline: Array<{ pipeline: string; open: number; won12m: number }>;
  leadSources: Array<{ source: string; leads: number; converted: number }>;
};
