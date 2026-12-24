import React from 'react';
import type { RequestCableMatchDto } from '../../services/customCableRequestApiService';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';

/** Item 16: one candidate cable in "Matching existing cables" — score, differences and its actions. */
export function MatchCandidateCard({
  m,
  expanded,
  canEdit,
  busy,
  onToggle,
  onLink,
  onReject,
  onStartFromMatch,
}: {
  m: RequestCableMatchDto;
  expanded: boolean;
  canEdit: boolean;
  busy: boolean;
  onToggle: () => void;
  onLink: () => void;
  onReject: () => void;
  onStartFromMatch: (prefill: CustomCableMatchPrefill) => void;
}) {
  const mf = m.matchedFields;
  return (
    <div className="border border-[#ccdcec] p-3 flex flex-col gap-2 bg-[#fafcff]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold tabular-nums">{m.materialNumber || m.cableMasterMaterialNumber || '—'}</span>
          <span className="text-[13px] text-slate-700">{m.designation || 'No designation'}</span>
          <span className="eq-chip bg-[#eef4fa] text-[#002f60]">{m.status}</span>
          {m.designBomStatus ? <span className="eq-chip bg-[#f1f5f9] text-[#334155]">DBOM: {m.designBomStatus}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {m.matchPercent != null && mf ? (
            <span className="eq-chip bg-[#dcfce7] text-[#14532d] tabular-nums">
              {m.matchPercent}% match ({mf.agreedCount} agreed · {mf.differedCount} differed)
            </span>
          ) : null}
          <button
            type="button"
            className="eq-btn3 text-[12px]"
            onClick={onToggle}
          >
            {expanded ? 'Hide differences' : 'Explain differences'}
          </button>
        </div>
      </div>

      {expanded && mf && mf.rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="eq-table min-w-[520px]">
            <thead>
              <tr>
                <th>Attribute</th>
                <th>Requested</th>
                <th>Candidate</th>
                <th>Comparison</th>
              </tr>
            </thead>
            <tbody>
              {mf.rows.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td>{row.design}</td>
                  <td>{row.nearest}</td>
                  <td>
                    <span className={`eq-chip ${row.same ? 'bg-[#dcfce7] text-[#14532d]' : 'bg-[#fef3c7] text-[#78350f]'}`}>
                      {row.same ? 'Match' : 'Differs'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {canEdit && m.status !== 'REJECTED' ? (
        <div className="flex flex-wrap gap-2">
          {m.status !== 'LINKED' ? (
            <button type="button" className="eq-btn2" disabled={busy} onClick={onLink}>
              Link match
            </button>
          ) : null}
          {m.prefill ? (
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => onStartFromMatch(m.prefill!)}>
              Start from this match
            </button>
          ) : null}
          {m.status !== 'LINKED' ? (
            <button type="button" className="eq-btn3" disabled={busy} onClick={onReject}>
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
