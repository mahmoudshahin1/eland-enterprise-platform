import React from 'react';

/** Beside a Sales Order number in a list: "Rev.1", and "Amendment waiting" while one waits for the owner's approval (Order Release queue, Planning). */
export const SalesOrderRevisionMarks: React.FC<{ salesOrderNumber: string; revisionNo?: number; amendmentPending?: boolean }> = ({ salesOrderNumber, revisionNo, amendmentPending }) => (
  <>
    <span className="ms-1 font-normal eq-muted" data-testid={`order-revision-${salesOrderNumber}`}>Rev.{revisionNo ?? 0}</span>
    {amendmentPending ? <span className="ms-1 border border-[#f05335] px-1 text-[11px] font-semibold text-[#f05335]" data-testid={`order-amendment-waiting-${salesOrderNumber}`}>Amendment waiting</span> : null}
  </>
);
