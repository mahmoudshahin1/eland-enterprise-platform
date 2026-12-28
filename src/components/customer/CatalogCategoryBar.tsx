import React from 'react';
import { CUSTOMER_CATALOG_CATEGORY_META } from '../../domain/customerCableCatalog';

/** Category pictures above the catalogue: all cables, then the six families. The open one shows its number of cables. */
export function CatalogCategoryBar({
  active,
  total,
  onPick,
}: {
  active: string | null;
  total: number;
  onPick: (category: string) => void;
}) {
  const cards: Array<{ id: string; title: string; img?: string }> = [
    { id: '', title: 'All cables', img: '/customer-home/hero-drums.jpg' },
    ...(Object.values(CUSTOMER_CATALOG_CATEGORY_META) as Array<{ id: string; title: string; imageSrc?: string }>).map(
      (m) => ({ id: m.id, title: m.title, img: m.imageSrc })
    ),
  ];
  return (
    <section aria-label="Categories" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-7">
      {cards.map((card) => {
        const on = (active || '') === card.id;
        return (
          <button
            key={card.id || 'all'}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(card.id)}
            className={`eq-panel flex min-w-0 items-center gap-2.5 p-2 text-start hover:border-brand-500 xl:flex-col xl:justify-start xl:text-center ${on ? '!border-brand-500 !bg-tint' : ''}`}
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-field bg-white xl:h-16 xl:w-full">
              {card.img ? <img src={card.img} alt="" className="h-full w-full object-cover" /> : null}
            </span>
            <span className="min-w-0">
              <span className={`block break-words text-[13px] font-semibold leading-tight ${on ? 'text-brand-500' : 'text-ink'}`}>{card.title}</span>
              {on ? <span className="eq-muted block tabular-nums">{total.toLocaleString()} cables</span> : null}
            </span>
          </button>
        );
      })}
    </section>
  );
}
