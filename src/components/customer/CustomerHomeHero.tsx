import React from 'react';
import { Plus } from 'lucide-react';

type CustomerHomeHeroProps = {
  firstName: string;
  onNewInquiry?: () => void;
  creatingInquiry?: boolean;
  error?: string | null;
};

/** Slim page header: greeting on the left, the primary New Inquiry action on the right. */
export function CustomerHomeHero({ firstName, onNewInquiry, creatingInquiry = false, error = null }: CustomerHomeHeroProps) {
  const greeting = firstName ? `Welcome back, ${firstName}!` : 'Welcome back!';
  return (
    <section
      data-tour="customer-home-welcome"
      className="relative overflow-hidden bg-[#0050a2] text-white px-[26px] py-6"
    >
      <img
        src="/login-cables.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-[0.28]"
      />
      <div className="relative flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <span className="block text-[12px] tracking-[0.14em] text-[#ccdcec]">HOME</span>
          <h1 className="mt-1 text-[30px] font-normal uppercase leading-tight text-white">{greeting}</h1>
          <p className="mt-1.5 text-[15px] text-[#eef4fa]">Manage your inquiries, quotations and orders.</p>
        </div>
        {onNewInquiry && (
          <button
            type="button"
            onClick={onNewInquiry}
            disabled={creatingInquiry}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 border border-[#f05335] bg-[#f05335] px-4 text-[14px] font-bold text-black transition-colors hover:bg-[#f37058] focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-wait disabled:opacity-60"
          >
            <Plus className="h-4 w-4" strokeWidth={2.25} />
            {creatingInquiry ? 'Creating…' : 'New Inquiry'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="relative mt-3 border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
