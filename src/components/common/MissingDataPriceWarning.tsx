import React from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Owner decision (24 Dec): a price worked out with missing data says so, open and in words with an icon (never colour
 * alone). The sentences come from the server; nothing is shown when nothing was missing. It blocks nothing.
 */
export const MissingDataPriceWarning: React.FC<{ warnings?: readonly string[] | null; className?: string }> = ({ warnings, className = '' }) => {
  if (!warnings || warnings.length === 0) return null;
  return (
    <div
      role="alert"
      data-testid="price-missing-data-warning"
      className={`w-full rounded-panel border-2 border-amber-500 bg-amber-50 p-3 text-sm text-amber-950 ${className}`}
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        Warning
      </p>
      <ul className="mt-1 space-y-0.5 font-semibold">
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </div>
  );
};
