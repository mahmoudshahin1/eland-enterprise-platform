import type { CustomerOrderTrackingRow } from '../../services/customerPortalApiService';

export type CustomerOrdersTab = 'orders' | 'prod' | 'ship' | 'stmt';

/** The five steps a customer sees after acceptance (canvas "Live order & production journey"). */
export const RELEASE_TRACK = [
  { title: 'Order placed', text: 'Sales order created from your accepted quotation.' },
  { title: 'Sales sign-off', text: 'Sales confirms the order and checks your PO.' },
  { title: 'Finance release', text: 'Credit and payment terms cleared by Finance.' },
  { title: 'Production', text: 'Released to the plant: work orders and planned finish dates.' },
  { title: 'Container & dispatch', text: 'Loading per container study, customs documents and bill of lading.' },
] as const;

/** Index (0..5) of the first step that is not finished; 5 = all finished. */
export function releaseTrackPosition(order: Pick<CustomerOrderTrackingRow, 'status' | 'release'>): number {
  const status = String(order.status || '').toUpperCase();
  if (status === 'CANCELLED') return 0;
  // Until Sales confirms the order, sign-off is the open step, whatever a release record says.
  if (status === 'DRAFT') return 1;
  const stage = order.release?.stage;
  if (stage === 'RELEASED') return 4; // dispatch is the open step once production is released
  if (stage === 'TECHNICAL_RELEASE') return 3;
  if (stage === 'FINANCIAL_RELEASE') return 2;
  if (status === 'CONFIRMED') return stage === 'PO_VALIDATION' || !stage ? 1 : 2;
  return 1; // order placed, Sales sign-off pending
}

export function releaseTrackState(order: Pick<CustomerOrderTrackingRow, 'status' | 'release'>, index: number): 'done' | 'now' | 'next' {
  const pos = releaseTrackPosition(order);
  if (index < pos) return 'done';
  if (index === pos) return 'now';
  return 'next';
}

/** Progress across the five steps (0, 20 … 100). A released order with a loading plan counts as 80 until dispatch is booked. */
export function customerOrderProgress(order: Pick<CustomerOrderTrackingRow, 'status' | 'release'>): number {
  if (String(order.status || '').toUpperCase() === 'CANCELLED') return 0;
  return Math.round((releaseTrackPosition(order) / RELEASE_TRACK.length) * 100);
}

export function customerOrderStatusLabel(order: Pick<CustomerOrderTrackingRow, 'status' | 'release'>): string {
  const status = String(order.status || '').toUpperCase();
  if (status === 'CANCELLED') return 'Cancelled';
  if (status === 'DRAFT') return 'Awaiting confirmation';
  switch (order.release?.stage) {
    case 'FINANCIAL_RELEASE':
      return 'Confirmed · finance review';
    case 'TECHNICAL_RELEASE':
      return 'Confirmed · production release';
    case 'RELEASED':
      return 'In production';
    default:
      return 'Confirmed';
  }
}

export function shipmentStatus(order: Pick<CustomerOrderTrackingRow, 'status' | 'release' | 'containerPlan'>): {
  label: string;
  tone: 'done' | 'now' | 'next';
} {
  if (order.release?.stage === 'RELEASED' && String(order.status || '').toUpperCase() !== 'DRAFT') {
    return order.containerPlan ? { label: 'Loading planned', tone: 'now' } : { label: 'Loading plan pending', tone: 'now' };
  }
  return { label: 'Awaiting production', tone: 'next' };
}
