import React from 'react';
import { Badge } from '../ui/Badge';
import type { CableHistory } from '../../domain/cableLibrary/cableRematch';
import { formatDate, sourceLabel, SOURCE_TONE } from './cableBuildFormat';
import { WINDOW_PHONE_LIST } from '../ui/Modal';

/**
 * Cable history: how many times this cable came before (quotations and VIP requests), for which customers,
 * and what differed each time.
 */
export const CableHistoryPanel: React.FC<{ history: CableHistory; testId?: string }> = ({ history, testId = 'cable-history' }) => {
  if (history.timesSeen === 0) {
    return (
      <p className="text-[12px] text-slate-500" data-testid={testId}>
        This cable has not come in an earlier quotation or VIP request.
      </p>
    );
  }
  return (
    <div className="space-y-2 text-[12px]" data-testid={testId}>
      <table className={`eq-table w-full ${WINDOW_PHONE_LIST}`}>
        <thead>
          <tr>
            <th className="text-left">When</th>
            <th className="text-left">Where</th>
            <th className="text-left">Customer</th>
            <th className="text-left">What differed</th>
          </tr>
        </thead>
        <tbody>
          {history.items.map((item) => (
            <tr key={`${item.source}|${item.id}`}>
              <td data-label="When" className="whitespace-nowrap">{formatDate(item.at)}</td>
              <td data-label="Where" className="whitespace-nowrap">
                <Badge tone={SOURCE_TONE[item.source]}>{sourceLabel(item.source)}</Badge> {item.reference}
              </td>
              <td data-label="Customer">{item.customerName || ''}</td>
              <td data-label="What differed">
                {item.identical ? (
                  <span className="text-success-500">Same cable</span>
                ) : item.differences.length > 0 ? (
                  item.differences.map((d) => `${d.label} ${d.candidate} (now ${d.requested})`).join('; ')
                ) : (
                  `Another material number (${item.materialNumber})`
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-muted">
      <p className="text-muted" data-testid="cable-history-summary">
        <strong>{history.timesSeen}</strong> time{history.timesSeen === 1 ? '' : 's'} before: {history.quotationCount} quotation
        {history.quotationCount === 1 ? '' : 's'}, {history.vipRequestCount} VIP request{history.vipRequestCount === 1 ? '' : 's'}.{' '}
        {history.identicalCount} the same, {history.differentCount} with differences.
      </p>
      <p className="text-muted">
        Customers: {history.customers.map((c) => `${c.name} (${c.count})`).join(', ')}
      </p>
      </div>
    </div>
  );
};
