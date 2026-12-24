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
              <div className="px-[22px] pt-3.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#99b9da]">{group}</div>
            )}
            <Link
              to={item.path}
              onClick={onNavigate}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              data-nav-key={item.key}
              className={`group relative w-full flex items-center ${
                collapsed ? 'justify-center px-2' : 'justify-between px-[22px]'
              } py-2 text-[14px] transition-colors ${
                active ? 'bg-[#0050a2] text-white font-semibold shadow-[inset_4px_0_0_#f05335]' : 'text-white hover:bg-[#003d7c]'
              }`}
            >
              <div className="flex items-center gap-3 truncate">
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#99b9da] group-hover:text-white'}`} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </div>
              {!collapsed && badge && (
                <span className={`text-[11px] font-semibold px-1.5 py-0.5 tabular-nums ${active ? 'bg-white text-[#0050a2]' : 'bg-[#f05335] text-black'}`}>
                  {badge}
                </span>
              )}
            </Link>
          </div>
        );
      })}
    </>
  );
};
