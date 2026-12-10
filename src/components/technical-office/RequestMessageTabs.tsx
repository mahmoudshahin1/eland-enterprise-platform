import React, { useState } from 'react';
import { CustomerMessagesPanel } from './CustomerMessagesPanel';

type Tab = 'internal' | 'customer';

/**
 * Two separate threads on a request: internal staff comments (unchanged, passed as children) and the customer
 * messages. Leaders only: callers render this component only for users allowed to answer the customer.
 */
export const RequestMessageTabs: React.FC<{ requestId: string; token: string | null; children: React.ReactNode }> = ({ requestId, token, children }) => {
  const [tab, setTab] = useState<Tab>('internal');
  const button = (id: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold ${
        tab === id ? 'border-accent-500 text-brand-500 font-bold' : 'border-transparent text-slate-500 hover:text-slate-800'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="space-y-2">
      <div role="tablist" className="flex border-b border-slate-200">
        {button('internal', 'Internal comments')}
        {button('customer', 'Customer messages')}
      </div>
      {tab === 'internal' ? children : <CustomerMessagesPanel requestId={requestId} token={token} />}
    </div>
  );
};
