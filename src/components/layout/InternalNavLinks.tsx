import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isInternalMenuItemActive, type InternalMenuIcon, type InternalMenuItem } from '../../app/internalNavMenu';
import { NavIcon, type NavIconName } from './navIcons';

const ICONS: Record<InternalMenuIcon, NavIconName> = {
  dashboard: 'home',
  company_overview: 'home',
  technical_office: 'cable',
  quotations: 'doc',
  customer_requests: 'inbox',
  new_quotation: 'plus',
  costing: 'coin',
  crm: 'team',
  customer_service: 'desk',
  sales_orders: 'cart',
  procurement: 'bag',
  planning: 'plan',
  order_release: 'release',
  logistics: 'truck',
  master_data: 'data',
  audit_trail: 'log',
  administration: 'team',
};

/** As in the design: section titles only on a long menu (an administrator's), and never one over Home. */
const GROUPED_FROM = 11;

/** The internal menu entries, grouped under their section titles (also shown beside the Costing navigation). */
export const InternalNavLinks: React.FC<{
  items: InternalMenuItem[];
  collapsed: boolean;
  badges?: Partial<Record<NonNullable<InternalMenuItem['badge']>, string | undefined>>;
  onNavigate: () => void;
  /** Overrides each entry's section title (the Costing navigation shows them under one "Main menu" title). */
  groupTitle?: string;
}> = ({ items, collapsed, badges = {}, onNavigate, groupTitle }) => {
  const location = useLocation();
  return (
    <>
      {items.map((item, idx) => {
        const icon: NavIconName = item.key === 'to_incoming' ? 'inbox' : ICONS[item.icon] || 'doc';
        const group = groupTitle ?? item.group;
        const showGroupHeader = !collapsed && (groupTitle !== undefined ? idx === 0 : items.length >= GROUPED_FROM && idx > 0 && items[idx - 1].group !== item.group);
        const active = isInternalMenuItemActive(item, location.pathname, location.search);
        const badge = item.badge ? badges[item.badge] : undefined;
        return (
          <div key={item.key}>
            {showGroupHeader && (
              <div className="eq-side-group">{group}</div>
            )}
            <Link
              to={item.path}
              onClick={onNavigate}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              data-nav-key={item.key}
              className="eq-side-item"
            >
              <NavIcon name={icon} />
              {!collapsed && <span className="eq-side-text">{item.label}</span>}
              {!collapsed && badge && <span className="eq-chip tabular-nums">{badge}</span>}
            </Link>
          </div>
        );
      })}
    </>
  );
};
