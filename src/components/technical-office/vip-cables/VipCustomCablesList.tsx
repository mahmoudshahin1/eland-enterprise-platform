import React from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { ErrorState } from '../../ui/ErrorState';
import { LoadingState } from '../../ui/LoadingState';
import { VIP_PHASE_LABEL, type VipBuildPhase } from '../../../domain/cableLibrary/vipCableGroups';
import { formatDate } from '../../cable-build/cableBuildFormat';
import { useVipCableList } from './useVipCableList';

const PHASES: Array<VipBuildPhase | 'ALL'> = ['TO_BUILD', 'WAITING', 'DONE', 'ALL'];

/**
 * VIP Custom Cables · the list, one row per inquiry with how many of its cables are still to build, waiting
 * for approval or done. Opening a row opens that inquiry's build page.
 */
export const VipCustomCablesList: React.FC<{ token: string; onOpen: (groupKey: string) => void }> = ({ token, onOpen }) => {
  const list = useVipCableList(token);

  return (
    <div className="space-y-3" data-testid="vip-cables-list">
      {list.error && <ErrorState title="VIP custom cables could not be loaded" message={list.error} next="Press Refresh to try again." />}
      <div className="eq-card eq-panel-pad flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show inquiries with cables">
          {PHASES.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={list.phase === p}
              className={`eq-btn2 px-2.5 py-1 text-[12px] ${list.phase === p ? 'border-brand-500 bg-brand-50 text-ink' : ''}`}
              onClick={() => list.setPhase(p)}
              data-testid={`vip-phase-${p}`}
            >
              {p === 'ALL' ? 'All' : VIP_PHASE_LABEL[p]} ({list.counts[p]})
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden />
            <input
              type="search"
              value={list.query}
              onChange={(e) => list.setQuery(e.target.value)}
              placeholder="Inquiry, customer or request number"
              aria-label="Search VIP custom cables"
              className="eq-input w-64 max-w-full pl-8"
            />
          </div>
          <button type="button" className="eq-btn2" onClick={() => void list.load()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
          </button>
        </div>
      </div>

      <div className="eq-card overflow-x-auto p-0">
        <table className="eq-table">
          <thead>
            <tr>
              <th scope="col">Inquiry</th>
              <th scope="col">Customer</th>
              <th scope="col">Cables</th>
              <th scope="col" className="eq-num">To build</th>
              <th scope="col" className="eq-num">Waiting</th>
              <th scope="col" className="eq-num">Done</th>
              <th scope="col">Last change</th>
            </tr>
          </thead>
          <tbody>
            {list.loading && list.groups.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <LoadingState inline text="Loading VIP custom cables…" className="justify-center" />
                </td>
              </tr>
            ) : (
              list.visible.map((g) => (
                <tr
                  key={g.key}
                  className="cursor-pointer hover:bg-brand-surface"
                  tabIndex={0}
                  onClick={() => onOpen(g.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onOpen(g.key);
                  }}
                  data-testid="vip-group-row"
                >
                  <td className="font-semibold text-brand-500">{g.inquiryNumber || 'No inquiry'}</td>
                  <td>{g.customerName || '—'}</td>
                  <td className="max-w-xs truncate">{g.requests.map((r) => r.requestNumber).join(', ')}</td>
                  <td className="eq-num">{g.openCount}</td>
                  <td className="eq-num">{g.waitingCount}</td>
                  <td className="eq-num">{g.doneCount}</td>
                  <td>{formatDate(g.updatedAt)}</td>
                </tr>
              ))
            )}
            {!list.loading && list.visible.length === 0 && (
              <tr>
                <td colSpan={7} className="eq-muted text-center">
                  {list.groups.length === 0 ? 'No VIP custom cables are with you.' : 'No inquiry matches. Choose All or clear the search.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
