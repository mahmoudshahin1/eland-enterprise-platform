import React from 'react';
import { useNavigate } from 'react-router-dom';
import { CUSTOMER_HOME_CATEGORY_TILES } from '../../app/customerPortalNav';
import { CUSTOMER_PRODUCTS_PATH, customerProductsPath } from '../../app/shellRoutes';
import { Card } from '../ui/Card';

export function CustomerHomeProductCategories() {
  const navigate = useNavigate();
  const openCatalog = (category?: string) => {
    navigate(category ? customerProductsPath(category) : CUSTOMER_PRODUCTS_PATH);
  };

  return (
    <Card
      title="Product Categories"
      action={
        <button type="button" onClick={() => openCatalog()} className="eq-link text-[13px]">
          View all
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {CUSTOMER_HOME_CATEGORY_TILES.map((category) => (
          <button
            key={category.id}
            type="button"
            onClick={() => openCatalog(category.catalogCategory || category.id)}
            className="flex min-w-0 flex-col overflow-hidden rounded-field border border-line bg-white text-start text-[13px] font-semibold text-ink transition-colors hover:border-brand-500"
          >
            {category.imageSrc && <img src={category.imageSrc} alt="" className="aspect-[16/9] w-full object-cover" />}
            <span className="w-full break-words px-3 py-2">{category.label}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}
