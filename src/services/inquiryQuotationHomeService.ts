import { ErpRequestHeader, UserAccount } from '../types';

export type IqTransactionKind = 'Inquiry' | 'Quotation';

export interface InquiryQuotationHomeRow {
  id: string;
  sr: number;
  transactionNo: string;
  transactionType: IqTransactionKind;
  date: string;
  version: number;
  status: string;
  referenceNo: string;
  createdBy: string;
  requestedDate: string;
  modifiedDate: string;
  modifiedBy: string;
  totalValue: number;
  currency: string;
  customerName: string;
  source: ErpRequestHeader;
}

export function mapTransactionKind(header: ErpRequestHeader): IqTransactionKind {
  if (header.transactionType === 'Sales Quotation') return 'Quotation';
  return 'Inquiry';
}

export function computeCommercialTotal(header: ErpRequestHeader): number {
  return (header.items || []).reduce((sum, item) => {
    const qty = Number(item.qty) || 0;
    const unit = Number(item.unitPriceUsd) || 0;
    return sum + qty * unit;
  }, 0);
}

export function isElandCustomer(user: UserAccount | null): boolean {
  if (!user || user.userType !== 'customer') return false;
  const blob = `${user.companyName || ''} ${user.email || ''} ${user.userName || ''}`.toLowerCase();
  return blob.includes('eland');
}

export function normalizeInquiryStatus(
  headerStatus: string,
  quotationStatus: string | undefined,
  forEland: boolean
): string {
  const raw = (quotationStatus || headerStatus || '').trim();
  const lower = raw.toLowerCase();

  if (forEland) {
    if (lower.includes('cancel')) return 'Canceled';
    if (
      lower.includes('submit') ||
      lower.includes('sent to technical') ||
      lower.includes('technical') ||
      lower.includes('approved') ||
      lower.includes('closed')
    ) {
      return 'Submitted';
    }
    return 'Open';
  }

  if (lower.includes('cancel')) return 'Canceled';
  if (raw === 'Opened') return 'Open';
  if (lower === 'submitted' || raw === 'Submitted') return 'Submitted';
  return raw;
}

export function toHomeRow(header: ErpRequestHeader, sr: number, user: UserAccount | null = null): InquiryQuotationHomeRow {
  const forEland = isElandCustomer(user);
  return {
    id: header.id,
    sr,
    transactionNo: header.quoteNo || `QT-${header.refNo.replace(/\//g, '')}`,
    transactionType: mapTransactionKind(header),
    date: header.trxDate,
    version: header.versionNo || 1,
    status: normalizeInquiryStatus(header.status, header.quotationStatus, forEland),
    referenceNo: header.refNo,
    createdBy: header.quotationOwner || header.salesAgent,
    requestedDate: header.deliveryDate,
    modifiedDate: header.modifiedDate || header.statusLogs?.[0]?.date || header.trxDate,
    modifiedBy: header.modifiedBy || header.statusLogs?.[0]?.changedBy || header.quotationOwner,
    totalValue: computeCommercialTotal(header),
    currency: header.currency,
    customerName: header.customerName,
    source: header,
  };
}

export interface IqHomeFilters {
  search: string;
  status: string;
  customer: string;
  currency: string;
  createdBy: string;
  version: string;
  dateFrom: string;
  dateTo: string;
  transactionType: string;
}

export function applyHomeFilters(rows: InquiryQuotationHomeRow[], filters: IqHomeFilters): InquiryQuotationHomeRow[] {
  const q = filters.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (q) {
      const blob = `${row.transactionNo} ${row.referenceNo} ${row.customerName} ${row.createdBy} ${row.status}`.toLowerCase();
      if (!blob.includes(q)) return false;
    }
    if (filters.status && filters.status !== 'ALL' && row.status !== filters.status) return false;
    if (filters.customer && !row.customerName.toLowerCase().includes(filters.customer.toLowerCase())) return false;
    if (filters.currency && filters.currency !== 'ALL' && row.currency !== filters.currency) return false;
    if (filters.createdBy && !row.createdBy.toLowerCase().includes(filters.createdBy.toLowerCase())) return false;
    if (filters.version && String(row.version) !== filters.version) return false;
    if (filters.transactionType && filters.transactionType !== 'ALL' && row.transactionType !== filters.transactionType) {
      return false;
    }
    if (filters.dateFrom && row.date < filters.dateFrom) return false;
    if (filters.dateTo && row.date > filters.dateTo) return false;
    return true;
  });
}

export function sortHomeRows(
  rows: InquiryQuotationHomeRow[],
  sortKey: keyof InquiryQuotationHomeRow,
  dir: 'asc' | 'desc'
): InquiryQuotationHomeRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    if (typeof av === 'number' && typeof bv === 'number') return dir === 'asc' ? av - bv : bv - av;
    return dir === 'asc' ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
  });
  return copy.map((row, i) => ({ ...row, sr: i + 1 }));
}
