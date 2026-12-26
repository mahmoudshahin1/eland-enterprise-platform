import React from 'react';
import type { CustomerCatalogProduct } from '../../domain/customerCableCatalog';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { Button, Card, Select } from '../ui';

interface CatalogCartProps {
  cart: CustomerCatalogProduct[];
  busy: boolean;
  openInquiries: CommercialInquiryDto[];
  selectedInquiryId: string;
  onSelectInquiry: (id: string) => void;
  onAddToOpen: () => void;
  onCreate: () => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onClone: (index: number) => void;
  onRemove: (index: number) => void;
}

/** The cables collected so far, in the order they will have in the inquiry. */
export function CatalogCart({
  cart,
  busy,
  openInquiries,
  selectedInquiryId,
  onSelectInquiry,
  onAddToOpen,
  onCreate,
  onMove,
  onClone,
  onRemove,
}: CatalogCartProps) {
  return (
    <Card
      title={`Cable cart (${cart.length})`}
      action={
        <Button disabled={busy} onClick={onCreate}>
          {busy ? 'Working…' : 'Create inquiry from cart'}
        </Button>
      }
      data-testid="products-cart"
    >
      {openInquiries.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <label className="eq-label w-full sm:w-64">
            Open inquiry
            <Select value={selectedInquiryId} onChange={(e) => onSelectInquiry(e.target.value)}>
              {openInquiries.map((inq) => (
                <option key={inq.id} value={inq.id}>
                  {inq.inquiryNumber}
                </option>
              ))}
            </Select>
          </label>
          <Button variant="secondary" disabled={busy || !selectedInquiryId} onClick={onAddToOpen}>
            Add to open inquiry
          </Button>
        </div>
      ) : null}
      <ol className="divide-y divide-line">
        {cart.map((item, index) => (
          <li key={`${item.materialNumber}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="min-w-0 flex-1 basis-60 text-[14px]">
              <b className="font-semibold text-ink">
                {index + 1}. {item.materialNumber}
              </b>
              <span className="block break-words text-[13px] text-muted">{item.description}</span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              <Button variant="tertiary" size="sm" aria-label="Move up" disabled={index === 0} onClick={() => onMove(index, -1)}>
                ↑
              </Button>
              <Button variant="tertiary" size="sm" aria-label="Move down" disabled={index === cart.length - 1} onClick={() => onMove(index, 1)}>
                ↓
              </Button>
              <Button variant="secondary" size="sm" onClick={() => onClone(index)}>
                Clone
              </Button>
              <Button variant="tertiary" size="sm" className="!text-error-600" onClick={() => onRemove(index)}>
                Remove
              </Button>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
