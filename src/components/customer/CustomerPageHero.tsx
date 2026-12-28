import React from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '../ui/PageHeader';

/** Kept for call sites that still pass a photo; the header shows none. */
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
  /** @deprecated The header has no photo. Accepted for API compatibility. */
  photoSrc?: string;
};

/** Page header of the customer pages: the shared PageHeader, with breadcrumbs that take a path. */
export function CustomerPageHero({ title, subtitle, breadcrumbs, titleAccessory, actions }: CustomerPageHeroProps) {
  const navigate = useNavigate();
  return (
    <PageHeader
      // The buttons stay at the side of the title: the words beside them wrap instead.
      className="mb-0 [&>div:first-child]:flex-1 [&>div:first-child]:basis-[28rem]"
      breadcrumbs={breadcrumbs?.map(({ label, to }) => ({ label, onClick: to ? () => navigate(to) : undefined }))}
      title={
        titleAccessory ? (
          <span className="flex flex-wrap items-center gap-2.5">
            {title}
            {titleAccessory}
          </span>
        ) : (
          title
        )
      }
      description={subtitle}
      actions={actions}
    />
  );
}
