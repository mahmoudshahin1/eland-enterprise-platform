import React from 'react';
import { useNavigate } from 'react-router-dom';
import { CUSTOMER_HOME_CATEGORY_TILES } from '../../app/customerPortalNav';
import { CUSTOMER_PRODUCTS_PATH, customerProductsPath } from '../../app/shellRoutes';

export function CustomerHomeProductCategories() {
  const navigate = useNavigate();
  const openCatalog = (category?: string) => {
    navigate(category ? customerProductsPath(category) : CUSTOMER_PRODUCTS_PATH);
  };

  return (
    <section className="bg-white border border-line p-4 flex flex-col gap-2.5 h-full min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h2 className="eq-h2">Product Categories</h2>
        <button
          type="button"
          onClick={() => openCatalog()}
          className="text-[13px] text-brand-500 hover:text-muted"
        >
          View all
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 flex-1">
        {CUSTOMER_HOME_CATEGORY_TILES.map((category) => (
          <button
            key={category.id}
            type="button"
            onClick={() => openCatalog(category.catalogCategory || category.id)}
            className="flex flex-col items-center gap-2 border border-line bg-white p-2 text-center text-[13px] text-ink transition-colors hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            {category.imageSrc && (
              <img src={category.imageSrc} alt="" className="aspect-[4/3] w-full object-cover" />
            )}
            <span className="truncate w-full">{category.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
