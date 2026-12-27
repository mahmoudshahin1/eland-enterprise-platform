import React from 'react';
import { CableGlyph as CableIcon } from '../ui/CableGlyph';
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
      <ul className="divide-y divide-line">
        {candidates.map((c, i) => {
          const kind = candidateKind(c);
          const key = candidateKey(c);
          return (
            <li key={key} className={`flex flex-wrap items-center gap-3 px-1 py-2.5 text-[13px] ${chosenKey === key ? 'bg-brand-surface' : ''}`} data-testid="rematch-candidate">
              <span className="grid h-9 w-9 flex-none place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
                <CableIcon className="h-4 w-4" />
              </span>
              <div className="min-w-[220px] flex-1">
                <p className="font-semibold text-ink">
                  <span className="tabular-nums" data-testid="rematch-percent">{c.matchPercent}%</span> · {c.reference || c.materialNumber || c.id}
                  {c.customerName && <span className="ml-2 font-normal text-muted">{c.customerName}</span>}
                  {c.at && <span className="ml-2 font-normal text-muted">{formatDate(c.at)}</span>}
                </p>
                <p className="text-muted">
                  {c.description}
                  {c.differences.length > 0 ? (
                    <span data-testid="rematch-differences">
                      {c.differences.map((d) => (
                        <span key={d.key}> · {d.label}: asked {d.requested}, this cable {d.candidate}</span>
                      ))}
                    </span>
                  ) : (
                    ' · No differences in the stated parameters.'
                  )}
                  {c.unknown.length > 0 && ` · Not stated on this cable: ${c.unknown.join(', ')}`}
                </p>
              </div>
              <Badge tone={matchTone(c.matchPercent)}>{kind ?? 'Partial'}</Badge>
              <Badge tone={SOURCE_TONE[c.source]}>{sourceLabel(c.source)}</Badge>
              {onUse && (
                <button
                  type="button"
                  className={chosenKey === key ? 'eq-btn' : `eq-btn2 ${i === 0 ? '!border-transparent !bg-tint' : ''}`}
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
