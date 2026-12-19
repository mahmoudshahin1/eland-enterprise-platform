/**
 * Where quotations wait (item 36): the average working days a quotation spends with each department
 * over the last weeks, with what waits there now; the slowest in red. On the manager's Dashboard.
 */
import React from 'react';
import type { ManagerInsights } from '../../services/technicalOfficeDashboardApiService';
import { BarList, ChartFrame, SERIES_COLORS, STATUS_CRITICAL } from '../dashboard/DashboardCharts';
import { formatWorkingDays, formatWorkingDaysShort } from '../../utils/plainCounts';

export const BottleneckPanel: React.FC<{ insights: ManagerInsights }> = ({ insights }) => {
  const b = insights.bottleneck;
  const rows = b.departments;
  return (
    <ChartFrame
      title={`Where quotations wait (average working days, last ${b.days} days)`}
      rows={rows.map((r) => ({ label: r.label, value: `${formatWorkingDaysShort(r.avgDaysPerQuotation)} · ${r.waitingNow} waiting now (longest ${formatWorkingDaysShort(r.maxWaitNowDays)})` }))}
      valueHead="Average, now"
      testId="to-bottleneck"
    >
      <BarList
        data={rows.map((r) => ({
          key: r.department,
          label: r.label,
          value: r.avgDaysPerQuotation ?? 0,
          color: r.department === b.slowest ? STATUS_CRITICAL : SERIES_COLORS[0],
          hint: `${r.label}: ${formatWorkingDays(r.avgDaysPerQuotation)} a quotation; ${r.waitingNow} waiting now${r.maxWaitNowDays != null ? `, longest ${formatWorkingDays(r.maxWaitNowDays)}` : ''}`,
        }))}
      />
      <p className="mt-2 text-[12px] text-slate-700">
        {b.slowest ? (
          <>
            Slowest: <strong>{rows.find((r) => r.department === b.slowest)?.label}</strong> (red). Measured on {b.measured} priced quotations.
          </>
        ) : b.measured ? (
          `Measured on ${b.measured} priced quotations; no department has waiting time yet.`
        ) : (
          `Nothing measured yet: no quotation was priced in the last ${b.days} days. Waiting now is listed beside each department.`
        )}
      </p>
    </ChartFrame>
  );
};
