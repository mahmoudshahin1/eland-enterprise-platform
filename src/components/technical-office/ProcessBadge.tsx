import React from 'react';

/** VIP / Standard marker of a request (an em dash for requests created before the process snapshot). */
export const ProcessBadge: React.FC<{ processCode: string | null | undefined }> = ({ processCode }) => {
  if (processCode === 'VIP_FAST_TRACK') {
    return (
      <span className="inline-flex h-5 items-center rounded-none border border-amber-300 bg-amber-50 px-1.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
        VIP
      </span>
    );
  }
  if (processCode === 'STANDARD_WORKFLOW') {
    return (
      <span className="inline-flex h-5 items-center rounded-none border border-slate-300 bg-white px-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-700">
        Standard
      </span>
    );
  }
  return <span className="text-[11px] text-slate-400">—</span>;
};
