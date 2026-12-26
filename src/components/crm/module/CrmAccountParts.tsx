import React from 'react';
import { CRM_STAGE_LABELS } from '../../../domain/crmModule';
import type { CrmAccountDetail, CrmOpportunityDto } from '../../../services/crmApiService';
import { BarList } from '../../dashboard/DashboardCharts';
import { Badge, Button, Card, EmptyState, Select, Table, TBody, Td, Th, THead, Tr } from '../../ui';
import { STAGES, day, words } from './crmUi';

/** An account can hold amounts in several currencies; they stand side by side and are never added up. */
export const moneyByCurrency = (m: Record<string, number>) =>
  Object.keys(m).length === 0 ? '—' : Object.entries(m).map(([c, v]) => `${c} ${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`).join(' · ');

export function AccountOpportunities({ opportunities, onStage, onOpenInquiry }: { opportunities: CrmOpportunityDto[]; onStage: (o: CrmOpportunityDto, stage: string) => void; onOpenInquiry?: (inquiryId: string) => void }) {
  if (opportunities.length === 0) return <EmptyState title="No opportunities yet." />;
  return (
    <Table minWidth={720}>
      <THead><Tr><Th>Opportunity</Th><Th>Stage</Th><Th>Value</Th><Th>Result</Th><Th><span className="sr-only">Request</span></Th></Tr></THead>
      <TBody>
        {opportunities.map((o) => (
          <Tr key={o.id}>
            <Td><strong className="font-semibold">{o.name}</strong><span className="block text-[12px] text-muted">{o.number}</span></Td>
            <Td>
              <span className="block w-44">
                <Select aria-label={`Stage for ${o.name}`} value={o.stage} onChange={(e) => onStage(o, e.target.value)}>{STAGES.map((s) => <option key={s} value={s}>{CRM_STAGE_LABELS[s]}</option>)}</Select>
              </span>
            </Td>
            <Td className="tabular-nums">{o.estimatedValue != null ? `${o.currency} ${o.estimatedValue.toLocaleString()}` : 'No value yet'}<span className="block text-[12px] text-muted">close {day(o.expectedCloseDate)}</span></Td>
            <Td>{o.stage === 'LOST' ? <>Lost: {o.lossReason}{o.lossNote ? <span className="block text-[12px] text-muted">{o.lossNote}</span> : null}</> : null}</Td>
            <Td className="whitespace-nowrap">{o.inquiryId && onOpenInquiry ? <button type="button" className="eq-link" onClick={() => onOpenInquiry(o.inquiryId!)}>Open request →</button> : null}</Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

export function AccountActivities({ activities, onDone }: { activities: CrmAccountDetail['activities']; onDone: (id: string) => void }) {
  if (activities.length === 0) return <EmptyState title="No activities yet." />;
  return (
    <Table minWidth={680}>
      <THead><Tr><Th>Date</Th><Th>Type</Th><Th>What happened / to do</Th><Th>Done</Th></Tr></THead>
      <TBody>
        {activities.map((a) => (
          <Tr key={a.id}>
            <Td className="whitespace-nowrap">{day(a.createdAt)}</Td>
            <Td><Badge tone="info">{words(a.type)}</Badge></Td>
            <Td>{a.subject}{a.dueAt ? ` · due ${day(a.dueAt)}` : ''}</Td>
            <Td className="whitespace-nowrap">
              {a.completedAt ? <Badge tone="success">Done {day(a.completedAt)}</Badge> : a.type === 'TASK' ? <Button size="sm" variant="secondary" onClick={() => onDone(a.id)}>Mark done</Button> : null}
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

export function AccountContacts({ contacts }: { contacts: CrmAccountDetail['contacts'] }) {
  return (
    <div className="space-y-2">
      <Table minWidth={560}>
        <THead><Tr><Th>Name</Th><Th>Email</Th><Th>Phone</Th><Th>Primary</Th></Tr></THead>
        <TBody>
          {contacts.map((c) => <Tr key={c.id}><Td className="font-medium">{c.name}</Td><Td>{c.email || '—'}</Td><Td>{c.phone || '—'}</Td><Td>{c.isPrimary ? 'Yes' : ''}</Td></Tr>)}
        </TBody>
      </Table>
      <p className="eq-muted">Contacts come from Customer Master; edit them in Administration › Customers.</p>
    </div>
  );
}

export function AccountLosses({ reasons }: { reasons: Record<string, number> }) {
  const rows = Object.entries(reasons);
  if (rows.length === 0) return <EmptyState title="No lost opportunities in the last 12 months." />;
  return (
    <Card title="Lost opportunities in the last 12 months">
      <BarList data={rows.map(([reason, count]) => ({ key: reason, label: reason, value: count }))} />
    </Card>
  );
}

export function AccountRequests({ inquiries, onOpenInquiry }: { inquiries: CrmAccountDetail['inquiries']; onOpenInquiry?: (inquiryId: string) => void }) {
  if (inquiries.length === 0) return <EmptyState title="No requests yet." />;
  return (
    <Table minWidth={640}>
      <THead><Tr><Th>Request</Th><Th>Status</Th><Th>Project</Th><Th>Date</Th><Th><span className="sr-only">Open</span></Th></Tr></THead>
      <TBody>
        {inquiries.map((i) => (
          <Tr key={i.id}>
            <Td className="font-semibold">{i.inquiryNumber}</Td>
            <Td><Badge>{words(i.status)}</Badge></Td>
            <Td>{i.projectName || '—'}</Td>
            <Td className="whitespace-nowrap">{day(i.createdAt)}</Td>
            <Td>{onOpenInquiry ? <button type="button" className="eq-link" onClick={() => onOpenInquiry(i.id)}>Open →</button> : null}</Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}
