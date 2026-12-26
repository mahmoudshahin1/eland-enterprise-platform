/** Administration > Roles & Permissions: the roles, what each may do, and who holds it. */
import React, { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { Button, Card, EmptyState, FormModal, Table, TBody, Td, Textarea, Th, THead, Field } from '../../ui';
import { ConfirmDialog, Failure, Initials, InputField, StateBadge, type Question } from './AdminParts';
import type { PermissionRow } from './adminTypes';
import type { AdministrationData } from './useAdministrationData';

const EMPTY_ROLE = { code: '', name: '', description: '' };
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const permissionCode = (p: PermissionRow) => `${p.module}:${p.resource}:${p.action}`;

/** The permissions with those of one module together, in the order the modules first come. */
function byModule(catalog: PermissionRow[]): PermissionRow[] {
  const modules = new Map<string, PermissionRow[]>();
  for (const row of catalog) modules.set(row.module, [...(modules.get(row.module) || []), row]);
  return [...modules.values()].flat();
}

export const RolesTab: React.FC<{ admin: AdministrationData }> = ({ admin }) => {
  const { api, busy, error, runAction } = admin;
  const { rows, catalog, selected, select, detail, allowed, setAllowed, canAssign } = admin.roles;
  const [form, setForm] = useState<typeof EMPTY_ROLE | null>(null);
  const [refused, setRefused] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);

  const askSwitch = () =>
    setQuestion({
      title: detail.isActive ? 'Deactivate role' : 'Activate role',
      subject: detail.name,
      body: 'Roles referenced by users are deactivated, not deleted.',
      onConfirm: () =>
        void runAction(async () => {
          await api(`/api/admin/roles/${detail.id}/${detail.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' });
        }).finally(() => setQuestion(null)),
    });
  const savePermissions = () =>
    void runAction(async () => {
      await api(`/api/admin/roles/${detail.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({
          permissions: [...allowed].map((code) => {
            const [module, resource, action] = code.split(':');
            return { module, resource, action };
          }),
        }),
      });
    });
  const toggle = (code: string) => {
    const next = new Set(allowed);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setAllowed(next);
  };

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <Card
        title="Roles"
        action={
          <Button size="sm" variant="secondary" leadingIcon={Plus} onClick={() => { setRefused(false); setForm(EMPTY_ROLE); }}>
            Create role
          </Button>
        }
      >
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="py-1">
              <button type="button" aria-pressed={selected === r.id} onClick={() => select(r.id)} className={`w-full rounded-field px-3 py-2 text-left ${selected === r.id ? 'bg-tint' : 'hover:bg-brand-50'}`}>
                <span className="block text-[14px] font-semibold text-ink">{r.name}</span>
                <span className="eq-muted block break-words">
                  {r.code} · {r.isActive ? 'Active' : 'Inactive'} · {counted(r.userCount, 'user')} · {counted(r.permissionCount, 'permission')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>

      {!detail && <EmptyState title="Select a role to view the permission matrix." />}
      {detail && (
        <div className="min-w-0 space-y-4">
          <Card
            title={
              <span className="flex flex-wrap items-center gap-2">
                {detail.name} <StateBadge state={detail.isActive ? 'ACTIVE' : 'INACTIVE'} />
              </span>
            }
            subtitle={detail.description}
            action={
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={askSwitch}>
                  {detail.isActive ? 'Deactivate' : 'Activate'}
                </Button>
                {canAssign && (
                  <Button size="sm" leadingIcon={Check} disabled={busy} onClick={savePermissions}>
                    Save permissions
                  </Button>
                )}
              </span>
            }
            flushBody
          >
            <Table className="mt-3 border-0 shadow-none">
              <THead>
                <tr>
                  <Th>Module</Th>
                  <Th>Resource</Th>
                  <Th>Action</Th>
                  <Th>Allowed</Th>
                </tr>
              </THead>
              <TBody>
                {byModule(catalog).map((p) => {
                  const code = permissionCode(p);
                  return (
                    <tr key={code}>
                      <Td className="font-semibold">{p.module}</Td>
                      <Td>{p.resource}</Td>
                      <Td>{p.action}</Td>
                      <Td>
                        <input type="checkbox" className="h-4 w-4" aria-label={`${p.module} ${p.resource} ${p.action}`} disabled={!canAssign} checked={allowed.has(code)} onChange={() => toggle(code)} />
                      </Td>
                    </tr>
                  );
                })}
              </TBody>
            </Table>
          </Card>
          <Card title="Users with this role">
            {(detail.users || []).length === 0 && <p className="eq-muted">None assigned.</p>}
            <ul className="divide-y divide-line">
              {(detail.users || []).map((u: any) => (
                <li key={u.id} className="flex items-center gap-3 py-2.5 text-[14px]">
                  <Initials name={u.fullName} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{u.fullName}</span>
                    <span className="eq-muted block break-all">{u.email}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <FormModal
        open={form !== null}
        onClose={() => setForm(null)}
        title="Create role"
        widthClassName="max-w-md"
        footer={
          <Button
            leadingIcon={Check}
            disabled={busy}
            onClick={() =>
              void runAction(async () => {
                await api('/api/admin/roles', { method: 'POST', body: JSON.stringify(form) });
                setForm(null);
              }).then((ok) => setRefused(!ok))
            }
          >
            Create
          </Button>
        }
      >
        {form && (
          <>
            {refused && <Failure message={error} />}
            <InputField label="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            <InputField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Field label="Description" htmlFor="new-role-description">
              <Textarea id="new-role-description" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
          </>
        )}
      </FormModal>
      <ConfirmDialog question={question} busy={busy} onClose={() => setQuestion(null)} />
    </div>
  );
};
