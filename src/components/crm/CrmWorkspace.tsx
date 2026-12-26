import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Coins, Inbox, PieChart } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  completeCrmActivity,
  createCrmActivity,
  createCrmOpportunity,
  getCrmAccount,
  getCrmMeta,
  listCrmAccounts,
  updateCrmOpportunity,
  type CrmAccountDetail,
  type CrmAccountRow,
  type CrmOpportunityDto,
} from '../../services/crmApiService';
import { Button, Card, EmptyState, ErrorState, Field, Input, StatCard, Tabs } from '../ui';
import { CrmPage, type CrmNav } from './module/CrmPage';
import { AccountActivities, AccountContacts, AccountLosses, AccountOpportunities, AccountRequests, moneyByCurrency } from './module/CrmAccountParts';
import { AccountActivityDialog, AccountLostDialog, AccountOpportunityDialog } from './module/CrmAccountDialogs';

const TABS = ['Opportunities', 'Activities', 'Contacts', 'Win / loss', 'Requests'] as const;
type AccountTab = (typeof TABS)[number];
type OpenDialog = { kind: 'opportunity' } | { kind: 'activity' } | { kind: 'lost'; opportunity: CrmOpportunityDto } | null;

/** Accounts & contacts: the customer list and one customer's 360 view. Internal users only. */
export const CrmWorkspace: React.FC<{ nav: CrmNav }> = ({ nav }) => {
  const { jwtToken } = useAuth();
  const [q, setQ] = useState('');
  const [accounts, setAccounts] = useState<CrmAccountRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CrmAccountDetail | null>(null);
  const [tab, setTab] = useState<AccountTab>('Opportunities');
  const [lossReasons, setLossReasons] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);

  useEffect(() => {
    getCrmMeta(jwtToken).then((m) => setLossReasons(m.lossReasons)).catch(() => setLossReasons([]));
  }, [jwtToken]);

  useEffect(() => {
    const t = setTimeout(() => {
      listCrmAccounts(jwtToken, q)
        .then((rows) => {
          setAccounts(rows);
          setSelectedId((cur) => cur ?? rows[0]?.id ?? null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not load customers.'));
    }, 250);
    return () => clearTimeout(t);
  }, [q, jwtToken]);

  const reload = useCallback(() => {
    if (!selectedId) return;
    getCrmAccount(jwtToken, selectedId)
      .then((d) => {
        setDetail(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the account.'));
  }, [selectedId, jwtToken]);

  useEffect(reload, [reload]);

  /** True when it was saved. */
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      await fn();
      setError(null);
      reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
      return false;
    }
  };
  /** Saves from a dialog: it closes only once the change is saved. */
  const saveDialog = (fn: () => Promise<unknown>) => void run(fn).then((saved) => saved && setDialog(null));
  const open = (next: OpenDialog, onTab: AccountTab) => {
    setError(null);
    setTab(onTab);
    setDialog(next);
  };

  const changeStage = (o: CrmOpportunityDto, stage: string) => {
    if (stage === 'LOST') open({ kind: 'lost', opportunity: o }, 'Opportunities');
    else void run(() => updateCrmOpportunity(jwtToken, o.id, { stage }));
  };

  const account = detail?.account;
  const s = detail?.summary;

  return (
    <CrmPage
      nav={nav}
      section="accounts"
      title={account?.name ?? 'Accounts & contacts'}
      description={
        account
          ? `Customer ${account.code} · ${account.workflow === 'VIP' ? 'VIP self-service for its own inquiries; sales-created inquiries run the Standard workflow' : 'Standard workflow (sales-led)'}${account.paymentTerms ? ` · ${account.paymentTerms}` : ''}${account.currency ? ` · ${account.currency}` : ''}`
          : undefined
      }
      actions={
        account ? (
          <>
            <Button onClick={() => open({ kind: 'opportunity' }, 'Opportunities')}>+ New opportunity</Button>
            <Button variant="secondary" onClick={() => open({ kind: 'activity' }, 'Activities')}>Log activity</Button>
          </>
        ) : undefined
      }
    >
      {error && !dialog ? <ErrorState title={error} /> : null}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <CustomerList
          q={q}
          onSearch={setQ}
          accounts={accounts}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            setTab('Opportunities');
          }}
        />
        <div className="min-w-0 space-y-4 xl:order-first">
          {!detail || !s ? (
            <EmptyState title="Choose a customer." />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 2xl:grid-cols-4">
                <StatCard size="compact" icon={PieChart} turn={0} label="Open pipeline" value={moneyByCurrency(s.openByCurrency)} subtitle={`${s.openCount} opportunities`} />
                <StatCard size="compact" icon={Coins} turn={1} label="Won, 12 months" value={moneyByCurrency(s.wonByCurrency12m)} subtitle={`${s.wonCount12m} won`} />
                <StatCard size="compact" icon={CheckCircle2} turn={2} label="Win rate" value={s.winRate12m == null ? '—' : `${s.winRate12m}%`} subtitle={`${s.lostCount12m} lost`} />
                <StatCard size="compact" icon={Inbox} turn={3} label="Requests" value={detail.inquiries.length} subtitle="latest 10 shown" />
              </div>
              <Tabs label="Customer details" items={TABS.map((t) => ({ id: t, label: t }))} activeId={tab} onChange={(t) => setTab(t as AccountTab)} />
              {tab === 'Opportunities' && <AccountOpportunities opportunities={detail.opportunities} onStage={changeStage} onOpenInquiry={nav.openInquiry} />}
              {tab === 'Activities' && <AccountActivities activities={detail.activities} onDone={(id) => void run(() => completeCrmActivity(jwtToken, id))} />}
              {tab === 'Contacts' && <AccountContacts contacts={detail.contacts} />}
              {tab === 'Win / loss' && <AccountLosses reasons={s.lossReasons12m} />}
              {tab === 'Requests' && <AccountRequests inquiries={detail.inquiries} onOpenInquiry={nav.openInquiry} />}
            </>
          )}
        </div>
      </div>

      {account && dialog?.kind === 'opportunity' ? (
        <AccountOpportunityDialog
          customer={account.name}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(f) => saveDialog(() => createCrmOpportunity(jwtToken, { customerId: account.id, name: f.name, estimatedValue: f.value || null, expectedCloseDate: f.close || null, currency: account.currency || 'USD' }))}
        />
      ) : null}
      {account && dialog?.kind === 'activity' ? (
        <AccountActivityDialog
          customer={account.name}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(f) => saveDialog(() => createCrmActivity(jwtToken, { customerId: account.id, type: f.type, subject: f.subject, dueAt: f.due || null }))}
        />
      ) : null}
      {dialog?.kind === 'lost' ? (
        <AccountLostDialog
          opportunity={dialog.opportunity}
          reasons={lossReasons}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(f) => saveDialog(() => updateCrmOpportunity(jwtToken, dialog.opportunity.id, { stage: 'LOST', lossReason: f.reason, lossNote: f.note }))}
        />
      ) : null}
    </CrmPage>
  );
};

function CustomerList({ q, onSearch, accounts, selectedId, onSelect }: { q: string; onSearch: (q: string) => void; accounts: CrmAccountRow[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <Card title="Customers">
      <Field label="Search customers" htmlFor="account-search"><Input id="account-search" placeholder="Search name or code" value={q} onChange={(e) => onSearch(e.target.value)} /></Field>
      <ul className="mt-3 max-h-64 divide-y divide-line overflow-auto xl:max-h-[70vh]">
        {accounts.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              aria-current={a.id === selectedId ? 'true' : undefined}
              onClick={() => onSelect(a.id)}
              className={`w-full rounded-field px-2.5 py-2.5 text-start ${a.id === selectedId ? 'bg-tint' : 'hover:bg-brand-50'}`}
            >
              <span className="block text-[14px] font-semibold text-ink">{a.name}</span>
              <span className="block text-[13px] text-muted">{a.code}{a.workflow === 'VIP' ? ' · VIP' : ''} · {a.openOpportunities} open · {moneyByCurrency(a.openByCurrency)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
