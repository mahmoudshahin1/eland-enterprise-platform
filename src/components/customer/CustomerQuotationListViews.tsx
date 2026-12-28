import React from 'react';
import { Eye } from 'lucide-react';
import { Badge, Button, Table, TBody, Td, Th, THead, Tr, VersionLabel } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { IconButton } from './CustomerInquiryListParts';
import { customerRowTone } from './customerInquiryListPresentation';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/** The customer quotation register as cards. Split out of CustomerInquiryList.tsx. */
export function CustomerQuotationCards({ list }: { list: CustomerInquiryListState }) {
  const { quotationRows, selectedIds, toggleSelected, openInquiry } = list;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {quotationRows.map((row) => (
        <article
          key={row.id}
          className="eq-row flex min-w-0 flex-col gap-3 !p-4"
          data-tone={customerRowTone(row.statusTone)}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <input
                type="checkbox"
                checked={selectedIds.has(row.id)}
                onChange={() => toggleSelected(row.id)}
                aria-label={`Select ${row.quotationNumber}`}
              />
              <button
                type="button"
                className="eq-row-no text-[15px] hover:underline"
                title={`Open ${row.quotationNumber}`}
                onClick={() => openInquiry(row.inquiryId, 'quotation')}
              >
                {row.quotationNumber}
              </button>
              <VersionLabel className="!font-sans" version={row.versionRow} />
            </div>
            <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
          </div>
          <p className="text-[19px] font-bold tabular-nums text-ink">{row.totalLabel}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted">Project</dt>
            <dd className="break-words font-semibold text-ink">{row.projectName}</dd>
            <dt className="text-muted">Inquiry</dt>
            <dd>
              <button type="button" className="eq-link" title={`Open ${row.inquiryNumber}`} onClick={() => openInquiry(row.inquiryId)}>
                {row.inquiryNumber}
              </button>
            </dd>
            <dt className="text-muted">Issued</dt>
            <dd>{row.issuedDate}</dd>
            <dt className="text-muted">Valid until</dt>
            <dd>{row.validUntil}</dd>
          </dl>
          <div className="mt-auto">
            <Button variant="secondary" size="sm" leadingIcon={Eye} onClick={() => openInquiry(row.inquiryId, 'quotation')}>
              View Quotation
            </Button>
          </div>
        </article>
      ))}
    </div>
  );
}

/** The customer quotation register as a table (the default view). Split out of CustomerInquiryList.tsx. */
export function CustomerQuotationTable({ list }: { list: CustomerInquiryListState }) {
  const { quotationRows, selectedIds, setSelectedIds, toggleSelected, allSelected, visibleIds, openInquiry } = list;
  return (
    <Table raised minWidth={940}>
        <THead>
          <tr>
            <Th className="w-10">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => {
                  if (allSelected) setSelectedIds(new Set());
                  else setSelectedIds(new Set(visibleIds));
                }}
                aria-label="Select all quotations on this page"
              />
            </Th>
            <Th>Quotation No.</Th>
            <Th>Inquiry No.</Th>
            <Th>Project</Th>
            <Th>Issued</Th>
            <Th>Valid Until</Th>
            <Th numeric>Total</Th>
            <Th>Status</Th>
            <Th numeric>Actions</Th>
          </tr>
        </THead>
        <TBody>
          {quotationRows.map((row) => (
            <Tr
              key={row.id}
              tone={customerRowTone(row.statusTone)}
              data-testid="customer-quotation-row"
              tabIndex={0}
              // Phase 6: a click anywhere on the row opens the quotation.
              onClick={(event) => {
                if (shouldOpenOnRowClick(event)) openInquiry(row.inquiryId, 'quotation');
              }}
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && event.key === 'Enter') openInquiry(row.inquiryId, 'quotation');
              }}
              className="cursor-pointer"
            >
              <Td>
                <input
                  type="checkbox"
                  checked={selectedIds.has(row.id)}
                  onChange={() => toggleSelected(row.id)}
                  aria-label={`Select ${row.quotationNumber}`}
                />
              </Td>
              <Td className="whitespace-nowrap">
                {/* Item 3: the number is the primary link into that quotation's inquiry. */}
                <button
                  type="button"
                  className="eq-row-no hover:underline"
                  title={`Open ${row.quotationNumber}`}
                  onClick={() => openInquiry(row.inquiryId, 'quotation')}
                >
                  {row.quotationNumber}
                </button>
                <VersionLabel version={row.versionRow} className="ms-1.5 !font-sans" />
              </Td>
              <Td>
                <button
                  type="button"
                  className="eq-link"
                  title={`Open ${row.inquiryNumber}`}
                  onClick={() => openInquiry(row.inquiryId)}
                >
                  {row.inquiryNumber}
                </button>
              </Td>
              <Td className="break-words">{row.projectName}</Td>
              <Td className="whitespace-nowrap">{row.issuedDate}</Td>
              <Td className="whitespace-nowrap">{row.validUntil}</Td>
              <Td numeric className="whitespace-nowrap font-semibold">{row.totalLabel}</Td>
              <Td>
                <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
              </Td>
              <Td>
                <div className="flex justify-end gap-1">
                  <IconButton label="View quotation" onClick={() => openInquiry(row.inquiryId, 'quotation')}>
                    <Eye className="h-4 w-4" />
                  </IconButton>
                </div>
              </Td>
            </Tr>
          ))}
        </TBody>
    </Table>
  );
}
