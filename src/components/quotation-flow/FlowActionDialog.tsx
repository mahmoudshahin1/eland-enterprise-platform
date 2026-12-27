import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import {
  ACTION_LABEL,
  COMMENT_REQUIRED,
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  type FlowAction,
  type FlowActionInput,
  type MarketRegion,
  type RejectReasonOption,
  type QuotationPriority,
  type TechnicalOfficeEngineer,
} from '../../services/quotationFlowApiService';

const NEEDS_PERSON: Partial<Record<FlowAction, true>> = { assign: true, delegate: true };

const HINT: Partial<Record<FlowAction, string>> = {
  hold: 'Say why it is on hold. The Technical Office counter pauses. Sales and the manager are told.',
  return_to_sales: 'Say what Sales needs to change. The Technical Office counter stops until Sales sends it back.',
  reject: 'Choose the reason and say why the Technical Office rejects this quotation. Sales and the managers see both. The version closes as Rejected.',
  costing_return_to_technical_office:
    'Say what the Technical Office must fix. It goes back to the Shared Box with no engineer. Your costing work is kept but marked out of date, and the quotation becomes read-only for Costing.',
  send_to_procurement: 'Ask Procurement your question. They answer available or not available, with a comment. The manager is told.',
  procurement_reply: 'Answer the Technical Office: available or not available, with a comment.',
  send_to_costing: 'Ask Costing your question. Costing answers you, and the quotation still goes through the Technical Office before pricing.',
  costing_reply: 'Answer Sales. The quotation goes back to Sales.',
  costing_complete:
    "Builds the cutting and drum plans and the locked cost from the Technical Office's work, then sends the quotation back to Sales to price and issue.",
  return_to_costing: 'Say what was added since (a BOM or a price). Costing works the cost out again; the draft offer is removed, and you create it again after Costing done with the same margin and discount.',
  release: 'Every cable has its technical offer file. Costing, Planning and Sales are told, with the number of drums and containers.',
  delegate: 'Pick the engineer who takes it over.',
  return_to_box: 'Say why it goes back to the box. Any engineer can take it, and the manager is told.',
  send_to_technical_office: 'Pick the region and the priority. The Technical Office sees the request in its box.',
};

const RELEASE_WITHOUT_TDS_HINT =
  'Some cables have no technical offer (TDS) file; that does not stop the release. Costing, Planning and Sales are told, with the number of drums and containers.';

export interface EngineerGroup {
  label: string;
  engineers: TechnicalOfficeEngineer[];
}

/**
 * The engineers to pick from, grouped by team: the quotation's region team first, then the other teams,
 * then people with no team (usually the manager). The engineer who holds the quotation is left out when
 * it is being delegated (the server refuses delegating to the holder).
 */
export function groupEngineersForPicker(
  engineers: TechnicalOfficeEngineer[],
  options: { excludeUserId?: string | null; marketRegion?: MarketRegion | null } = {}
): EngineerGroup[] {
  const groups = new Map<string, EngineerGroup & { regionMatch: boolean; noTeam: boolean }>();
  for (const e of engineers) {
    if (options.excludeUserId && e.id === options.excludeUserId) continue;
    const label = e.teamName || (e.isManager ? 'Managers' : 'No team');
    let g = groups.get(label);
    if (!g) {
      g = { label, engineers: [], regionMatch: false, noTeam: !e.teamName };
      groups.set(label, g);
    }
    if (options.marketRegion && e.teamName && e.marketRegion === options.marketRegion) g.regionMatch = true;
    g.engineers.push(e);
  }
  return [...groups.values()]
    .sort((a, b) => Number(b.regionMatch) - Number(a.regionMatch) || Number(a.noTeam) - Number(b.noTeam) || a.label.localeCompare(b.label))
    .map(({ label, engineers: list }) => ({ label, engineers: [...list].sort((x, y) => x.name.localeCompare(y.name)) }));
}

export interface FlowActionDialogProps {
  token: string;
  inquiryId: string;
  action: FlowAction | null;
  /** Which quotation the step is for, under the title: number, version and customer. */
  subject?: string | null;
  /** Current region and priority, used as the starting values when Sales sends. */
  marketRegion?: MarketRegion | null;
  priority?: QuotationPriority;
  /** True once the version was sent before: a resend keeps the region and priority it was sent with. */
  routingFixed?: boolean;
  /** Who holds the quotation now: left out of the Delegate list. */
  holderUserId?: string | null;
  /** Some cables have no technical offer (TDS): the Release dialog says so. */
  releaseWithoutTds?: boolean;
  onClose: () => void;
  onDone: (action: FlowAction) => void;
}

/**
 * One dialog for every step of the path that needs more than a click: a comment, a person,
 * Procurement's answer, or the region and priority when Sales sends.
 */
export const FlowActionDialog: React.FC<FlowActionDialogProps> = ({ token, inquiryId, action, subject, marketRegion, priority, routingFixed, holderUserId, releaseWithoutTds = false, onClose, onDone }) => {
  const [comment, setComment] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [answer, setAnswer] = useState<'AVAILABLE' | 'NOT_AVAILABLE' | ''>('');
  const [region, setRegion] = useState<MarketRegion | ''>(marketRegion ?? '');
  const [prio, setPrio] = useState<QuotationPriority>(priority ?? 'NORMAL');
  const [engineers, setEngineers] = useState<TechnicalOfficeEngineer[]>([]);
  const [rejectReasons, setRejectReasons] = useState<RejectReasonOption[]>([]);
  const [rejectReasonCode, setRejectReasonCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setComment('');
    setTargetUserId('');
    setAnswer('');
    setRegion(marketRegion ?? '');
    setPrio(priority ?? 'NORMAL');
    setRejectReasonCode('');
    setError(null);
    if (action === 'reject') {
      quotationFlowApi.rejectReasons(token).then(setRejectReasons).catch((e) => setError(flowErrorMessage(e)));
    }
    if (action && NEEDS_PERSON[action]) {
      // A Section Head assigns to the own team only (the server refuses the others); delegating is open to every engineer.
      quotationFlowApi.engineers(token).then((list) => setEngineers(action === 'assign' ? list.filter((e) => e.inMyTeam !== false) : list)).catch((e) => setError(flowErrorMessage(e)));
    }
  }, [action, token, marketRegion, priority]);

  if (!action) return null;
  const needsComment = Boolean(COMMENT_REQUIRED[action]);
  const needsPerson = Boolean(NEEDS_PERSON[action]);
  const needsAnswer = action === 'procurement_reply';
  const isSend = action === 'send_to_technical_office';
  const isReject = action === 'reject';
  const ready =
    (!isReject || rejectReasonCode) &&
    (!needsComment || comment.trim().length > 0) && (!needsPerson || targetUserId) && (!needsAnswer || answer) && (!isSend || region);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const input: FlowActionInput = { action };
    if (comment.trim()) input.comment = comment.trim();
    if (needsPerson) input.targetUserId = targetUserId;
    if (isReject) input.rejectReasonCode = rejectReasonCode;
    if (needsAnswer && answer) input.answer = answer;
    if (isSend && region) {
      input.marketRegion = region;
      input.priority = prio;
    }
    try {
      await quotationFlowApi.runAction(token, inquiryId, input);
      onDone(action);
    } catch (e) {
      setError(flowErrorMessage(e, 'That step did not go through.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      widthClassName="max-w-[500px]"
      open
      onClose={busy ? () => undefined : onClose}
      title={
        subject ? (
          <>
            {ACTION_LABEL[action]}
            <span className="block text-[13px] font-normal text-muted">{subject}</span>
          </>
        ) : (
          ACTION_LABEL[action]
        )
      }
      footer={
        <>
          <button
            type="button"
            className={action === 'reject' ? 'eq-btn2 !border-transparent !text-late' : 'eq-btn'}
            disabled={!ready || busy}
            onClick={() => void submit()}
            data-testid="flow-action-confirm"
          >
            {busy ? 'Working…' : ACTION_LABEL[action]}
          </button>
          <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>Cancel</button>
        </>
      }
    >
      {HINT[action] && (
        <p className="text-[15px] text-ink" data-testid="flow-action-hint">
          {action === 'release' && releaseWithoutTds ? RELEASE_WITHOUT_TDS_HINT : HINT[action]}
        </p>
      )}
      {isSend && routingFixed && (
        <p className="text-[14px] text-ink" data-testid="flow-routing-fixed">
          It goes back with the region and priority it was first sent with:{' '}
          <b>{MARKET_REGIONS.find((r) => r.value === region)?.label ?? 'No region'}</b>, <b>{prio === 'URGENT' ? 'Urgent' : 'Normal'}</b>. To change them, copy it to a new version.
        </p>
      )}
      {isSend && !routingFixed && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="eq-label">
            <span>Region</span>
            <select className="eq-input w-full" value={region} onChange={(e) => setRegion(e.target.value as MarketRegion)}>
              <option value="">Choose…</option>
              {MARKET_REGIONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </label>
          <label className="eq-label">
            <span>Priority</span>
            <select className="eq-input w-full" value={prio} onChange={(e) => setPrio(e.target.value as QuotationPriority)}>
              <option value="NORMAL">Normal</option>
              <option value="URGENT">Urgent</option>
            </select>
          </label>
        </div>
      )}
      {needsPerson && (
        <label className="eq-label">
          <span>Engineer<b className="text-late" aria-hidden> *</b></span>
          <select className="eq-input w-full" value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)}>
            <option value="">Choose…</option>
            {groupEngineersForPicker(engineers, { excludeUserId: action === 'delegate' ? holderUserId : null, marketRegion }).map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.engineers.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {isReject && (
        <label className="eq-label">
          <span>Reason (required)<b className="text-late" aria-hidden> *</b></span>
          <select className="eq-input w-full" value={rejectReasonCode} onChange={(e) => setRejectReasonCode(e.target.value)} data-testid="flow-reject-reason">
            <option value="">Choose…</option>
            {rejectReasons.map((r) => (
              <option key={r.code} value={r.code}>{r.label}</option>
            ))}
          </select>
        </label>
      )}
      {needsAnswer && (
        <div className="flex flex-wrap gap-4 text-[14px]">
          {(['AVAILABLE', 'NOT_AVAILABLE'] as const).map((a) => (
            <label key={a} className="flex items-center gap-2">
              <input type="radio" name="procurement-answer" checked={answer === a} onChange={() => setAnswer(a)} />
              {a === 'AVAILABLE' ? 'Available' : 'Not available'}
            </label>
          ))}
        </div>
      )}
      {(needsComment || action === 'assign' || action === 'delegate' || action === 'release' || action === 'take' || action === 'resume' || action === 'return_to_box' || action === 'costing_complete' || isSend) && (
        <label className="eq-label">
          <span>Comment{needsComment ? ' (required)' : ' (optional)'}{needsComment && <b className="text-late" aria-hidden> *</b>}</span>
          <textarea className="eq-input w-full" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
        </label>
      )}
      {error && <p className="whitespace-pre-line rounded-field border border-red-200 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600" role="alert">{error}</p>}
    </Modal>
  );
};
