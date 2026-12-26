import React from 'react';

/**
 * "Read only — owned by {department}" (R13-3, rule 9). The server decides who owns the quotation and sends the text;
 * the screen only shows it. Non-owners may still comment (R13-4); this banner never changes who owns it.
 */
export const ReadOnlyBanner: React.FC<{ text?: string | null }> = ({ text }) => {
  if (!text) return null;
  return (
    <div className="rounded-field border border-line bg-tint px-4 py-2.5 text-[14px] font-semibold text-ink" role="status" data-testid="flow-readonly-banner">
      {text}
    </div>
  );
};
