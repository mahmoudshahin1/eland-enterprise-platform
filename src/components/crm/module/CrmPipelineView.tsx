import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { quotationRef } from '../../../domain/documentNumbers';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, CRM_STAGE_LABELS, CRM_PIPELINES } from '../../../domain/crmModule';
import { isOpenStage } from '../../../domain/crmDomain';
import { crmApi, type CrmOpp, type CrmStageCode } from '../../../services/crmModuleApiService';
import { listCrmAccounts, type CrmAccountRow } from '../../../services/crmApiService';
import { Badge, Button, Card, ErrorState, Field, Input, FormModal, Select } from '../../ui';
import { STAGES, day, moneyK } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';
import { CrmLostDialog } from './CrmLostDialog';

const OPEN_STAGES = STAGES.filter(isOpenStage);
const CLOSED_STAGES = STAGES.filter((s) => !isOpenStage(s));

export function CrmPipelineView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [pipeline, setPipeline] = useState('PROJECTS');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [onlyIdle, setOnlyIdle] = useState(false);
  const [rows, setRows] = useState<CrmOpp[]>([]);
  const [lossReasons, setLossReasons] = useState<string[]>([]);
  const [competitors, setCompetitors] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [losing, setLosing] = useState<CrmOpp | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    crmApi
      .opportunities(jwtToken, { pipeline, q: q || undefined, owner: owner || undefined })
      .then((r) => {
        setRows(r.opportunities);
        setLossReasons(r.settings.lossReasons);
        setCompetitors(r.settings.competitors);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the pipeline.'));
  }, [jwtToken, pipeline, q, owner]);
  useEffect(() => {
    const t = window.setTimeout(load, 200);
    return () => window.clearTimeout(t);
  }, [load]);

  const owners = useMemo(() => [...new Set(rows.map((r) => r.ownerName).filter(Boolean))] as string[], [rows]);
  const shown = rows.filter((r) => !onlyIdle || r.idle);
  const open = rows.filter((r) => isOpenStage(r.stage));
  const pipelineLabel = CRM_PIPELINE_LABELS[pipeline as keyof typeof CRM_PIPELINE_LABELS];

  const move = async (o: CrmOpp, stage: CrmStageCode) => {
    if (stage === 'LOST') {
      setLosing(o);
      return;
    }
    try {
      await crmApi.updateOpportunity(jwtToken, o.id, { stage });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The stage could not be changed.');
    }
  };

  const column = (stage: CrmStageCode) => (
    <StageColumn key={stage} stage={stage} list={shown.filter((o) => o.stage === stage)} onOpen={nav.openOpportunity} onMove={(o, to) => void move(o, to)} />
  );

  return (
    <CrmPage
      nav={nav}
      section="pipeline"
      title="Pipeline"
      description={`${pipelineLabel} · ${open.length} open opportunities, ${moneyK(open.reduce((a, o) => a + (o.estimatedValue ?? 0), 0))}`}
      actions={<Button onClick={() => setCreating(true)}>+ New opportunity</Button>}
    >
      <Card>
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Pipeline" htmlFor="pipeline-pipeline"><Select id="pipeline-pipeline" value={pipeline} onChange={(e) => setPipeline(e.target.value)}>{CRM_PIPELINES.map((p) => <option key={p} value={p}>{CRM_PIPELINE_LABELS[p]}</option>)}</Select></Field>
          <Field label="Search" htmlFor="pipeline-search"><Input id="pipeline-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Opportunity, number, account, quotation" /></Field>
          <Field label="Owner" htmlFor="pipeline-owner"><Select id="pipeline-owner" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">All owners</option>{owners.map((o) => <option key={o}>{o}</option>)}</Select></Field>
          <label className="flex min-h-[42px] items-center gap-2 text-[14px]"><input type="checkbox" checked={onlyIdle} onChange={(e) => setOnlyIdle(e.target.checked)} /> Only idle deals</label>
        </div>
      </Card>
      {error ? <ErrorState title={error} /> : null}

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-4">{OPEN_STAGES.map(column)}</div>
      <div className="grid grid-cols-1 items-start gap-4 border-t border-line pt-4 md:grid-cols-2">{CLOSED_STAGES.map(column)}</div>

      {creating ? <NewOpportunityDialog pipeline={pipeline} onClose={() => setCreating(false)} onCreated={nav.openOpportunity} /> : null}
      {losing ? (
        <CrmLostDialog
          number={losing.number}
          about={[losing.name, losing.customer?.name].filter(Boolean).join(' · ')}
          reasons={lossReasons}
          competitors={competitors}
          onClose={() => setLosing(null)}
          onConfirm={async (body) => {
            await crmApi.updateOpportunity(jwtToken, losing.id, body);
            setLosing(null);
            load();
          }}
        />
      ) : null}
    </CrmPage>
  );
}

function StageColumn({ stage, list, onOpen, onMove }: { stage: CrmStageCode; list: CrmOpp[]; onOpen: (id: string) => void; onMove: (o: CrmOpp, to: CrmStageCode) => void }) {
  const total = list.reduce((a, o) => a + (o.estimatedValue ?? 0), 0);
  return (
    <section aria-label={CRM_STAGE_LABELS[stage]} className="min-w-0 space-y-3">
      <div>
        <h2 className="eq-h2">{CRM_STAGE_LABELS[stage]}</h2>
        <p className="eq-muted">{list.length} · {moneyK(total)}</p>
      </div>
      {list.map((o) => <OpportunityCard key={o.id} opp={o} onOpen={onOpen} onMove={onMove} />)}
    </section>
  );
}

function OpportunityCard({ opp: o, onOpen, onMove }: { opp: CrmOpp; onOpen: (id: string) => void; onMove: (o: CrmOpp, to: CrmStageCode) => void }) {
  const at = STAGES.indexOf(o.stage);
  const next = o.nextActivity;
  return (
    <Card role="article">
      <div className="space-y-2.5 text-[13px]">
        <div>
          <button type="button" onClick={() => onOpen(o.id)} className="eq-link text-[14px]">{o.name}</button>
          <p className="mt-0.5 text-muted">{o.customer?.name} · {o.number}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={o.ownerName ? 'neutral' : 'warning'}>{o.ownerName || 'Unassigned'}</Badge>
          <Badge tone={next ? 'info' : o.idle ? 'late' : isOpenStage(o.stage) ? 'warning' : 'neutral'}>{next ? next.subject.slice(0, 24) : o.idle ? 'Idle' : 'No next step'}</Badge>
          {next && o.idle ? <Badge tone="late">Idle</Badge> : null}
        </div>
        <p className="flex flex-wrap justify-between gap-x-3 tabular-nums"><strong className="font-semibold">{moneyK(o.estimatedValue)}</strong><span className="text-muted">{o.effectiveProbability}% · {day(o.expectedCloseDate)}</span></p>
        {o.quotationNumber ? <p className="flex flex-wrap justify-between gap-x-3"><span className="text-muted">Quotation</span><span className="font-semibold">{quotationRef(o as never)}</span></p> : null}
        {isOpenStage(o.stage) ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {at > 0 ? <Button size="sm" variant="tertiary" className="!px-2" aria-label="Move back a stage" onClick={() => onMove(o, STAGES[at - 1])}><ChevronLeft className="h-4 w-4" aria-hidden /></Button> : null}
            <Button size="sm" variant="secondary" trailingIcon={ChevronRight} onClick={() => onMove(o, STAGES[at + 1])}>{CRM_STAGE_LABELS[STAGES[at + 1]]}</Button>
            <Button size="sm" variant="tertiary" onClick={() => onMove(o, 'LOST')}>Lost</Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function NewOpportunityDialog({ pipeline, onClose, onCreated }: { pipeline: string; onClose: () => void; onCreated: (id: string) => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState({ customerId: '', name: '', value: '', close: '' });
  const [accounts, setAccounts] = useState<CrmAccountRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCrmAccounts(jwtToken, '').then(setAccounts).catch(() => setAccounts([]));
  }, [jwtToken]);

  const create = async () => {
    try {
      const r = await crmApi.createOpportunity(jwtToken, { customerId: form.customerId, name: form.name, estimatedValue: form.value || null, expectedCloseDate: form.close || null, pipeline });
      onClose();
      onCreated(r.opportunity.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the opportunity.');
    }
  };

  return (
    <FormModal
      open
      onClose={onClose}
      title={<>New opportunity<span className="block font-normal text-muted">Pipeline: {CRM_PIPELINE_LABELS[pipeline as keyof typeof CRM_PIPELINE_LABELS]}</span></>}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <Button disabled={!form.customerId || !form.name.trim()} onClick={() => void create()}>Create</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      <Field label="Account" required htmlFor="new-opp-account"><Select id="new-opp-account" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}><option value="">Choose…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}</Select></Field>
      <Field label="Name" required htmlFor="new-opp-name"><Input id="new-opp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Estimated value (USD)" htmlFor="new-opp-value"><Input id="new-opp-value" inputMode="decimal" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
        <Field label="Expected close" htmlFor="new-opp-close"><Input id="new-opp-close" type="date" value={form.close} onChange={(e) => setForm({ ...form, close: e.target.value })} /></Field>
      </div>
    </FormModal>
  );
}
