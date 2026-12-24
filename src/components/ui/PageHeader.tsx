import React from 'react';

/**
 * Design-system PageHeader — breadcrumb + title + optional description and
 * right-aligned actions, matching the interior page headers in the UI Kit.
 */
export interface Breadcrumb {
  label: string;
  onClick?: () => void;
}

export interface PageHeaderProps {
  title: React.ReactNode;
  breadcrumbs?: Breadcrumb[];
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  /** How the title block and the actions line up vertically (default: their bottoms). */
  align?: 'end' | 'center';
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  breadcrumbs,
  description,
  actions,
  className = '',
  align = 'end',
}) => (
  <div
    className={`eq-panel eq-panel-in px-[22px] py-[18px] flex flex-wrap ${align === 'center' ? 'items-center' : 'items-end'} justify-between gap-3 ${/\bmb-/.test(className) ? '' : 'mb-4'} ${className}`}
  >
    <div className="min-w-0">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="flex items-center gap-1 text-[12px] text-[#3373b5]" aria-label="Breadcrumb">
          {breadcrumbs.map((crumb, i) => (
            <span key={crumb.label} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden>/</span>}
              {crumb.onClick ? (
                <button type="button" onClick={crumb.onClick} className="text-[#0050a2] hover:text-[#3373b5]">
                  {crumb.label}
                </button>
              ) : (
                <span>{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <h1 className="eq-h1 mt-1">{title}</h1>
      {description && <p className="text-[15px] text-black mt-1.5">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
