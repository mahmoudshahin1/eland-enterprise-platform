/**
 * The engineers on the manager's Dashboard (R3): one row each, grouped by team, with what they work on
 * now (each quotation opens), how much is open, what they finished in the period, the average working
 * days a quotation (Sunday to Thursday, hold left out) and the share finished on time; a total row per
 * team and for the whole office. An engineer's, a team's or the whole office's name opens its follow-up
 * page (output, time and quality, load); an engineer's open count opens the Incoming page on their work.
 */
import React from 'react';
import type { EngineerOverviewRow, FollowUpScope, TeamOverviewRow } from '../../services/technicalOfficeDashboardApiService';
import type { OverviewPeriod } from '../../domain/technicalOfficeManagerOverview';
import { PERIOD_WORDS, percentText, workingDaysText } from './ManagerDashboardModel';
import { countLabel } from '../../utils/plainCounts';

/** Quotations listed on an engineer's row; the rest are behind "+N more". */
const SHOWN = 3;
const NUM = 'px-2 py-1.5 text-right tabular-nums';

type OnFollow = (scope: FollowUpScope, id: string | null) => void;

/** A team's row (its name opens the team's follow-up page; "No team" has none) or the whole office's. */
const TotalsRow: React.FC<{ team: TeamOverviewRow; office?: boolean; onFollow: OnFollow; testId: string; flat?: boolean }> = ({ team, office = false, onFollow, testId, flat }) => (
  <tr className="border-t border-line bg-brand-surface font-semibold" data-testid={testId}>
    <td className="px-4 py-1.5 text-ink">
      {office || team.region ? (
        <button
          type="button"
          className="text-left font-semibold text-ink hover:underline"
          onClick={() => onFollow(office ? 'office' : 'team', office ? null : team.region)}
          title={`Follow-up of ${office ? 'the whole office' : `the ${team.label} team`}`}
        >
          {team.label}
        </button>
      ) : (
        team.label
      )}
      {!flat && <span className="font-normal text-slate-600"> ({countLabel(team.engineers, 'engineer')})</span>}
    </td>
    <td className="px-2 py-1.5" />
    <td className={NUM} data-label="Open">{team.open}</td>
    <td className={NUM} data-label="Finished">{team.finished}</td>
    <td className={NUM} data-label="Avg days">{workingDaysText(team.avgWorkingDays)}</td>
    <td className={NUM} data-label="On time">{percentText(team.onTimePct)}</td>
    <td data-label="Late now" className={`${NUM} pr-4 ${team.late > 0 ? 'text-red-700' : ''}`}>{team.late}</td>
  </tr>
);

const EngineerRow: React.FC<{ eng: EngineerOverviewRow; onEngineer: (id: string) => void; onFollow: OnFollow; onQuotation: (inquiryId: string) => void; flat?: boolean }> = ({
  flat,
  eng,
  onEngineer,
  onFollow,
  onQuotation,
}) => {
  const more = eng.current.length - SHOWN;
  return (
    <tr className="border-t border-line align-top" data-testid="manager-engineer-row">
      <td className={flat ? '' : 'py-1.5 pl-8 pr-4'}>
        <button type="button" className={flat ? 'dl-link' : 'text-left font-semibold text-ink hover:underline'} onClick={() => onFollow('engineer', eng.id)} title={`Follow-up of ${eng.name}`}>
          {eng.name}
        </button>
        {eng.isManager && <span className="ml-1 text-[11px] text-muted">(manager)</span>}
      </td>
      <td className="px-2 py-1.5" data-label="Working on now">
        {eng.current.length === 0 && eng.vipOpen === 0 ? (
          <span className="text-slate-500">Nothing now</span>
        ) : (
          <span className="flex flex-wrap gap-1">
            {eng.current.slice(0, SHOWN).map((q) => (
              <button
                key={q.inquiryId}
                type="button"
                className={flat ? `font-semibold hover:underline ${q.late ? 'text-red-700' : 'text-brand-500'}` : `border px-1.5 text-[11px] hover:underline ${q.late ? 'border-late text-red-700' : 'border-line text-brand-500'}`}
                onClick={() => onQuotation(q.inquiryId)}
                title={`${q.number} V${q.versionNo}: ${q.statusLabel}, ${q.days.toFixed(1)} working days${q.late ? ' (late)' : ''}`}
              >
                {q.number}{flat && q.versionNo === 1 ? '' : ` V${q.versionNo}`}
              </button>
            ))}
            {more > 0 && (
              <button type="button" className="text-[11px] text-brand-500 hover:underline" onClick={() => onEngineer(eng.id)}>
                +{more} more
              </button>
            )}
            {eng.vipOpen > 0 && <span className="text-[11px] text-slate-600">{countLabel(eng.vipOpen, 'VIP request')}</span>}
          </span>
        )}
      </td>
      <td className={NUM} data-label="Open">
        <button type="button" className="text-brand-500 hover:underline" onClick={() => onEngineer(eng.id)} aria-label={`${eng.open} open: show the work of ${eng.name}`}>
          {eng.open}
        </button>
      </td>
      <td className={NUM} data-label="Finished">{eng.finished}</td>
      <td className={NUM} data-label="Avg days">{workingDaysText(eng.avgWorkingDays)}</td>
      <td className={NUM} data-label="On time">{percentText(eng.onTimePct)}</td>
      <td data-label="Late now" className={`${NUM} pr-4 ${eng.late > 0 ? 'font-semibold text-red-700' : ''}`}>{eng.late}</td>
    </tr>
  );
};

export const ManagerEngineersPanel: React.FC<{
  engineers: EngineerOverviewRow[];
  teams: TeamOverviewRow[];
  total: TeamOverviewRow;
  period: OverviewPeriod;
  /** An engineer's open work on the Incoming page. */
  onEngineer: (userId: string) => void;
  /** A follow-up page: an engineer, a team or the whole office. */
  onFollow: OnFollow;
  onQuotation: (inquiryId: string) => void;
  /** One row for each engineer and one for the office, without the team rows. */
  flat?: boolean;
}> = ({ engineers, teams, total, period, onEngineer, onFollow, onQuotation, flat }) => {
  const words = PERIOD_WORDS[period];
  return (
    <section className={flat ? '' : 'eq-panel p-0'} aria-label="Engineers" data-testid="manager-engineers">
      <header className={flat ? 'mb-2' : 'border-b border-line px-4 py-2.5'}>
        <h3 className={flat ? 'dl-title' : 'text-[14px] font-semibold text-ink'}>Engineers: work now and performance {words}</h3>
      </header>
      <div className="overflow-x-auto">
        <table className={flat ? 'dl-table eq-stack-phone eq-stack-plain' : 'eq-stack-phone eq-stack-plain w-full text-[12px]'}>
          <thead>
            <tr className="text-left text-slate-600">
              <th className="px-4 py-1.5 font-normal">Engineer</th>
              <th className="px-2 py-1.5 font-normal">Working on now</th>
              <th className={`${NUM} font-normal`} title="Sales quotations held and VIP requests assigned now">Open</th>
              <th className={`${NUM} font-normal`} title={`Released, returned to Sales or rejected ${words}`}>Finished</th>
              <th className={`${NUM} font-normal`} title="Average working days a quotation, Sunday to Thursday, hold left out">Avg days</th>
              <th className={`${NUM} font-normal`} title="Finished within 3 working days">On time</th>
              <th className={`${NUM} pr-4 font-normal`} title="Quotations held now past 3 working days">Late now</th>
            </tr>
          </thead>
          <tbody>
            {flat && engineers.map((eng) => <EngineerRow flat key={eng.id} eng={eng} onEngineer={onEngineer} onFollow={onFollow} onQuotation={onQuotation} />)}
            {!flat && teams
              .filter((t) => t.engineers > 0)
              .map((team) => (
                <React.Fragment key={team.region ?? 'none'}>
                  <TotalsRow team={team} onFollow={onFollow} testId="manager-team-row" />
                  {engineers
                    .filter((e) => (e.marketRegion ?? null) === team.region)
                    .map((eng) => (
                      <EngineerRow key={eng.id} eng={eng} onEngineer={onEngineer} onFollow={onFollow} onQuotation={onQuotation} />
                    ))}
                </React.Fragment>
              ))}
            <TotalsRow flat={flat} team={flat ? { ...total, label: 'The office' } : total} office onFollow={onFollow} testId="manager-office-row" />
          </tbody>
        </table>
      </div>
    </section>
  );
};
