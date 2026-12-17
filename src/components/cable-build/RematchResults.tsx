import React from 'react';
import { Badge } from '../ui/Badge';
import type { RematchCandidate } from '../../domain/cableLibrary/cableRematch';
import { candidateKind, formatDate, matchTone, sourceLabel, SOURCE_TONE } from './cableBuildFormat';

export interface RematchResultsProps {
  candidates: RematchCandidate[];
  /** "Use this" on a candidate. Left out, the list only reads. */
  onUse?: (candidate: RematchCandidate) => void;
  /** Label of the Use button (default "Use this"). */
  useLabel?: string;
  /** Shown under the list: keep the cable as a new one ("Keep as new cable", "Build new"). */
  newAction?: { label: string; onClick: () => void; testId?: string } | null;
  busy?: boolean;
  /** Candidate key that is chosen (source|id), shown pressed. */
  chosenKey?: string | null;
  testId?: string;
}

export const candidateKey = (c: Pick<RematchCandidate, 'source' | 'id'>) => `${c.source}|${c.id}`;

/**
 * Rematch result: each candidate with its source, its match % and every parameter that differs
 * (requested value → candidate value). Unknown values are listed apart; they are not differences.
 */
export const RematchResults: React.FC<RematchResultsProps> = ({ candidates, onUse, useLabel = 'Use this', newAction, busy, chosenKey, testId = 'rematch-results' }) => (
  <div className="space-y-2" data-testid={testId}>
    {candidates.length === 0 ? (
      <p className="text-[12px] text-slate-500" data-testid="rematch-none">
        No cable in the Cable Master, the C2 library, earlier quotations or VIP requests shares these parameters.
      </p>
    ) : (
      <ul className="divide-y divide-[#e3ebf4] border border-[#ccdcec]">
        {candidates.map((c, i) => {
          const kind = candidateKind(c);
          const key = candidateKey(c);
          return (
            <li key={key} className={`flex flex-wrap items-start gap-3 px-3 py-2 text-[12px] ${chosenKey === key ? 'bg-[#f2f6fb]' : ''}`} data-testid="rematch-candidate">
              <div className="w-16 shrink-0 text-center">
                <div className="text-[18px] font-bold tabular-nums text-[#002f60]" data-testid="rematch-percent">{c.matchPercent}%</div>
                <Badge tone={matchTone(c.matchPercent)}>{kind ?? 'Partial'}</Badge>
              </div>
              <div className="min-w-[220px] flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={SOURCE_TONE[c.source]}>{sourceLabel(c.source)}</Badge>
                  <span className="font-semibold text-[#002f60]">{c.reference || c.materialNumber || c.id}</span>
                  {c.customerName && <span className="text-slate-500">{c.customerName}</span>}
                  {c.at && <span className="text-slate-400">{formatDate(c.at)}</span>}
                </div>
                <div className="text-slate-700">{c.description}</div>
                {c.differences.length > 0 ? (
                  <ul className="space-y-0.5" data-testid="rematch-differences">
                    {c.differences.map((d) => (
                      <li key={d.key} className="text-[#9a3412]">
                        {d.label}: asked {d.requested}, this cable {d.candidate}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-success-500">No differences in the stated parameters.</div>
                )}
                {c.unknown.length > 0 && <div className="text-slate-400">Not stated on this cable: {c.unknown.join(', ')}</div>}
              </div>
              {onUse && (
                <button
                  type="button"
                  className={chosenKey === key ? 'eq-btn' : 'eq-btn2'}
                  onClick={() => onUse(c)}
                  disabled={busy}
                  aria-pressed={chosenKey === key}
                  data-testid={`rematch-use-${i}`}
                >
                  {useLabel}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    )}
    {newAction && (
      <button type="button" className="eq-btn2" onClick={newAction.onClick} disabled={busy} data-testid={newAction.testId ?? 'rematch-new'}>
        {newAction.label}
      </button>
    )}
  </div>
);
