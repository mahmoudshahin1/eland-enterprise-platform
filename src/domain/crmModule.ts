/**
 * Full CRM module rules (Energya Quotation). Pure functions, no I/O.
 * Builds on crmDomain.ts (opportunity stages, activities). Values are never converted between currencies here.
 */
import { issue } from '../platform/errors/domainError';
import { CRM_LOSS_REASONS, CRM_STAGES, isOpenStage, type CrmStage } from './crmDomain';

/* ---------------- Pipelines & stages ---------------- */

export const CRM_PIPELINES = ['PROJECTS', 'DISTRIBUTORS', 'EXPORT'] as const;
export type CrmPipeline = (typeof CRM_PIPELINES)[number];
export const CRM_PIPELINE_LABELS: Record<CrmPipeline, string> = {
  PROJECTS: 'Projects (EPC & utilities)',
  DISTRIBUTORS: 'Distributors & stock',
  EXPORT: 'Export',
};

export const CRM_STAGE_LABELS: Record<CrmStage, string> = {
  QUALIFYING: 'Qualifying',
  TECHNICAL_REVIEW: 'Technical review',
  QUOTING: 'Quoting',
  NEGOTIATION: 'Negotiation',
  WON: 'Won',
  LOST: 'Lost',
};

export type CrmStageConfig = { probability: number; idleDays: number | null };

/** Defaults used until an administrator changes them in CRM Settings. */
export const DEFAULT_STAGE_CONFIG: Record<CrmStage, CrmStageConfig> = {
  QUALIFYING: { probability: 10, idleDays: 14 },
  TECHNICAL_REVIEW: { probability: 25, idleDays: 21 },
  QUOTING: { probability: 50, idleDays: 10 },
  NEGOTIATION: { probability: 75, idleDays: 14 },
  WON: { probability: 100, idleDays: null },
  LOST: { probability: 0, idleDays: null },
};

export const DEFAULT_COMPETITORS = ['Competitor A', 'Competitor B', 'Local manufacturer'];

export type CrmSettings = {
  stages: Record<CrmStage, CrmStageConfig>;
  lossReasons: string[];
  competitors: string[];
  automation: Record<string, boolean>;
};

export const CRM_AUTOMATION_RULES: Array<{ key: string; when: string; then: string }> = [
  { key: 'inquirySubmitted', when: 'a customer submits an inquiry', then: 'create or update the opportunity in Quoting and link the inquiry' },
  { key: 'quotationIssued', when: 'a quotation is issued', then: 'move the linked opportunity to Negotiation' },
  { key: 'salesOrderCreated', when: 'a sales order is created from an accepted quotation', then: 'mark the linked opportunity Won' },
  { key: 'tcrReleased', when: 'a custom cable request is released by the Technical Office', then: 'notify the opportunity owner' },
  { key: 'idleAlert', when: 'an opportunity stays idle beyond its stage limit', then: 'show it in Needs attention for the owner and team leader' },
];

export function defaultCrmSettings(): CrmSettings {
  return {
    stages: JSON.parse(JSON.stringify(DEFAULT_STAGE_CONFIG)),
    lossReasons: [...CRM_LOSS_REASONS],
    competitors: [...DEFAULT_COMPETITORS],
    automation: Object.fromEntries(CRM_AUTOMATION_RULES.map((r) => [r.key, true])),
  };
}

/** Merge stored settings over defaults; ignores unknown keys and invalid numbers. */
export function mergeCrmSettings(stored: Partial<Record<string, unknown>> | null | undefined): CrmSettings {
  const out = defaultCrmSettings();
  if (!stored) return out;
  const stages = stored.stages as Record<string, Partial<CrmStageConfig>> | undefined;
  if (stages && typeof stages === 'object') {
    for (const s of CRM_STAGES) {
      const v = stages[s];
      if (!v) continue;
      if (typeof v.probability === 'number' && v.probability >= 0 && v.probability <= 100) out.stages[s].probability = Math.round(v.probability);
      if (v.idleDays === null || (typeof v.idleDays === 'number' && v.idleDays > 0)) out.stages[s].idleDays = v.idleDays ?? null;
    }
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 50) : null);
  out.lossReasons = list(stored.lossReasons) || out.lossReasons;
  out.competitors = list(stored.competitors) || out.competitors;
  if (stored.automation && typeof stored.automation === 'object') {
    for (const r of CRM_AUTOMATION_RULES) {
      const v = (stored.automation as Record<string, unknown>)[r.key];
      if (typeof v === 'boolean') out.automation[r.key] = v;
    }
  }
  return out;
}

export function stageProbability(stage: string, override: number | null | undefined, settings: CrmSettings = defaultCrmSettings()): number {
  if (stage === 'WON') return 100;
  if (stage === 'LOST') return 0;
  if (typeof override === 'number' && override >= 0 && override <= 100) return override;
  return settings.stages[stage as CrmStage]?.probability ?? 0;
}

/* ---------------- Leads ---------------- */

export const CRM_LEAD_SOURCES = [
  'AI RFQ intake',
  'Customer portal sign-up',
  'Website form',
  'Email',
  'Trade show',
  'Referral',
  'Cold call',
  'Campaign',
  'Other',
] as const;

export const CRM_SEGMENTS = ['EPC contractor', 'Utility', 'Distributor', 'Industrial end user', 'Consultant', 'Other'] as const;
export const CRM_LEAD_STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'UNQUALIFIED', 'CONVERTED'] as const;
export type CrmLeadStatus = (typeof CRM_LEAD_STATUSES)[number];

export type LeadQualification = { budget?: boolean | null; authority?: boolean | null; need?: boolean | null; timing?: boolean | null };

export type LeadScoreInput = {
  segment?: string | null;
  estimatedValue?: number | null;
  qualification?: LeadQualification | null;
  email?: string | null;
  phone?: string | null;
  need?: string | null;
};

/**
 * Lead score 0-100. Segment +20 (EPC / utility), +10 other known segment; value > 500k +25, > 100k +15;
 * each qualification "yes" +10; contact details +5 each (email, phone); a described need +5.
 */
export function scoreLead(input: LeadScoreInput): number {
  let s = 0;
  const seg = String(input.segment || '');
  if (seg === 'EPC contractor' || seg === 'Utility') s += 20;
  else if (seg && seg !== 'Other') s += 10;
  const v = Number(input.estimatedValue || 0);
  if (v > 500_000) s += 25;
  else if (v > 100_000) s += 15;
  const q = input.qualification || {};
  for (const k of ['budget', 'authority', 'need', 'timing'] as const) if (q[k] === true) s += 10;
  if (input.email && /@/.test(input.email)) s += 5;
  if (input.phone && String(input.phone).replace(/\D/g, '').length >= 7) s += 5;
  if (input.need && input.need.trim().length >= 10) s += 5;
  return Math.max(0, Math.min(100, s));
}

function str(v: unknown, max: number): string | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (s.length > max) throw issue('VALIDATION_FAILED', `Value is longer than ${max} characters.`);
  return s || null;
}

function num(v: unknown, label: string): number | null {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) throw issue('VALIDATION_FAILED', `${label} must be zero or more.`);
  return n;
}

export function validateLeadInput(input: Record<string, unknown>) {
  const company = str(input.company, 200);
  const contactName = str(input.contactName, 120);
  if (!company) throw issue('VALIDATION_FAILED', 'Company is required.');
  if (!contactName) throw issue('VALIDATION_FAILED', 'Contact name is required.');
  const email = str(input.email, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw issue('VALIDATION_FAILED', 'Email address is not valid.');
  const source = str(input.source, 60) || 'Other';
  const currency = (str(input.currency, 3) || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw issue('VALIDATION_FAILED', 'Currency must be a 3-letter code.');
  const qualification = (input.qualification && typeof input.qualification === 'object' ? input.qualification : {}) as LeadQualification;
  const out = {
    company,
    contactName,
    email,
    phone: str(input.phone, 60),
    country: str(input.country, 80),
    segment: str(input.segment, 60),
    source,
    need: str(input.need, 4000),
    estimatedValue: num(input.estimatedValue, 'Estimated value'),
    currency,
    qualification,
    campaignId: str(input.campaignId, 64),
  };
  return { ...out, score: scoreLead(out) };
}

/** Normalised company name for duplicate checks (case, punctuation and legal suffixes ignored). */
export function normaliseCompanyName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ ]/g, ' ')
    .replace(/\b(ltd|limited|llc|co|company|inc|corp|corporation|plc|sae|s a e|est|group|trading)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nextCrmNumber(prefix: 'LEAD' | 'PRJ', now: Date = new Date(), random: () => number = Math.random): string {
  const ym = now.toISOString().slice(0, 7).replace('-', '');
  const rand = Math.floor(random() * 36 ** 4).toString(36).toUpperCase().padStart(4, '0');
  return `${prefix}-${ym}-${rand}`;
}

/** Prospect customer code used when a lead is converted into a new (inactive) Customer Master record. */
export function prospectCustomerCode(company: string, random: () => number = Math.random): string {
  const base = normaliseCompanyName(company).replace(/ /g, '').toUpperCase().slice(0, 8) || 'PROSPECT';
  const rand = Math.floor(random() * 36 ** 3).toString(36).toUpperCase().padStart(3, '0');
  return `PRS-${base}-${rand}`;
}

/* ---------------- Projects & tenders ---------------- */

export const CRM_PROJECT_PHASES = ['ANNOUNCED', 'DESIGN', 'TENDER_OPEN', 'EVALUATION', 'AWARDED', 'LOST', 'CANCELLED'] as const;
export const CRM_PROJECT_PHASE_LABELS: Record<(typeof CRM_PROJECT_PHASES)[number], string> = {
  ANNOUNCED: 'Announced',
  DESIGN: 'In design',
  TENDER_OPEN: 'Tender open',
  EVALUATION: 'In evaluation',
  AWARDED: 'Awarded',
  LOST: 'Lost',
  CANCELLED: 'Cancelled',
};

/* ---------------- Forecast, idle deals, reports ---------------- */

export type ForecastOpp = {
  stage: string;
  estimatedValue: number | null;
  probability?: number | null;
  ownerName?: string | null;
  expectedCloseDate?: Date | string | null;
  closedAt?: Date | string | null;
  updatedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  lossReason?: string | null;
  competitor?: string | null;
};

export function quarterOf(d: Date): string {
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

export function quarterRange(period: string): { from: Date; to: Date } {
  const m = /^(\d{4})-Q([1-4])$/.exec(period);
  if (!m) throw issue('VALIDATION_FAILED', 'Period must look like 2026-Q4.');
  const y = Number(m[1]);
  const q = Number(m[2]);
  return { from: new Date(Date.UTC(y, (q - 1) * 3, 1)), to: new Date(Date.UTC(y, q * 3, 1)) };
}

/**
 * Forecast per owner for a quarter: won (closed in the quarter), commit (open, probability >= 90),
 * best case (open, 50-89), pipeline (open, < 50). Forecast = won + commit + half of best case.
 * Open deals count when their expected close date falls in the quarter (or has passed without closing).
 */
export function forecastByOwner(opps: ForecastOpp[], period: string, settings: CrmSettings = defaultCrmSettings()) {
  const { from, to } = quarterRange(period);
  const rows = new Map<string, { owner: string; won: number; commit: number; best: number; pipeline: number }>();
  const row = (owner: string) => {
    if (!rows.has(owner)) rows.set(owner, { owner, won: 0, commit: 0, best: 0, pipeline: 0 });
    return rows.get(owner)!;
  };
  for (const o of opps) {
    const owner = o.ownerName || 'Unassigned';
    const v = o.estimatedValue ?? 0;
    if (o.stage === 'WON') {
      const c = o.closedAt ? new Date(o.closedAt) : null;
      if (c && c >= from && c < to) row(owner).won += v;
      continue;
    }
    if (!isOpenStage(o.stage)) continue;
    const close = o.expectedCloseDate ? new Date(o.expectedCloseDate) : null;
    if (!close || close >= to) continue;
    const p = stageProbability(o.stage, o.probability, settings);
    const r = row(owner);
    if (p >= 90) r.commit += v;
    else if (p >= 50) r.best += v;
    else r.pipeline += v;
  }
  return [...rows.values()]
    .map((r) => ({ ...r, forecast: r.won + r.commit + Math.round(r.best / 2) }))
    .sort((a, b) => b.forecast - a.forecast);
}

/** Days since the last touch (activity or update) for open deals beyond their stage's idle limit. */
export function idleOpportunities<T extends ForecastOpp>(opps: T[], now: Date = new Date(), settings: CrmSettings = defaultCrmSettings()) {
  const out: Array<T & { idleDays: number }> = [];
  for (const o of opps) {
    if (!isOpenStage(o.stage)) continue;
    const limit = settings.stages[o.stage as CrmStage]?.idleDays;
    if (!limit) continue;
    const last = o.lastActivityAt || o.updatedAt;
    if (!last) continue;
    const days = Math.floor((now.getTime() - new Date(last).getTime()) / 86_400_000);
    if (days >= limit) out.push({ ...o, idleDays: days });
  }
  return out.sort((a, b) => b.idleDays - a.idleDays);
}

export function pipelineByStage(opps: ForecastOpp[], settings: CrmSettings = defaultCrmSettings()) {
  return CRM_STAGES.map((stage) => {
    const list = opps.filter((o) => o.stage === stage);
    const value = list.reduce((a, o) => a + (o.estimatedValue ?? 0), 0);
    const weighted = list.reduce((a, o) => a + ((o.estimatedValue ?? 0) * stageProbability(o.stage, o.probability, settings)) / 100, 0);
    return { stage, label: CRM_STAGE_LABELS[stage], count: list.length, value, weighted: Math.round(weighted) };
  });
}

export function winLoss(opps: ForecastOpp[]) {
  const won = opps.filter((o) => o.stage === 'WON');
  const lost = opps.filter((o) => o.stage === 'LOST');
  const sum = (l: ForecastOpp[]) => l.reduce((a, o) => a + (o.estimatedValue ?? 0), 0);
  const byReason: Record<string, { count: number; value: number }> = {};
  for (const o of lost) {
    const k = o.lossReason || 'Other';
    byReason[k] = byReason[k] || { count: 0, value: 0 };
    byReason[k].count += 1;
    byReason[k].value += o.estimatedValue ?? 0;
  }
  const byCompetitor: Record<string, { met: number; won: number }> = {};
  for (const o of [...won, ...lost]) {
    if (!o.competitor) continue;
    byCompetitor[o.competitor] = byCompetitor[o.competitor] || { met: 0, won: 0 };
    byCompetitor[o.competitor].met += 1;
    if (o.stage === 'WON') byCompetitor[o.competitor].won += 1;
  }
  const n = won.length + lost.length;
  return {
    wonCount: won.length,
    lostCount: lost.length,
    winRateByCount: n ? Math.round((100 * won.length) / n) : null,
    winRateByValue: sum(won) + sum(lost) ? Math.round((100 * sum(won)) / (sum(won) + sum(lost))) : null,
    byReason,
    byCompetitor,
  };
}

/* ---------------- Finance figures (manual or Excel until D365) ---------------- */

export type FinanceRowInput = Record<string, unknown>;

export type FinanceRow = {
  customerCode: string;
  asOfDate: Date;
  currency: string;
  creditLimit: number | null;
  creditUsed: number | null;
  openInvoices: number | null;
  overdueAmount: number | null;
  paymentTerms: string | null;
  note: string | null;
};

/** Column names accepted in the Excel template (first match wins, case and spaces ignored). */
export const FINANCE_COLUMNS: Record<keyof FinanceRow, string[]> = {
  customerCode: ['customer code', 'customercode', 'code', 'customer'],
  asOfDate: ['as of date', 'asofdate', 'date', 'as of'],
  currency: ['currency', 'ccy'],
  creditLimit: ['credit limit', 'creditlimit', 'limit'],
  creditUsed: ['credit used', 'creditused', 'used', 'exposure'],
  openInvoices: ['open invoices', 'openinvoices', 'open ar', 'receivables'],
  overdueAmount: ['overdue', 'overdue amount', 'overdueamount'],
  paymentTerms: ['payment terms', 'paymentterms', 'terms'],
  note: ['note', 'notes', 'remark', 'remarks'],
};

export const FINANCE_TEMPLATE_HEADERS = ['Customer code', 'As of date', 'Currency', 'Credit limit', 'Credit used', 'Open invoices', 'Overdue', 'Payment terms', 'Note'];

function pick(row: FinanceRowInput, names: string[]): unknown {
  const keys = Object.keys(row);
  for (const n of names) {
    const k = keys.find((key) => key.toLowerCase().replace(/[\s_]+/g, ' ').trim() === n);
    if (k !== undefined) return row[k];
  }
  return undefined;
}

function parseDate(v: unknown): Date | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Excel serial date (1900 system)
    return new Date(Date.UTC(1899, 11, 30) + v * 86_400_000);
  }
  const s = String(v).trim();
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (dmy) return new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseMoney(v: unknown): number | null | 'invalid' {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) return 'invalid';
  return n;
}

/** Validate one finance row (from the form or an Excel line). Returns the row or a list of problems. */
export function validateFinanceRow(input: FinanceRowInput, fallbackDate: Date = new Date()): { row?: FinanceRow; errors: string[] } {
  const errors: string[] = [];
  const code = String(pick(input, FINANCE_COLUMNS.customerCode) ?? '').trim();
  if (!code) errors.push('Customer code is missing.');
  const rawDate = pick(input, FINANCE_COLUMNS.asOfDate);
  const asOf = rawDate == null || rawDate === '' ? fallbackDate : parseDate(rawDate);
  if (!asOf) errors.push('As of date is not a valid date.');
  const currency = String(pick(input, FINANCE_COLUMNS.currency) ?? 'USD').trim().toUpperCase() || 'USD';
  if (!/^[A-Z]{3}$/.test(currency)) errors.push('Currency must be a 3-letter code.');
  const money: Partial<Record<'creditLimit' | 'creditUsed' | 'openInvoices' | 'overdueAmount', number | null>> = {};
  for (const k of ['creditLimit', 'creditUsed', 'openInvoices', 'overdueAmount'] as const) {
    const v = parseMoney(pick(input, FINANCE_COLUMNS[k]));
    if (v === 'invalid') errors.push(`${k === 'overdueAmount' ? 'Overdue' : k.replace(/([A-Z])/g, ' $1').toLowerCase()} must be a number of zero or more.`);
    else money[k] = v;
  }
  if (Object.values(money).every((v) => v == null)) errors.push('Give at least one amount (credit limit, credit used, open invoices or overdue).');
  if (errors.length) return { errors };
  const terms = pick(input, FINANCE_COLUMNS.paymentTerms);
  const note = pick(input, FINANCE_COLUMNS.note);
  return {
    errors,
    row: {
      customerCode: code,
      asOfDate: asOf!,
      currency,
      creditLimit: money.creditLimit ?? null,
      creditUsed: money.creditUsed ?? null,
      openInvoices: money.openInvoices ?? null,
      overdueAmount: money.overdueAmount ?? null,
      paymentTerms: terms == null || terms === '' ? null : String(terms).slice(0, 120),
      note: note == null || note === '' ? null : String(note).slice(0, 500),
    },
  };
}

/** Credit headroom and a plain status used by Sales before committing a large offer. */
export function creditStatus(s: { creditLimit: number | null; creditUsed: number | null; overdueAmount: number | null }) {
  if (s.creditLimit == null) return { status: 'UNKNOWN' as const, headroom: null, label: 'No credit limit on file' };
  const used = s.creditUsed ?? 0;
  const headroom = s.creditLimit - used;
  if ((s.overdueAmount ?? 0) > 0) return { status: 'OVERDUE' as const, headroom, label: 'Overdue invoices — check with Finance' };
  if (headroom < 0) return { status: 'OVER_LIMIT' as const, headroom, label: 'Over credit limit' };
  if (headroom < s.creditLimit * 0.1) return { status: 'NEAR_LIMIT' as const, headroom, label: 'Less than 10% headroom' };
  return { status: 'OK' as const, headroom, label: 'Within limit' };
}
