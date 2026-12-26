import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { customerPathForTab } from '../../app/shellRoutes';
import { customerOfferReference } from '../../domain/quotationDraftNumber';
import type { V2QuotationDto } from '../../services/v2QuotationApiService';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { Button, Card, Drawer } from '../ui';
import { SupportChatPanel } from './SupportChatPanel';

const row = 'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-line py-2 first:border-t-0 first:pt-0';

export interface SideFact {
  label: string;
  value: React.ReactNode;
}

const Facts: React.FC<{ facts: SideFact[] }> = ({ facts }) => (
  <dl className="text-[14px]">
    {facts.map((fact) => (
      <div key={fact.label} className={row}>
        <dt className="text-muted">{fact.label}</dt>
        <dd className="min-w-0 break-words text-end font-semibold tabular-nums text-ink">{fact.value}</dd>
      </div>
    ))}
  </dl>
);

/**
 * The offer that waits for the customer: what it costs and, right under it, everything they can do with it (Accept,
 * Request Clarification, Decline and the two files). The actions are the offer decision's own
 * (customerOfferDecisionActions) and stand here only. A figure the page may not show is left out.
 */
export const OfferPriceCard: React.FC<{
  /** The issued offer that waits, or null: nothing is shown then. */
  quotation: V2QuotationDto | null;
  productsLabel: string | null;
  freightLabel: string | null;
  grandTotalLabel: string | null;
  caption?: string | null;
  actions: ActionBarAction[];
  error?: string | null;
  className?: string;
}> = ({ quotation, productsLabel, freightLabel, grandTotalLabel, caption, actions, error, className = '' }) => {
  if (!quotation) return null;
  const validity = quotation.validUntil ? new Date(quotation.validUntil) : null;
  const facts: SideFact[] = [
    ...(productsLabel ? [{ label: 'Products', value: productsLabel }] : []),
    ...(freightLabel ? [{ label: 'Freight', value: freightLabel }] : []),
    { label: 'Offer', value: customerOfferReference(quotation) },
    { label: 'Valid until', value: validity ? validity.toLocaleDateString() : '—' },
  ];
  return (
    <section aria-label="Your offer" data-testid="offer-price-card" className={`eq-panel overflow-hidden ${className}`}>
      <div className="eq-panel-pad">
        <h2 className="eq-h2">Your offer</h2>
        {grandTotalLabel && <p className="mt-1 break-words text-[26px] font-semibold leading-tight tabular-nums text-ink">{grandTotalLabel}</p>}
        {caption && <p className="text-[13px] text-muted">{caption}</p>}
        <div className="mt-3">
          <Facts facts={facts} />
        </div>
      </div>
      <ActionBar title="Your decision" testId="offer-price-actions" sticky={false} actions={actions} error={error} />
    </section>
  );
};

/** The few facts that identify the inquiry, beside whichever tab is open. */
export const InquirySummaryCard: React.FC<{ facts: SideFact[] }> = ({ facts }) => (
  <Card title="Inquiry summary" data-testid="inquiry-summary-card">
    <Facts facts={facts} />
  </Card>
);

/** Who to ask: both buttons open the support chat of Help & Support here, each on its own side of it. */
export const AssistanceCard: React.FC = () => {
  const navigate = useNavigate();
  const [chat, setChat] = useState<'ENGINEER' | 'AI_ASSISTANT' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const support = customerPathForTab('support');
  const open = (side: 'ENGINEER' | 'AI_ASSISTANT') => {
    setError(null);
    setChat(side);
  };
  const leave = (search: string) => {
    setChat(null);
    navigate(`${support}?${search}`);
  };
  return (
    <>
      <Card title="Need assistance?" data-testid="inquiry-assistance">
        <p className="text-[14px] text-muted">Ask a Technical Office engineer about your cables, or use the support chat for general questions.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => open('ENGINEER')}>
            Talk to an engineer
          </Button>
          <Button variant="secondary" onClick={() => open('AI_ASSISTANT')}>
            Support chat
          </Button>
        </div>
      </Card>
      <Drawer open={chat !== null} onClose={() => setChat(null)} title="Support">
        {error && (
          <p role="alert" className="text-[14px] text-error-600">
            {error}
          </p>
        )}
        {chat && (
          <SupportChatPanel
            compact
            initialChannel={chat}
            onNewCase={() => leave('new=1')}
            onOpenCase={(id) => leave(`case=${encodeURIComponent(id)}`)}
            onError={setError}
          />
        )}
      </Drawer>
    </>
  );
};
