import React from 'react';
import { Eye } from 'lucide-react';
import { inquiryCardLead } from '../inquiry-quotation/inquiryCardLead';
import { Card, VersionLabel } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { InquiryStatusBadge, RowActions } from './CustomerInquiryListParts';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/** The customer inquiry register as cards (the toggle's second view). Split out of CustomerInquiryList.tsx. */
export function CustomerInquiryCards({ list }: { list: CustomerInquiryListState }) {
  const { rows, inquiryRows, selectedIds, toggleSelected, openInquiry, menuId, setMenuId, menuRef, runAction } = list;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
      {inquiryRows.map((row) => {
        const inquiry = rows.find((item) => item.id === row.id);
        // Item 9.1 / 9.2: the card leads with value, drums and length, in its stage tint.
        const lead = inquiry ? inquiryCardLead(inquiry) : null;
        return (
          <Card
            key={row.id}
            stage={lead?.stage}
            onClick={(event) => {
              // Item 9.4: the card opens the inquiry; its checkbox and buttons keep their own action.
              if (shouldOpenOnRowClick(event)) openInquiry(row.id);
            }}
            data-testid="inquiry-card"
            className="h-full cursor-pointer [&>div]:h-full"
          >
            <div className="h-full flex flex-col justify-between">
            <div>
              {/* Item 9.1: value, drums and length are the card's first line. */}
              <p className="text-[17px] font-semibold text-slate-900 tabular-nums mb-2" data-testid="inquiry-card-lead">
                {lead?.leadLine || row.quantityLabel}
              </p>
              <div className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(row.id)}
                    onChange={() => toggleSelected(row.id)}
                    aria-label={`Select ${row.inquiryNumber}`}
                    className="rounded-none border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <button
                    type="button"
                    className="font-mono font-bold text-sm text-brand-600 hover:text-brand-700 hover:underline"
                    onClick={() => openInquiry(row.id)}
                  >
                    {row.inquiryNumber}
                  </button>
                  <VersionLabel version={row.versionRow} />
                </div>
                <InquiryStatusBadge label={row.statusLabel} tone={row.statusTone} detail={row.statusDetail} />
              </div>
              <div className="space-y-1">
                {lead?.materialLine ? (
                  <p className="font-mono text-xs text-slate-700 truncate">{lead.materialLine}</p>
                ) : null}
                {lead?.descriptionLine ? (
                  <p className="text-xs text-slate-500 truncate" title={lead.descriptionLine}>
                    {lead.descriptionLine}
                  </p>
                ) : null}
                <p className="text-[11px] text-slate-400 pt-1">
                  Created {row.createdDate} · Updated {row.lastUpdated}
                </p>
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openInquiry(row.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-none text-xs font-semibold bg-brand-50 text-brand-700 hover:bg-brand-100 transition-colors"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>View</span>
                </button>
                {row.actions.includes('continue') && (
                  <button
                    type="button"
                    onClick={() => openInquiry(row.id)}
                    className="inline-flex items-center px-2.5 py-1.5 rounded-none text-xs font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    Continue
                  </button>
                )}
                {row.actions.includes('view_quotation') && (
                  <button
                    type="button"
                    onClick={() => openInquiry(row.id, 'quotation')}
                    className="inline-flex items-center px-2.5 py-1.5 rounded-none text-xs font-semibold border border-brand-200 text-brand-700 bg-brand-50/50 hover:bg-brand-50 transition-colors"
                  >
                    Quotation
                  </button>
                )}
              </div>
              <RowActions
                actions={row.actions}
                open={menuId === row.id}
                menuRef={menuId === row.id ? menuRef : undefined}
                onView={() => openInquiry(row.id)}
                onToggleMenu={() => setMenuId((id) => (id === row.id ? null : row.id))}
                onAction={(action) => runAction(action, row.id)}
              />
            </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
