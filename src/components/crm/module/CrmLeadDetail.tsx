import React, { useState } from 'react';
import type { CrmLeadRow } from '../../../services/crmModuleApiService';
import { Button, Card, Field, KeyFacts, Select, Textarea } from '../../ui';
import { NARROW_FACTS, dayTime, money } from './crmUi';

const QUAL = [
  ['budget', 'Budget', 'Funded project or budget line?'],
  ['authority', 'Authority', 'Talking to the buyer or decision maker?'],
  ['need', 'Need', 'Cables, quantities and standard known?'],
  ['timing', 'Timing', 'Order or tender date within 6 months?'],
] as const;

/** The chosen lead under the list: its facts, its qualification with the next step, a note and its history. */
export function CrmLeadDetail({ lead, busy, onPatch, onConvert, onOpenOpportunity }: {
  lead: CrmLeadRow;
  busy: boolean;
  onPatch: (body: Record<string, unknown>) => Promise<void>;
  onConvert: () => void;
  onOpenOpportunity: (id: string) => void;
}) {
  const [note, setNote] = useState('');
  const converted = lead.status === 'CONVERTED';
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
      <Card title={`${lead.company} · ${lead.number}`}>
        <KeyFacts
          className={NARROW_FACTS}
          facts={[
            { label: 'Contact', value: lead.contactName },
            { label: 'Email', value: lead.email || '—' },
            { label: 'Phone', value: lead.phone || '—' },
            { label: 'Segment', value: [lead.segment, lead.country].filter(Boolean).join(' · ') || '—' },
            { label: 'Source', value: lead.source },
            { label: 'Campaign', value: lead.campaign?.name || '—' },
            { label: 'Estimated value', value: money(lead.estimatedValue, lead.currency) },
            { label: 'Score', value: lead.score },
          ]}
        />
        {lead.need ? <p className="mt-4 rounded-field bg-brand-50 px-3 py-2.5 text-[14px]"><span className="block text-[12px] font-medium text-muted">Need</span>{lead.need}</p> : null}
        {converted ? <Button className="mt-4" onClick={() => lead.convertedOpportunityId && onOpenOpportunity(lead.convertedOpportunityId)}>Open opportunity</Button> : null}
      </Card>

      {converted ? null : (
        <Card title="Qualification">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            {QUAL.map(([k, label, question]) => (
              <Field key={k} label={label} hint={question} htmlFor={`lead-${k}`}>
                <Select id={`lead-${k}`} value={lead.qualification?.[k] === true ? 'yes' : lead.qualification?.[k] === false ? 'no' : 'unknown'} onChange={(e) => void onPatch({ qualification: { ...lead.qualification, [k]: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null } })}>
                  <option value="unknown">Unknown</option><option value="yes">Yes</option><option value="no">No</option>
                </Select>
              </Field>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
            <Button disabled={busy} onClick={onConvert}>Convert Lead → Customer &amp; Opportunity</Button>
            {lead.status === 'NEW' ? <Button variant="secondary" disabled={busy} onClick={() => void onPatch({ status: 'CONTACTED' })}>Mark contacted</Button> : null}
            {lead.status !== 'QUALIFIED' ? <Button variant="secondary" disabled={busy} onClick={() => void onPatch({ status: 'QUALIFIED' })}>Qualified</Button> : null}
            <Button variant="secondary" disabled={busy} onClick={() => void onPatch({ status: 'UNQUALIFIED' })}>Unqualified</Button>
            {!lead.ownerName ? <Button variant="secondary" disabled={busy} onClick={() => void onPatch({ ownerName: 'me' })}>Assign to me</Button> : null}
          </div>
        </Card>
      )}

      <div className="space-y-4">
        {converted ? null : (
          <Card>
            <Field label="Add a note" htmlFor="lead-note"><Textarea id="lead-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <div className="mt-3 flex justify-end">
              <Button variant="secondary" disabled={busy || !note.trim()} onClick={() => void onPatch({ logText: note.trim() }).then(() => setNote(''))}>Save note</Button>
            </div>
          </Card>
        )}
        <Card title="History">
          <ol className="divide-y divide-line text-[14px]">
            {(lead.log || []).map((e, i) => (
              <li key={i} className="py-2.5 first:pt-0 last:pb-0">
                <span className="block text-ink">{e.text}</span>
                <span className="block text-[13px] text-muted">{dayTime(e.at)} · {e.by}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
