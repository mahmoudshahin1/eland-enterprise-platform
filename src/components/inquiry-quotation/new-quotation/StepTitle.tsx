import React from 'react';

/** A card title of New Quotation with its number in front: "1 Customer and request". */
export const StepTitle: React.FC<{ no: number; children: React.ReactNode }> = ({ no, children }) => (
  <span className="flex items-center gap-2.5">
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-tint text-[13px] font-semibold text-brand-500" aria-hidden>
      {no}
    </span>
    {children}
  </span>
);
