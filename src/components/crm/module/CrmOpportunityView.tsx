import React, { useCallback, useEffect, useState } from 'react';
import { Check, CircleDollarSign, Clock, FileText, Pencil, Users } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, CRM_STAGE_LABELS } from '../../../domain/crmModule';
import { crmApi, type CrmStageCode, type OpportunityDetailDto } from '../../../services/crmModuleApiService';
import { Badge, Button, EmptyState, ErrorState, KeyFacts, LoadingState } from '../../ui';
import { STAGES, STAGE_TONE, day, money } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';
import { CrmLostDialog } from './CrmLostDialog';
import { EditOpportunityDialog, LogOrSchedule, NextActivities, OpportunityFacts, OpportunityQuotations, OpportunityTimeline } from './CrmOpportunityParts';

/** The stages of the opportunity, numbered: passed ones ticked, the current one filled; a press moves it there. */
function StageBar({ at, lost, onPick }: { at: number; lost: boolean; onPick: (index: number) => void }) {
  return (
    <ol aria-label="Stage" className="flex flex-wrap gap-1.5 rounded-panel border border-line bg-white p-2">
      {STAGES.map((stage, i) => {
        const state = i === at ? 'now' : i < at && !lost ? 'done' : 'todo';
        const dot = state === 'done' ? 'border-success-600 bg-success-600 text-white' : state === 'now' ? 'border-brand-500 bg-brand-500 text-white' : 'border-line-strong text-muted';
        return (
          <li key={stage} className="flex-[1_1_130px]" aria-current={state === 'now' ? 'step' : undefined}>
            <button type="button" onClick={() => onPick(i)} className={`flex w-full items-center gap-2.5 rounded-btn px-2.5 py-2 text-start text-[14px] font-semibold text-ink hover:bg-tint ${state === 'now' ? 'bg-tint' : ''}`}>
              <i aria-hidden className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-[13px] not-italic ${dot}`}>{state === 'done' ? <Check className="h-4 w-4" strokeWidth={3} /> : i + 1}</i>
              {CRM_STAGE_LABELS[stage]}
              {state !== 'todo' && <span className="sr-only">{state === 'done' ? ' (done)' : ' (now)'}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function CrmOpportunityView({ nav, id }: { nav: CrmNav; id: string }) {
  const { jwtToken } = useAuth();
  const [d, setD] = useState<OpportunityDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [losing, setLosing] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    crmApi
      .opportunity(jwtToken, id)
      .then(setD)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the opportunity.'));
  }, [jwtToken, id]);
  useEffect(load, [load]);

  if (!id || !d) {
    return (
      <CrmPage nav={nav} section="pipeline" title="Opportunity">
        {!id ? <EmptyState title="Choose an opportunity from the pipeline." /> : error ? <ErrorState title={error} /> : <LoadingState text="Loading…" />}
      </CrmPage>
    );
  }
  const o = d.opportunity;
  const at = STAGES.indexOf(o.stage);
  const lost = o.stage === 'LOST';

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setError(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  const setStage = (s: CrmStageCode) => (s === 'LOST' ? setLosing(true) : void act(() => crmApi.updateOpportunity(jwtToken, o.id, { stage: s })));
  const createInquiry = () =>
    void crmApi
      .createInquiryFromOpportunity(jwtToken, o.id)
      .then((r) => (nav.openInquiry ? nav.openInquiry(r.inquiry.id) : load()))
      .catch((e) => setError(e instanceof Error ? e.message : 'The inquiry could not be created.'));

  return (
    <CrmPage
      nav={nav}
      section="pipeline"
      record={o.number}
      title={o.name}
      description={
        <>
          {o.customer?.name} ({o.customer?.code}) · owner {o.ownerName || 'unassigned'} · {CRM_PIPELINE_LABELS[o.pipeline as keyof typeof CRM_PIPELINE_LABELS] || o.pipeline}
          <span className="mt-1.5 block"><Badge tone={STAGE_TONE[o.stage]}>{CRM_STAGE_LABELS[o.stage]}</Badge></span>
        </>
      }
      actions={
        <>
          {d.inquiry && nav.openInquiry ? <Button leadingIcon={FileText} onClick={() => nav.openInquiry!(d.inquiry!.id)}>Open inquiry {d.inquiry.inquiryNumber}</Button> : null}
          {!d.inquiry && !lost ? <Button disabled={busy} onClick={createInquiry}>Create Inquiry from Opportunity</Button> : null}
          <Button variant="secondary" leadingIcon={Pencil} onClick={() => setEditing(true)}>Edit details</Button>
          {!lost && o.stage !== 'WON' ? <Button variant="secondary" className="!text-error-600" onClick={() => setLosing(true)}>Mark lost</Button> : null}
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      {/* A lost opportunity has not been through the stages before it, so none of them reads as done. */}
      <StageBar
        at={at}
        lost={lost}
        onPick={(i) => {
          if (!busy) setStage(STAGES[i]);
        }}
      />
      {lost ? <p className="eq-panel eq-panel-pad text-[14px]">Lost: <strong>{o.lossReason}</strong>{o.competitor ? ` · to ${o.competitor}` : ''}{o.priceGapPct != null ? ` · price gap ${o.priceGapPct}%` : ''}{o.lossNote ? ` · ${o.lossNote}` : ''}</p> : null}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <div className="min-w-0 space-y-4 xl:col-span-2">
          <KeyFacts
            cards
            facts={[
              { label: 'Value · probability · weighted', value: `${money(o.estimatedValue, o.currency)} · ${o.effectiveProbability}% · ${money(((o.estimatedValue ?? 0) * o.effectiveProbability) / 100, o.currency)}`, icon: CircleDollarSign },
              { label: 'Expected close', value: day(o.expectedCloseDate), icon: Clock },
              { label: 'Quotation', value: o.quotationNumber || '—', icon: FileText },
              { label: 'Competitor', value: o.competitor || '—', icon: Users },
            ]}
          />
          <OpportunityQuotations detail={d} />
          <LogOrSchedule opportunity={o} busy={busy} act={act} />
          <OpportunityTimeline activities={o.activities} />
        </div>
        <aside className="min-w-0 space-y-4">
          <NextActivities activities={o.activities} busy={busy} onDone={(activityId) => void act(() => crmApi.completeActivity(jwtToken, activityId))} />
          <OpportunityFacts detail={d} onOpenProjects={() => nav.go('projects')} />
        </aside>
      </div>

      {editing ? (
        <EditOpportunityDialog
          opportunity={o}
          competitors={d.settings.competitors}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setError(null);
            load();
          }}
        />
      ) : null}
      {losing ? (
        <CrmLostDialog
          number={o.number}
          about={[o.name, o.customer?.name].filter(Boolean).join(' · ')}
          reasons={d.settings.lossReasons}
          competitors={d.settings.competitors}
          onClose={() => setLosing(false)}
          onConfirm={async (body) => {
            await crmApi.updateOpportunity(jwtToken, o.id, body);
            setLosing(false);
            setError(null);
            load();
          }}
        />
      ) : null}
    </CrmPage>
  );
}
