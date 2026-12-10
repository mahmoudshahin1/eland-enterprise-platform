import React from 'react';
import { FileCheck, FolderOpen, PackageCheck, Truck } from 'lucide-react';
import type { CustomerPortalTab, SalesOrderStatus } from '../../types';

export type CustomerHomeKpiValues = {
  totalInquiries: number;
  quotations: number;
  openOrders: number;
  deliveredOrders: number;
};

type CustomerHomeKpisProps = {
  values: CustomerHomeKpiValues;
  loading?: boolean;
  onNavigateTab: (tab: CustomerPortalTab, options?: { status?: string; orderStatus?: SalesOrderStatus }) => void;
};

type Tile = {
  id: string;
  label: string;
  value: number;
  icon: React.ElementType;
  hint: string;
  accent: string;
  open: () => void;
};

/** Slim horizontal KPI strip: four compact, clickable tiles in one row. */
export function CustomerHomeKpis({ values, loading, onNavigateTab }: CustomerHomeKpisProps) {
  const tiles: Tile[] = [
    { id: 'inquiries', label: 'Total Inquiries', value: values.totalInquiries, icon: FolderOpen, hint: 'All inquiries', accent: '#0050a2', open: () => onNavigateTab('price_estimation') },
    { id: 'quotations', label: 'Quotations', value: values.quotations, icon: FileCheck, hint: 'Waiting for your decision', accent: '#f05335', open: () => onNavigateTab('price_estimation', { status: 'QUOTED' }) },
    { id: 'open', label: 'Open Orders', value: values.openOrders, icon: PackageCheck, hint: 'In production or awaiting dispatch', accent: '#3373b5', open: () => onNavigateTab('sales_orders', { orderStatus: 'Open' }) },
    { id: 'delivered', label: 'Delivered Orders', value: values.deliveredOrders, icon: Truck, hint: 'Completed deliveries', accent: '#1e8e3e', open: () => onNavigateTab('sales_orders', { orderStatus: 'Open' }) },
  ];
  return (
    <section aria-label="Key figures" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {tiles.map((tile) => (
        <button
          key={tile.id}
          type="button"
          onClick={tile.open}
          style={{ borderTopColor: tile.accent }}
          className="flex flex-col gap-1 border border-[#ccdcec] border-t-4 bg-white p-4 text-start transition-colors hover:bg-[#eef4fa] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0050a2]"
        >
          <span className="text-[12px] text-[#3373b5] truncate">{tile.label}</span>
          <span className="text-[30px] leading-tight text-black tabular-nums">{loading ? '—' : tile.value}</span>
          <span className="text-[12px] text-black truncate">{tile.hint}</span>
        </button>
      ))}
    </section>
  );
}
