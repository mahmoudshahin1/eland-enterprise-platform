import React, { useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchQuotationRevisionDiff, type QuotationRevisionDiffDto } from '../../services/customCableRequestApiService';

/**
 * "Changes vs previous version": what V2 added, changed or removed compared with V1.
 * Customer-safe (cable, description, quantity, length only — never costs, BOM or margins), so the same
 * panel is shown to Sales and to the customer. Renders nothing for a first-version quotation.
 */
export const QuotationRevisionDiffPanel: React.FC<{ inquiryId: string; refreshKey?: number }> = ({ inquiryId, refreshKey = 0 }) => {
  const { jwtToken } = useAuth();
  const [revision, setRevision] = useState<QuotationRevisionDiffDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!jwtToken) return;
    let cancelled = false;
    fetchQuotationRevisionDiff(jwtToken, inquiryId)
      .then((data) => {
        if (!cancelled) {
          setRevision(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the version comparison.');
      });
    return () => {
      cancelled = true;
    };
  }, [jwtToken, inquiryId, refreshKey]);

  if (error) return <p className="text-xs text-red-700">{error}</p>;
  if (!revision?.diff || !revision.previous) return null;
  const { diff } = revision;

  return (
    <section
      aria-label="Changes versus previous version"
      className="rounded-none border border-blue-200 bg-blue-50/60 p-3 text-xs text-slate-800"
    >
      <h3 className="flex items-center gap-1.5 font-bold text-blue-900">
        <GitCompare className="h-3.5 w-3.5" />
        Version V{revision.current.versionNo} is the current offer — changes vs V{revision.previous.versionNo}
      </h3>
      <p className="mt-1 text-[11px] text-slate-600">
        {diff.added} added · {diff.changed} changed · {diff.removed} removed · {diff.unchanged} unchanged. V{revision.previous.versionNo} is
        superseded; V{revision.current.versionNo} continues the process.
      </p>
      {diff.changes.length > 0 && (
        <ul className="mt-2 space-y-1">
          {diff.changes.map((change, index) => {
            const line = change.kind === 'CHANGED' ? change.after : change.line;
            const tone =
              change.kind === 'ADDED' ? 'text-emerald-700' : change.kind === 'REMOVED' ? 'text-red-700' : 'text-amber-700';
            return (
              <li key={`${change.kind}-${line.lineNumber}-${index}`} className="flex flex-wrap items-baseline gap-x-2">
                <span className={`font-bold uppercase ${tone}`}>{change.kind}</span>
                <span className="font-semibold">Line {line.lineNumber}</span>
                <span className="font-mono text-[11px]">{line.materialNumber || '—'}</span>
                <span className="text-slate-600">{line.description}</span>
                {change.kind === 'CHANGED' && (
                  <span className="text-slate-500">({change.fields.join(', ')} changed)</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
