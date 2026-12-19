/**
 * Today on the Technical Office manager's Dashboard (R3; items 16, 36 of the retired Live dashboard):
 * the Sales quotations received today per region with done and not done, and today's forecast to 17:00.
 * A ring opens the Incoming list of those sends; "not done" the ones still open; "finished today" the
 * finished list. The numbers come from the live counts; the forecast from the manager insights.
 */
import React from 'react';
import type { ManagerDashboard } from '../../services/quotationFlowApiService';
import type { TodayForecast } from '../../services/technicalOfficeDashboardApiService';
import { ChartFrame, DoneMeter, METER_DONE, METER_TRACK } from '../dashboard/DashboardCharts';
import { ToDonut } from './ToFlowParts';
import { TODAY_LINKS, forecastState, receivedRings, type ReceivedRing } from './ManagerDashboardModel';
import { countLabel } from '../../utils/plainCounts';

/** One ring: the done part in the brand blue on a light track, the total in the middle. A click opens its list. */
export const ReceivedRingButton: React.FC<{ ring: ReceivedRing; onOpen: (link: string) => void }> = ({ ring, onOpen }) => (
  <button
    type="button"
    onClick={() => onOpen(ring.link)}
    className="flex justify-center border border-transparent p-2 hover:border-[#ccdcec] hover:bg-[#f4f8fc]"
    title={`Show the Sales quotations ${ring.label === 'Total' ? '' : `of ${ring.label} `}received today`}
    data-testid="to-received-ring"
  >
    <ToDonut
      size={116}
      label={`${ring.label}: ${ring.total} received today (${ring.newCount} new, ${countLabel(ring.updates, 'update')}), ${ring.done} done, ${ring.notDone} not done`}
      segments={[
        { label: 'Done', value: ring.done, color: METER_DONE },
        { label: 'Not done', value: ring.notDone, color: METER_TRACK },
      ]}
      center={ring.total}
      sub={
        <>
          <span className="block font-semibold text-[#002f60]">{ring.label}</span>
          {ring.newCount} new · {countLabel(ring.updates, 'update')}
          <span className="block">
            <span className="font-semibold text-[#0050a2]">{ring.done} done</span> · {ring.notDone} not done
          </span>
        </>
      }
    />
  </button>
);

const Forecast: React.FC<{ forecast: TodayForecast }> = ({ forecast }) => {
  const f = forecastState(forecast);
  if (f.kind !== 'pace') return <p>{f.text}</p>;
  return (
    <p>
      At {f.pacePerHour} finished an hour, about <strong>{f.finished}</strong> will be finished today; of today's {f.received} received,{' '}
      <strong className={f.leftOpen > 0 ? 'text-[#8a5a00]' : 'text-[#00805f]'}>{f.leftOpen} would still be open</strong> at the end of the day.
    </p>
  );
};

export const ManagerTodayPanel: React.FC<{ today: ManagerDashboard; forecast: TodayForecast; onOpen: (link: string) => void }> = ({ today, forecast, onOpen }) => {
  const rings = receivedRings(today);
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <ChartFrame
        title="Received today: done and not done"
        rows={rings.map((r) => ({ label: r.label, value: `${r.total} received (${r.newCount} new, ${countLabel(r.updates, 'update')}), ${r.done} done, ${r.notDone} not done` }))}
        valueHead="Received, done, not done"
        testId="manager-received-today"
      >
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {rings.map((r) => (
            <ReceivedRingButton key={r.key} ring={r} onOpen={onOpen} />
          ))}
        </div>
      </ChartFrame>
      <section className="eq-panel space-y-3 p-4" aria-label="Today and the forecast" data-testid="to-forecast">
        <h3 className="text-[14px] font-semibold text-[#002f60]">Today</h3>
        <DoneMeter done={today.finishedOfReceivedToday} total={today.receivedToday} label="Received today" onPickOpen={() => onOpen(TODAY_LINKS.receivedOpen)} />
        <p className="text-[12px] text-slate-700">
          Worked on today: {today.workedOnToday} ·{' '}
          <button type="button" className="text-[#0050a2] hover:underline" onClick={() => onOpen(TODAY_LINKS.doneToday)}>
            Finished today in all: {today.finishedToday}
          </button>
        </p>
        <div className="border-t border-[#ccdcec] pt-2 text-[13px] text-slate-800">
          <h4 className="font-semibold text-[#002f60]">Forecast to 17:00</h4>
          <Forecast forecast={forecast} />
        </div>
      </section>
    </div>
  );
};
