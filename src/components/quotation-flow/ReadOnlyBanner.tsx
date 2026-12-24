import React from 'react';

/**
 * "Read only — owned by {department}" (R13-3, rule 9). The server decides who owns the quotation and sends the text;
 * the screen only shows it. Non-owners may still comment (R13-4); this banner never changes who owns it.
 */
export const ReadOnlyBanner: React.FC<{ text?: string | null }> = ({ text }) => {
  if (!text) return null;
  return (
    <div className="border border-[#ccdcec] bg-[#f3f7fb] px-3 py-2 text-[13px] font-semibold text-[#002f60]" role="status" data-testid="flow-readonly-banner">
      {text}
    </div>
  );
};
