import React, { useEffect, useState } from 'react';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { VersionLabel } from '../ui/VersionLabel';
import { earlierInquiryVersions, inquiryVersionState, inquiryVersionStateLabel } from '../../domain/inquiryVersioning';
import { fetchCommercialInquiryVersions, type CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { inquiryVersionValueLabel } from './inquiryVersionValue';
import { recordNumberLabel } from '../../domain/salesQuotationNumber';

export { inquiryVersionValueLabel };

function versionDateLabel(version: CommercialInquiryDto): string {
  const raw = version.updatedAt || version.createdAt || version.inquiryDate;
  if (!raw) return '—';
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Item 5: the expander that sits beside an inquiry number in the register. */
export const InquiryVersionExpander: React.FC<{
  expanded: boolean;
  inquiryNumber: string;
  onToggle: () => void;
  /** False when the row has only one version: the expander then opens its details only. */
  hasEarlierVersions?: boolean;
}> = ({ expanded, inquiryNumber, onToggle, hasEarlierVersions = true }) => (
  <button
    type="button"
    aria-expanded={expanded}
    aria-label={
      hasEarlierVersions
        ? expanded
          ? `Hide earlier versions of ${inquiryNumber}`
          : `Show earlier versions of ${inquiryNumber}`
        : expanded
          ? `Hide details of ${inquiryNumber}`
          : `Show details of ${inquiryNumber}`
    }
    onClick={(event) => {
      event.stopPropagation();
      onToggle();
    }}
    className="inline-flex h-6 w-6 items-center justify-center rounded-none text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
  >
    {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
  </button>
);

/**
 * Item 5: the earlier versions of one inquiry, loaded only when its row is expanded, newest first,
 * each with its number, state, date and value. Opening one opens that version read-only.
 */
export const InquiryVersionRows: React.FC<{
  token: string | null | undefined;
  inquiryId: string;
  onOpen: (versionId: string) => void;
}> = ({ token, inquiryId, onOpen }) => {
  const [state, setState] = useState<{ loading: boolean; error?: string; rows: CommercialInquiryDto[] }>({
    loading: true,
    rows: [],
  });

  useEffect(() => {
    if (!token) {
      setState({ loading: false, rows: [], error: 'Sign in to see earlier versions.' });
      return;
    }
    let cancelled = false;
    setState({ loading: true, rows: [] });
    fetchCommercialInquiryVersions(token, inquiryId)
      .then((family) => {
        if (!cancelled) setState({ loading: false, rows: earlierInquiryVersions(family, inquiryId) });
      })
      .catch((err) => {
        if (!cancelled) setState({ loading: false, rows: [], error: err instanceof Error ? err.message : 'Unable to load versions' });
      });
    return () => {
      cancelled = true;
    };
  }, [token, inquiryId]);

  if (state.loading) return <p className="px-4 py-3 text-xs text-slate-500">Loading earlier versions…</p>;
  if (state.error) return <p className="px-4 py-3 text-xs text-red-600">{state.error}</p>;
  if (!state.rows.length) return <p className="px-4 py-3 text-xs text-slate-500">No earlier versions.</p>;

  return (
    <table className="w-full text-left text-xs" aria-label="Earlier versions">
      <thead className="text-[11px] uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-4 py-2 font-semibold">Version</th>
          {/* Item 6: the versions of one record: "Quotation No." for a Sales quotation, "Inquiry No." for a VIP inquiry. */}
          <th className="px-4 py-2 font-semibold">{recordNumberLabel(state.rows[0]?.commercialMetadata)}</th>
          <th className="px-4 py-2 font-semibold">State</th>
          <th className="px-4 py-2 font-semibold">Date</th>
          <th className="px-4 py-2 text-right font-semibold">Value</th>
          <th className="px-4 py-2" />
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {state.rows.map((version) => (
          <tr
            key={version.id}
            className="cursor-pointer bg-white/60 hover:bg-brand-50/40"
            // Phase 6: a click anywhere on an earlier version's row opens it (read-only).
            onClick={(event) => {
              if (shouldOpenOnRowClick(event)) onOpen(version.id);
            }}
          >
            <td className="px-4 py-2">
              <VersionLabel version={version} />
            </td>
            <td className="px-4 py-2 font-mono text-slate-700">{version.inquiryNumber}</td>
            <td className="px-4 py-2 text-slate-700">{inquiryVersionStateLabel(inquiryVersionState(version))}</td>
            <td className="px-4 py-2 whitespace-nowrap text-slate-600">{versionDateLabel(version)}</td>
            <td className="px-4 py-2 text-right tabular-nums text-slate-800">{inquiryVersionValueLabel(version)}</td>
            <td className="px-4 py-2 text-right">
              <button
                type="button"
                onClick={() => onOpen(version.id)}
                className="font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                Open
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
