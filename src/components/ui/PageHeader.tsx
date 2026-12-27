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
    className={`flex flex-wrap ${align === 'center' ? 'items-center' : 'items-end'} justify-between gap-3 ${/\bmb-/.test(className) ? '' : 'mb-4'} ${className.replace(/(^|\s)mb-0(?=\s|$)/, '')}`}
  >
    <div className="min-w-0">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="eq-crumbs" aria-label="Breadcrumb">
          {breadcrumbs.map((crumb, i) => (
            <span key={crumb.label} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden>/</span>}
              {crumb.onClick ? (
                <button type="button" onClick={crumb.onClick}>
                  {crumb.label}
                </button>
              ) : (
                <span>{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <h1 className="eq-h1">{title}</h1>
      {description && <p className="mt-1 text-[15px] text-muted">{description}</p>}
    </div>
    {actions && <div className="eq-head-actions flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
