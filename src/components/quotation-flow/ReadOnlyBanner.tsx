import React from 'react';
import { CircleHelp } from 'lucide-react';

/**
 * "Read only — owned by {department}" (R13-3, rule 9). The server decides who owns the quotation and sends the text;
 * the screen only shows it. Non-owners may still comment (R13-4); this banner never changes who owns it.
 */
export const ReadOnlyBanner: React.FC<{ text?: string | null }> = ({ text }) => {
  if (!text) return null;
  return (
    <div className="flex items-start gap-3 rounded-panel border border-line bg-tint px-4 py-3 text-[14px] text-ink" role="status" data-testid="flow-readonly-banner">
      <CircleHelp className="mt-0.5 h-[18px] w-[18px] shrink-0 text-brand-500" aria-hidden />
      <span>
        <span className="block font-semibold">{text}</span>
        <span className="block text-muted">You can still write in the quotation chat and ask for its return.</span>
      </span>
    </div>
  );
};
