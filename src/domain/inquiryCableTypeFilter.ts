/**
 * Cable type / application labels and the cable-type list filter.
 * Pure text rules over an inquiry's project name, notes and line descriptions, so the server
 * (KPI parity) and the customer list screen apply exactly the same predicate.
 */

export interface CableTypeInquiryInput {
  projectName?: string | null;
  notes?: string | null;
  lines?: ReadonlyArray<{
    cableDescription?: string | null;
    itemCode?: string | null;
    materialNumber?: string | null;
  }> | null;
}

function descriptionBlob(inquiry: CableTypeInquiryInput): string {
  const lines = (inquiry.lines || [])
    .map((line) => `${line.cableDescription || ''} ${line.itemCode || ''} ${line.materialNumber || ''}`)
    .join(' ');
  return `${inquiry.projectName || ''} ${inquiry.notes || ''} ${lines}`.toLowerCase();
}

export function inquiryCableTypeLabel(inquiry: CableTypeInquiryInput): string {
  const blob = descriptionBlob(inquiry);
  if (/\binstrument/.test(blob)) return 'Instrumentation';
  if (/\bcontrol\b/.test(blob)) return 'Control Cable';
  if (/\bpower\b/.test(blob) || /\bmv\b|\blv\b|\bxpe\b|\bxlpe\b/.test(blob)) return 'Power Cable';
  const first = inquiry.lines?.[0]?.cableDescription?.trim();
  if (first) return first.length > 28 ? `${first.slice(0, 26)}…` : first;
  return '—';
}

export function inquiryApplicationLabel(inquiry: CableTypeInquiryInput): string {
  const blob = descriptionBlob(inquiry);
  if (/\bhv\b|\bhigh voltage\b/.test(blob)) return 'HV';
  if (/\bmv\b|\bmedium voltage\b|\b11 kv\b|\b33 kv\b|6\/10|8\.7\/15|12\/20|18\/30/.test(blob)) return 'MV';
  if (/\blv\b|\blow voltage\b|0\.6\/1|600\/1000/.test(blob)) return 'LV';
  return '—';
}

export const CABLE_TYPE_FILTER_VALUES = ['power', 'control', 'instrumentation', 'lv', 'mv'] as const;

export function inquiryMatchesCableTypeFilter(inquiry: CableTypeInquiryInput, filter: string): boolean {
  if (!filter) return true;
  const blob = descriptionBlob(inquiry);
  switch (filter) {
    case 'power':
      return /\bpower\b/.test(blob) || inquiryCableTypeLabel(inquiry) === 'Power Cable';
    case 'control':
      return /\bcontrol\b/.test(blob);
    case 'instrumentation':
      return /\binstrument/.test(blob);
    case 'lv':
      return inquiryApplicationLabel(inquiry) === 'LV' || /\blv\b/.test(blob);
    case 'mv':
      return inquiryApplicationLabel(inquiry) === 'MV' || /\bmv\b/.test(blob);
    default:
      return true;
  }
}
