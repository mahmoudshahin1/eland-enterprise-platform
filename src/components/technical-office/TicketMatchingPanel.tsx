import React, { useRef } from 'react';
import type { RequestCableMatchDto } from '../../services/customCableRequestApiService';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';
import { useTicketMatching } from './useTicketMatching';
import { MatchCandidateCard } from './MatchCandidateCard';

/** Renders the per-ticket Option 1 Suggest/Link panel, Option 3 single-ticket upload, and Option 2 Start-from-match button. */
export function TicketMatchingPanel({
  token,
  requestId,
  canEdit,
  busy: parentBusy,
  matches: controlledMatches,
  onStartFromMatch,
  onNotice,
  onError,
  onUploaded,
  bare = false,
}: {
  token: string;
  requestId: string;
  canEdit: boolean;
  busy?: boolean;
  /** Optional controlled matches list (used in component tests without live API). */
  matches?: RequestCableMatchDto[];
  onStartFromMatch: (prefill: CustomCableMatchPrefill) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onUploaded?: () => Promise<void> | void;
  /** Inside the workbench's "Matching existing cables" section: no card of its own. */
  bare?: boolean;
}) {
  const uploadRef = useRef<HTMLInputElement>(null);
  const matching = useTicketMatching({ token, requestId, busy: parentBusy, matches: controlledMatches, onNotice, onError, onUploaded });
  const { matches, busy } = matching;

  return (
    <section className={bare ? 'flex flex-col gap-3' : 'eq-card eq-panel-pad flex flex-col gap-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="eq-h2">Uploaded cable matches &amp; single-ticket import</h3>
          <p className="eq-muted text-[13px]">
            Match against promoted C2 DesignBOM uploads (Option 1), start a manual build from a match (Option 2), or upload a single-ticket workbook (Option 3).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={uploadRef}
            type="file"
            accept=".xlsx,.csv"
            aria-label="Single-ticket cable upload file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void matching.uploadSingle(file);
            }}
          />
          {canEdit ? (
            <>
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => void matching.suggest()}>
                Suggest matches
              </button>
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => uploadRef.current?.click()}>
                Upload cable file (single ticket)
              </button>
            </>
          ) : null}
        </div>
      </div>

      {matches.length === 0 ? (
        <p className="eq-muted">No suggested or linked matches yet. Click &ldquo;Suggest matches&rdquo; to score uploaded cables or upload a single-ticket file.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {matches.map((m) => (
            <MatchCandidateCard
              key={m.id}
              m={m}
              expanded={matching.expandedId === m.id || m.status === 'LINKED'}
              canEdit={canEdit}
              busy={busy}
              onToggle={() => matching.toggleExpanded(m.id)}
              onLink={() => void matching.link(m.id)}
              onReject={() => void matching.reject(m.id)}
              onStartFromMatch={onStartFromMatch}
            />
          ))}
        </div>
      )}
    </section>
  );
}
