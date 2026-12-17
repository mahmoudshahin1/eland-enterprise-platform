/**
 * Panels of the Technical Office manager's live dashboard (items 16, 32, 36): received today per
 * region with done and not done, today's forecast, where quotations wait (bottleneck) and the teams.
 */
import React from 'react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import type { ManagerDashboard, MarketRegion } from '../../services/quotationFlowApiService';
import type { ManagerInsights } from '../../services/technicalOfficeDashboardApiService';
import { BarList, ChartFrame, DoneMeter, METER_DONE, METER_TRACK, SERIES_COLORS, STATUS_CRITICAL } from '../dashboard/DashboardCharts';
import { ToDonut } from './ToFlowParts';
import { workingDays } from './ToFlowModel';
import { countLabel, formatWorkingDays, formatWorkingDaysShort } from '../../utils/plainCounts';

/**
 * One "received today" ring: the done part in the brand blue on a light track, the total in the
 * middle, and under it new / updates and done / not done. A click filters the table to the region.
 */
export const RingButton: React.FC<{ label: string; newCount: number; updates: number; done?: number; selected: boolean; onClick: () => void }> = ({
  label,
  newCount,
  updates,
  done = 0,
  selected,
  onClick,
}) => {
  const total = newCount + updates;
  const notDone = Math.max(0, total - done);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`flex justify-center border p-2 hover:bg-[#f4f8fc] ${selected ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-transparent'}`}
      data-testid="to-received-ring"
    >
      <ToDonut
        size={116}
        label={`${label}: ${total} received today (${newCount} new, ${countLabel(updates, 'update')}), ${done} done, ${notDone} not done`}
        segments={[
          { label: 'Done', value: done, color: METER_DONE },
          { label: 'Not done', value: notDone, color: METER_TRACK },
        ]}
        center={total}
        sub={
          <>
            <span className="block font-semibold text-[#002f60]">{label}</span>
            {newCount} new · {countLabel(updates, 'update')}
            <span className="block">
              <span className="font-semibold text-[#0050a2]">{done} done</span> · {notDone} not done
            </span>
          </>
        }
      />
    </button>
  );
};

export const ForecastPanel: React.FC<{ live: ManagerDashboard; insights: ManagerInsights; onPickOpen: () => void; onPickDone: () => void }> = ({ live, insights, onPickOpen, onPickDone }) => {
  const f = insights.forecast;
  return (
    <section className="eq-panel space-y-3 p-4" aria-label="Today and the forecast" data-testid="to-forecast">
      <h3 className="text-[14px] font-semibold text-[#002f60]">Today</h3>
      <DoneMeter done={live.finishedOfReceivedToday} total={live.receivedToday} label="Received today" onPickDone={onPickDone} onPickOpen={onPickOpen} />
      <p className="text-[12px] text-slate-700">
        Worked on today: {live.workedOnToday} · Finished today in all: {live.finishedToday}
      </p>
      <div className="border-t border-[#ccdcec] pt-2 text-[13px] text-slate-800">
        <h4 className="font-semibold text-[#002f60]">Forecast to 17:00</h4>
        {!f.workingDay ? (
          <p>Not a working day.</p>
        ) : f.pacePerHour == null ? (
          <p>The pace shows after the first working hour (from 09:00).</p>
        ) : (
          <p>
            At {f.pacePerHour} finished an hour, about <strong>{f.projectedFinishedToday}</strong> will be finished today; of today's {f.receivedToday} received,{' '}
            <strong className={f.projectedLeftOpen > 0 ? 'text-[#8a5a00]' : 'text-[#00805f]'}>{f.projectedLeftOpen} would still be open</strong> at the end of the day.
          </p>
        )}
      </div>
    </section>
  );
};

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

export const TeamsPanel: React.FC<{
  live: ManagerDashboard;
  selectedKey: string | null;
  onTeamBox: (region: MarketRegion, label: string) => void;
  onOpenTeam: (region: MarketRegion) => void;
  onOpenEngineer: (userId: string) => void;
  onEngineerList: (userId: string, name: string) => void;
}> = ({ live, selectedKey, onTeamBox, onOpenTeam, onOpenEngineer, onEngineerList }) => (
  <section className="grid grid-cols-1 gap-3 lg:grid-cols-3" aria-label="Teams" data-testid="to-live-teams">
    {live.teams.map((team) => {
      const regionKey = team.marketRegion ?? 'none';
      return (
        <div key={regionKey} className="eq-panel flex flex-col p-0" data-testid="to-team-column">
          <header className="flex items-center justify-between gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-3 py-2">
            {team.marketRegion ? (
              <button type="button" className="font-semibold text-[#002f60] hover:underline" onClick={() => onOpenTeam(team.marketRegion as MarketRegion)} title={`Follow-up of ${team.label}`}>
                {team.label}
              </button>
            ) : (
              <h3 className="font-semibold text-[#002f60]">{team.label}</h3>
            )}
            {team.marketRegion && (
              <button
                type="button"
                className={`border px-2 py-0.5 text-[12px] ${selectedKey === `team:${regionKey}` ? 'border-[#0050a2] bg-[#eef4fa] text-[#002f60]' : 'border-[#ccdcec] bg-white text-[#0050a2]'}`}
                onClick={() => onTeamBox(team.marketRegion as MarketRegion, team.label)}
              >
                In the box: <span className="font-semibold tabular-nums">{team.inBox}</span>
              </button>
            )}
          </header>
          {team.engineers.length === 0 ? (
            <p className="px-3 py-4 text-center text-[12px] text-slate-500">No engineers in this team.</p>
          ) : (
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left text-slate-600">
                  <th className="px-3 py-1.5 font-normal">Engineer</th>
                  <th className="px-2 py-1.5 text-right font-normal" title="Quotations held now">Holds</th>
                  <th className="px-2 py-1.5 text-right font-normal">Done today</th>
                  <th className="px-3 py-1.5 text-right font-normal" title="Technical Office days of the oldest quotation held">Oldest</th>
                </tr>
              </thead>
              <tbody>
                {team.engineers.map((eng) => (
                  <tr key={eng.userId} className={`border-t border-[#ccdcec] ${selectedKey === `eng:${eng.userId}` ? 'bg-[#eef4fa]' : ''}`} data-testid="to-engineer-row">
                    <td className="px-3 py-1.5">
                      <button type="button" className="text-left font-semibold text-[#002f60] hover:underline" onClick={() => onOpenEngineer(eng.userId)} title={`Follow-up of ${eng.name}`}>
                        {eng.name}
                      </button>
                      {eng.isManager && <span className="ml-1 text-[11px] text-[#3373b5]">(manager)</span>}
                      {eng.late > 0 && <span className="ml-1 text-[11px] font-semibold text-red-700">{eng.late} late</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <button
                        type="button"
                        className="tabular-nums text-[#0050a2] hover:underline"
                        onClick={() => onEngineerList(eng.userId, eng.name)}
                        title={`Show what ${eng.name} holds: ${eng.inProgress} in progress, ${eng.onHold} on hold, ${eng.atProcurement} at Procurement`}
                      >
                        {eng.open}
                      </button>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-slate-800">{eng.finishedToday}</td>
                    <td className={`px-3 py-1.5 text-right tabular-nums ${eng.oldestDays != null && eng.oldestDays > TECHNICAL_OFFICE_DUE_WORKING_DAYS ? 'font-semibold text-red-700' : 'text-slate-800'}`}>
                      {eng.oldestDays == null ? '—' : workingDays(eng.oldestDays)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      );
    })}
  </section>
);
