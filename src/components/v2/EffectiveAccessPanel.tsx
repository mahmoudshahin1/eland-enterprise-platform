import React, { useState } from 'react';
import { Check, Shield, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { EffectiveAccessResult } from '../../platform/security/effectiveAccess';
import { Badge, Button, Card, ErrorState, Field, Input, PageHeader } from '../ui';
import { V1InternalLink } from './v2Parts';
import { WithNavigator } from './V2Navigator';

interface Explanation {
  explanation?: string;
  result?: EffectiveAccessResult;
  profile?: { roles?: string[]; groups?: string[]; chain?: Record<string, unknown> };
}

/** "dataScope" is read as "Data scope". */
const words = (key: string) => {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};
const valueWords = (value: unknown) => (Array.isArray(value) ? value.join(', ') : value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)) || '—';

function Decision({ answer }: { answer: Explanation }) {
  const { result } = answer;
  if (!result) {
    return (
      <Card title="Decision">
        <p className="whitespace-pre-wrap text-[14px]">{answer.explanation}</p>
      </Card>
    );
  }
  return (
    <Card title={`Decision: ${result.code} (${result.allowed ? 'ALLOWED' : 'DENIED'})`}>
      <p className="rounded-field bg-brand-50 px-3 py-2 text-[14px] font-semibold">Permission: {result.permissionCode}</p>
      <ul className="mt-2 space-y-2">
        {result.reasons.map((reason, i) => {
          const passed = reason.outcome === 'pass';
          const Icon = passed ? Check : X;
          return (
            <li key={`${reason.layer}-${i}`} className={`flex items-start gap-2.5 rounded-field px-3 py-2 text-[14px] ${passed ? 'bg-success-50' : 'bg-error-50'}`}>
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${passed ? 'text-success-500' : 'text-error-600'}`} aria-hidden />
              <span className="min-w-0">
                <b className="font-semibold">
                  [{reason.layer}] {reason.outcome.toUpperCase()}
                </b>
                <span className="block text-[13px] text-muted">{reason.message}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Chain({ profile }: { profile: Explanation['profile'] }) {
  return (
    <Card title="Chain">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {Object.entries(profile?.chain || {}).map(([key, value]) => (
          <div key={key} className="min-w-0">
            <dt className="text-[13px] text-muted">{words(key)}</dt>
            <dd className="break-words text-[14px] font-semibold">{valueWords(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[13px] text-muted">
        Roles: {(profile?.roles || []).join(', ') || '—'} · Groups: {(profile?.groups || []).join(', ') || '—'}
      </p>
    </Card>
  );
}

/** Why a user may, or may not, take one action: each check with its answer. */
export function EffectiveAccessPanel() {
  const { jwtToken } = useAuth();
  const [userId, setUserId] = useState('');
  const [module, setModule] = useState('COMMERCIAL');
  const [resource, setResource] = useState('INQUIRY');
  const [action, setAction] = useState('VIEW');
  const [answer, setAnswer] = useState<Explanation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ userId, module, resource, action });
      const res = await fetch(`/api/v2/security/effective-access/explain?${params}`, {
        headers: jwtToken ? { Authorization: `Bearer ${jwtToken}` } : {},
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `Request failed (${res.status})`);
        setAnswer(null);
        return;
      }
      setAnswer(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Why does this user have access?"
        description={
          <>
            Explains EFFECTIVE ACCESS = auth ∩ roles ∩ scope ∩ ownership ∩ workflow ∩ field. Deny by default.
            <span className="mt-2 block">
              <Badge tone="info">Security</Badge>
            </span>
          </>
        }
        actions={<V1InternalLink />}
      />
      <WithNavigator>
        <Card
          footer={
            <div className="flex justify-end">
              <Button leadingIcon={Shield} onClick={run} disabled={busy || !userId}>
                {busy ? 'Evaluating…' : 'Explain access'}
              </Button>
            </div>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="User ID" htmlFor="access-user">
              <Input id="access-user" value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="User account id" />
            </Field>
            <Field label="Module" htmlFor="access-module">
              <Input id="access-module" value={module} onChange={(e) => setModule(e.target.value)} />
            </Field>
            <Field label="Resource" htmlFor="access-resource">
              <Input id="access-resource" value={resource} onChange={(e) => setResource(e.target.value)} />
            </Field>
            <Field label="Action" htmlFor="access-action">
              <Input id="access-action" value={action} onChange={(e) => setAction(e.target.value)} />
            </Field>
          </div>
        </Card>
        {error && <ErrorState title="The access could not be explained" message={error} />}
        {answer && (
          <>
            <Decision answer={answer} />
            <Chain profile={answer.profile} />
          </>
        )}
      </WithNavigator>
    </>
  );
}
