import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { fetchTechnicalOfficeKpi, type KpiDto } from '../../services/customCableRequestApiService';
import { formatDurationHm } from '../../domain/technicalOfficeKpi';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Open-to-close time, manager vs engineer time and tickets closed per day (supervisors and managers). */
export const TechnicalOfficeKpiPanel: React.FC<{ token: string | null }> = ({ token }) => {
  const [hours, setHours] = useState<'business' | 'calendar'>('business');
  const [from, setFrom] = useState(day(-30));
  const [to, setTo] = useState(day(0));
  const [data, setData] = useState<KpiDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchTechnicalOfficeKpi(token, { from, to, hours }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the KPI.');
    }
  }, [token, from, to, hours]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxClosed = Math.max(1, ...(data?.closedPerDay.map((d) => d.count) || [1]));
  const ctl = 'h-9 rounded-none border border-slate-300 bg-white px-2 text-xs';

  return (
    <section aria-label="Ticket KPI" className="space-y-4 rounded-none border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Hours">
          {(['business', 'calendar'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={hours === mode}
              onClick={() => setHours(mode)}
              className={`h-9 border px-3 text-xs font-bold first:rounded-l-md last:rounded-r-md ${hours === mode ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
            >
              {mode === 'business' ? 'Business hours' : 'Calendar hours'}
            </button>
          ))}
        </div>
        <label className="text-[11px] font-semibold text-slate-700">
          From
          <input type="date" className={`${ctl} ml-1`} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-[11px] font-semibold text-slate-700">
          To
          <input type="date" className={`${ctl} ml-1`} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <p className="text-[11px] text-slate-500">Business hours: Sunday–Thursday, 08:00–16:00 Cairo time. Durations are h:mm.</p>
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}

      {data && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              ['Avg. open to close', data.averages.openToCloseMs === null ? '—' : formatDurationHm(data.averages.openToCloseMs)],
              ['Avg. time with engineer', formatDurationHm(data.averages.engineerMs)],
              ['Avg. time with manager', formatDurationHm(data.averages.managerMs)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-none border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">{label}</p>
                <p className="text-lg font-bold tabular-nums text-slate-900">{value}</p>
              </div>
            ))}
          </div>

          <div>
            <h3 className="mb-1 text-xs font-bold text-slate-900">Time per engineer</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
                  <th className="py-1 font-semibold">Engineer</th>
                  <th className="py-1 text-right font-semibold">Tickets</th>
                  <th className="py-1 text-right font-semibold">Time (h:mm)</th>
                </tr>
              </thead>
              <tbody>
                {data.perUser.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-2 text-slate-500">
                      No engineer activity in this range.
                    </td>
                  </tr>
                )}
                {data.perUser.map((u) => (
                  <tr key={u.userId} className="border-b border-slate-100">
                    <td className="py-1.5">{data.users[u.userId] || u.userId}</td>
                    <td className="py-1.5 text-right tabular-nums">{u.tickets}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatDurationHm(u.engineerMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="mb-1 text-xs font-bold text-slate-900">Tickets closed per day</h3>
            {data.closedPerDay.length === 0 && <p className="text-xs text-slate-500">No tickets were closed in this range.</p>}
            <ul className="space-y-1">
              {data.closedPerDay.map((d) => (
                <li key={d.day} className="flex items-center gap-2 text-xs">
                  <span className="w-24 font-mono tabular-nums text-slate-600">{d.day}</span>
                  <span className="h-3 rounded-none bg-brand-600" style={{ width: `${(d.count / maxClosed) * 60}%`, minWidth: 6 }} />
                  <span className="tabular-nums font-semibold">{d.count}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
};
