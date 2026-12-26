import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  ClipboardCheck,
  Coins,
  Cpu,
  DollarSign,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  History,
  Inbox,
  LayoutGrid,
  LifeBuoy,
  PackageCheck,
  ShoppingCart,
  Truck,
  Users,
  Warehouse,
} from 'lucide-react';
import { isInternalMenuItemActive, type InternalMenuIcon, type InternalMenuItem } from '../../app/internalNavMenu';

const ICONS: Record<InternalMenuIcon, React.ElementType> = {
  dashboard: BarChart3,
  company_overview: Building2,
  technical_office: Cpu,
  quotations: FileSpreadsheet,
  customer_requests: Inbox,
  new_quotation: FilePlus2,
  costing: DollarSign,
  crm: Users,
  customer_service: LifeBuoy,
  sales_orders: ShoppingCart,
  procurement: Warehouse,
  planning: ClipboardCheck,
  order_release: PackageCheck,
  logistics: Truck,
  master_data: FileUp,
  audit_trail: History,
  administration: Users,
  v2: LayoutGrid,
};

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
        const Icon = ICONS[item.icon] || Coins;
        const group = groupTitle ?? item.group;
        const showGroupHeader = !collapsed && (idx === 0 || (groupTitle === undefined && items[idx - 1].group !== item.group));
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
              <Icon />
              {!collapsed && <span className="eq-side-text">{item.label}</span>}
              {!collapsed && badge && <span className="eq-chip tabular-nums">{badge}</span>}
            </Link>
          </div>
        );
      })}
    </>
  );
};
