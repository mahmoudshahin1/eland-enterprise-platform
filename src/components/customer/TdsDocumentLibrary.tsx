import React, { useState } from 'react';
import { FileText, Search } from 'lucide-react';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { CustomerPageHero } from './CustomerPageHero';
import { TdsViewerModal } from '../tds/TdsViewer';

/**
 * Technical Data Sheets are generated from Cable Master for the cable you ask for (PDF via the browser's
 * Print / Save as PDF). Only cables visible to your account can be opened.
 */
export const TdsDocumentLibrary: React.FC = () => {
  const [code, setCode] = useState('');
  const [openFor, setOpenFor] = useState<string | null>(null);
  const trimmed = code.trim();

  return (
    <div className="space-y-6">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Documents' }]}
        title="Technical offer & Documents"
        subtitle="Open the Technical Data Sheet of a cable and save it as PDF."
      />

      <div className="space-y-4 rounded-panel border border-slate-200 bg-white p-6">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed) setOpenFor(trimmed);
          }}
        >
          <label className="relative block max-w-md flex-1 text-xs font-semibold text-slate-700">
            Cable code (material number)
            <Search className="absolute bottom-2.5 left-3 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="e.g. 10009491"
              className="mt-1 w-full rounded-field border border-slate-300 bg-slate-50 py-2 pl-9 pr-4 font-mono text-xs text-slate-900 outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={!trimmed}
            className="inline-flex items-center justify-center gap-1.5 rounded-btn bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow transition-all hover:bg-blue-700 disabled:opacity-50"
          >
            <FileText className="h-4 w-4" />
            View / Download TDS (PDF)
          </button>
        </form>
        <p className="text-[11px] text-slate-500">
          The sheet is a product document: it carries the cable&apos;s construction, electrical and packing data and is marked DRAFT until the
          Technical Office has approved the cable. It does not contain any customer name or logo.
        </p>
      </div>

      <TdsViewerModal isOpen={Boolean(openFor)} materialNumber={openFor} onClose={() => setOpenFor(null)} />
    </div>
  );
};
