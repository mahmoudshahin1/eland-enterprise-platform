import React from 'react';
import { FileCheck, FolderOpen, PackageCheck, Truck } from 'lucide-react';
import type { CustomerPortalTab, SalesOrderStatus } from '../../types';
import { CustomerStats } from './CustomerStats';

export type CustomerHomeKpiValues = {
  totalInquiries: number;
  /** Issued offers not answered yet (the list behind the "offer is ready" card); null when it cannot be read. */
  quotations: number | null;
  openOrders: number;
  deliveredOrders: number;
};

type CustomerHomeKpisProps = {
  values: CustomerHomeKpiValues;
  loading?: boolean;
  onNavigateTab: (tab: CustomerPortalTab, options?: { status?: string; orderStatus?: SalesOrderStatus }) => void;
};

/** The four key figures of the customer home; each one opens its list. */
export function CustomerHomeKpis({ values, loading, onNavigateTab }: CustomerHomeKpisProps) {
  const figure = (value: number | null) => (loading || value === null ? '—' : value);
  return (
    <CustomerStats
      label="Key figures"
      stats={[
        { id: 'inquiries', label: 'Total Inquiries', value: figure(values.totalInquiries), icon: FolderOpen, note: 'All inquiries', onClick: () => onNavigateTab('price_estimation') },
        { id: 'quotations', label: 'Quotations', value: figure(values.quotations), icon: FileCheck, tone: 'copper', note: 'Waiting for your decision', onClick: () => onNavigateTab('price_estimation', { status: 'QUOTED' }) },
        { id: 'open', label: 'Open Orders', value: figure(values.openOrders), icon: PackageCheck, tone: 'honey', note: 'In production or awaiting dispatch', onClick: () => onNavigateTab('sales_orders', { orderStatus: 'Open' }) },
        { id: 'delivered', label: 'Delivered Orders', value: figure(values.deliveredOrders), icon: Truck, tone: 'done', note: 'Completed deliveries', onClick: () => onNavigateTab('sales_orders', { orderStatus: 'Open' }) },
      ]}
    />
  );
}
