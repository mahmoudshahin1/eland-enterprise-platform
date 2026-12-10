import type { CustomerOrderTrackingRow } from '../../services/customerPortalApiService';

export interface VipJourneyStep {
  title: string;
  tag: string;
  text: string;
  state: 'done' | 'now' | 'next';
}

/**
 * Live order & production journey after the customer submitted the contract (canvas VipContract, rc7).
 * Driven only by recorded facts: the submission time, the sales order and its release stage.
 */
export function vipLiveJourney(input: {
  submittedAt: string | null;
  order: Pick<CustomerOrderTrackingRow, 'status' | 'salesOrderNumber' | 'release'> | null;
}): VipJourneyStep[] {
  const { order } = input;
  const status = String(order?.status || '').toUpperCase();
  const stage = order?.release?.stage;
  // 0 = sign-off pending, 1 = release in progress, 2 = in production, 3 = dispatch
  let pos = 1;
  if (status === 'CONFIRMED') pos = 2;
  if (stage === 'RELEASED') pos = 3;
  const st = (i: number): VipJourneyStep['state'] => (i < pos ? 'done' : i === pos ? 'now' : 'next');
  const submitted = input.submittedAt
    ? `Submitted on ${new Date(input.submittedAt).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}.`
    : 'Submitted to Sales.';
  const releaseText =
    stage === 'FINANCIAL_RELEASE'
      ? 'PO reviewed; Finance is clearing credit and payment terms.'
      : stage === 'TECHNICAL_RELEASE'
        ? 'Finance cleared; planning is releasing work orders to the plant.'
        : stage === 'RELEASED'
          ? 'Released to the plant with work orders and planned finish dates.'
          : 'Waiting for sales approval to release manufacturing job cards.';
  return [
    { title: '1. Contract selected', tag: 'Submitted', text: submitted, state: 'done' },
    {
      title: '2. Sales sign-off',
      tag: pos > 1 ? 'Confirmed' : 'In review',
      text: pos > 1 ? `Sales order ${order?.salesOrderNumber} confirmed.` : order ? `Sales order ${order.salesOrderNumber} drafted; commercial management is reviewing pricing and dispatch schedule.` : 'Commercial management reviewing pricing and dispatch schedule.',
      state: st(1),
    },
    { title: '3. Production floor', tag: pos > 2 ? 'Released' : pos === 2 ? 'In release' : 'Upcoming', text: releaseText, state: st(2) },
    { title: '4. Cutting & testing', tag: pos === 3 ? 'In production' : 'Scheduled', text: 'Routine tests and drum spooling per the cutting schedule.', state: st(3) },
    { title: '5. Container & dispatch', tag: 'Logistics', text: 'Container stuffing per your container study, customs documents and bill of lading.', state: st(4) },
  ];
}
