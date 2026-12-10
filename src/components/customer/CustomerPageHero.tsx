import React from 'react';
import { Link } from 'react-router-dom';

/**
 * Kept for call sites that still pass a photo; the redesigned header no longer shows a photo strip.
 * (Energya Quotation redesign: flat header card, uppercase Electric Blue title, actions on the right.)
 */
export const CUSTOMER_PAGE_HERO_IMAGE = '/login-cables.jpg';

export type CustomerPageHeroCrumb = {
  label: string;
  to?: string;
};

export type CustomerPageHeroProps = {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  breadcrumbs?: CustomerPageHeroCrumb[];
  titleAccessory?: React.ReactNode;
  actions?: React.ReactNode;
  /** @deprecated The redesigned header has no photo. Accepted for API compatibility. */
  photoSrc?: string;
};

/**
 * Shared customer-portal page header (redesign "PortalCatalog" header card):
 * breadcrumb, uppercase title in Electric Blue, one line of guidance, page actions on the right.
 */
export function CustomerPageHero({ title, subtitle, breadcrumbs, titleAccessory, actions }: CustomerPageHeroProps) {
  const hasCrumbs = Boolean(breadcrumbs && breadcrumbs.length > 0);

  return (
    <section className="bg-white border border-[#ccdcec] px-[22px] py-[18px] flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-1">
        {hasCrumbs ? (
          <nav className="flex flex-wrap items-center gap-1 text-[12px] text-[#3373b5]" aria-label="Breadcrumb">
            {breadcrumbs!.map((crumb, index) => (
              <React.Fragment key={`${crumb.label}-${index}`}>
                {index > 0 ? <span aria-hidden>/</span> : null}
                {crumb.to ? (
                  <Link to={crumb.to} className="text-[#0050a2] hover:text-[#3373b5]">
                    {crumb.label}
                  </Link>
                ) : (
                  <span>{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        ) : null}
        <div className={`${hasCrumbs ? 'mt-1' : ''} flex flex-wrap items-center gap-2.5 min-w-0`}>
          <h1 className="m-0 text-[30px] leading-tight font-normal uppercase text-[#0050a2]">{title}</h1>
          {titleAccessory}
        </div>
        {subtitle ? <p className="mt-1.5 text-[15px] text-black max-w-3xl leading-relaxed">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </section>
  );
}
