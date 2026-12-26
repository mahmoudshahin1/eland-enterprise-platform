import React, { useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import { Badge, type BadgeTone } from '../ui/Badge';
import { useAuth } from '../../context/AuthContext';
import { fetchQuotationRevisionDiff, type QuotationRevisionDiffDto } from '../../services/customCableRequestApiService';

const KIND: Record<'ADDED' | 'CHANGED' | 'REMOVED', { label: string; tone: BadgeTone }> = {
  ADDED: { label: 'Added', tone: 'success' },
  CHANGED: { label: 'Changed', tone: 'warning' },
  REMOVED: { label: 'Removed', tone: 'error' },
};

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

  if (error) return <p role="alert" className="text-[13px] text-error-600">{error}</p>;
  if (!revision?.diff || !revision.previous) return null;
  const { diff } = revision;

  return (
    <section
      aria-label="Changes versus previous version"
      className="eq-panel eq-panel-pad text-[14px] text-ink"
    >
      <h3 className="eq-h2 flex items-start gap-2">
        <GitCompare className="mt-1 h-4 w-4 shrink-0 text-brand-500" aria-hidden />
        Version V{revision.current.versionNo} is the current offer: changes from V{revision.previous.versionNo}
      </h3>
      <p className="eq-muted mt-1">
        {diff.added} added · {diff.changed} changed · {diff.removed} removed · {diff.unchanged} unchanged. V{revision.previous.versionNo} is
        superseded; V{revision.current.versionNo} continues the process.
      </p>
      {diff.changes.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {diff.changes.map((change, index) => {
            const line = change.kind === 'CHANGED' ? change.after : change.line;
            return (
              <li key={`${change.kind}-${line.lineNumber}-${index}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2">
                <Badge tone={KIND[change.kind].tone}>{KIND[change.kind].label}</Badge>
                <span className="font-semibold">Line {line.lineNumber}</span>
                <span className="font-semibold text-brand-500">{line.materialNumber || '—'}</span>
                <span className="min-w-0 break-words">{line.description}</span>
                {change.kind === 'CHANGED' && (
                  <span className="text-muted">({change.fields.join(', ')} changed)</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
