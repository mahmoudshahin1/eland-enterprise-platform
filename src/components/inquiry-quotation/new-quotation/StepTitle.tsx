import React from 'react';

/** A card title of New Quotation with its number in front: "1 Customer and request". */
export const StepTitle: React.FC<{ no: number; children: React.ReactNode }> = ({ no, children }) => (
  <span className="flex items-center gap-2.5">
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-field bg-brand-500 text-[14px] font-bold text-white" aria-hidden>
      {no}
    </span>
    {children}
  </span>
);
