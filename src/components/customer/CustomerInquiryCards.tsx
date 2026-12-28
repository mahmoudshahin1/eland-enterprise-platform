import React from 'react';
import { Eye } from 'lucide-react';
import { inquiryCardLead } from '../inquiry-quotation/inquiryCardLead';
import { CableFace } from '../ui/art3d/CableFace';
import { Button, Card, VersionLabel } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { InquiryStatusBadge, RowActions } from './CustomerInquiryListParts';
import { customerRowTone } from './customerInquiryListPresentation';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/** The customer inquiry register as cards (the toggle's second view). Split out of CustomerInquiryList.tsx. */
export function CustomerInquiryCards({ list }: { list: CustomerInquiryListState }) {
  const { rows, inquiryRows, selectedIds, toggleSelected, openInquiry, menuId, setMenuId, menuRef, runAction } = list;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {inquiryRows.map((row) => {
        const inquiry = rows.find((item) => item.id === row.id);
        // Item 9.1: the card leads with value, drums and length.
        const lead = inquiry ? inquiryCardLead(inquiry) : null;
        return (
          <Card
            key={row.id}
            onClick={(event) => {
              // Item 9.4: the card opens the inquiry; its checkbox and buttons keep their own action.
              if (shouldOpenOnRowClick(event)) openInquiry(row.id);
            }}
            data-testid="inquiry-card"
            data-tone={customerRowTone(row.statusTone)}
            className="eq-row h-full min-w-0 cursor-pointer !border-s-[3px] !border-s-[var(--row-colour)] !p-0 [&>div]:flex [&>div]:h-full [&>div]:flex-col [&>div]:gap-3"
          >
            {/* As the final design: the first cable drawn, the number, then value, drums and length. */}
            <CableFace description={inquiry?.lines?.[0]?.cableDescription || ''} size={52} />
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedIds.has(row.id)}
                  onChange={() => toggleSelected(row.id)}
                  aria-label={`Select ${row.inquiryNumber}`}
                />
                <button type="button" className="eq-row-no text-[15px] hover:underline" onClick={() => openInquiry(row.id)}>
                  {row.inquiryNumber}
                </button>
                <VersionLabel className="!font-sans" version={row.versionRow} />
              </div>
              <InquiryStatusBadge label={row.statusLabel} tone={row.statusTone} detail={row.statusDetail} />
            </div>
            <p className="text-[17px] font-semibold tabular-nums text-ink" data-testid="inquiry-card-lead">
              {lead?.leadLine || row.quantityLabel}
            </p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
              <dt className="text-muted">Project</dt>
              <dd className="break-words font-semibold text-ink">{row.projectName}</dd>
              {lead?.materialLine || lead?.descriptionLine ? (
                <>
                  <dt className="text-muted">Cables</dt>
                  <dd className="min-w-0 break-words text-ink">
                    {lead.materialLine ? <span className="block">{lead.materialLine}</span> : null}
                    {lead.descriptionLine ? <span className="block text-muted">{lead.descriptionLine}</span> : null}
                  </dd>
                </>
              ) : null}
              <dt className="text-muted">Dates</dt>
              <dd className="text-ink">
                Created {row.createdDate} · Updated {row.lastUpdated}
              </dd>
            </dl>
            <div className="mt-auto flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="secondary" size="sm" leadingIcon={Eye} onClick={() => openInquiry(row.id)}>
                  View
                </Button>
                {row.actions.includes('continue') && (
                  <Button variant="secondary" size="sm" onClick={() => openInquiry(row.id)}>
                    Continue
                  </Button>
                )}
                {row.actions.includes('view_quotation') && (
                  <Button variant="secondary" size="sm" onClick={() => openInquiry(row.id, 'quotation')}>
                    Quotation
                  </Button>
                )}
              </div>
              <RowActions
                actions={row.actions}
                hideView
                open={menuId === row.id}
                menuRef={menuId === row.id ? menuRef : undefined}
                onView={() => openInquiry(row.id)}
                onToggleMenu={() => setMenuId((id) => (id === row.id ? null : row.id))}
                onAction={(action) => runAction(action, row.id)}
              />
            </div>
          </Card>
        );
      })}
    </div>
  );
}
