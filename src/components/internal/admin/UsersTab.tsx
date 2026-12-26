/** Administration > Users: the filters, the list and what an administrator does to one user. */
import React, { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { formatProfileDateTime } from '../../../domain/userProfileView';
import { UserIdentityText } from '../../common/UserIdentityText';
import { RegionCoverageBanner } from '../RegionCoverageBanner';
import { Badge, Button, Card, Modal, Row, RowList, Table, TBody, Td, Th, THead, Tr } from '../../ui';
import { ConfirmDialog, Initials, InputField, SelectField, StateBadge, stateRowTone, type Question } from './AdminParts';
import type { SafeUser } from './adminTypes';
import { CreateUserDialog, EditUserDialog } from './UserDialogs';
import type { AdministrationData } from './useAdministrationData';

const COLUMNS = ['Name', 'Email', 'Department / Section', 'Customer', 'Roles', 'Status', 'Last login', 'Actions'];

const Identity: React.FC<{ user: SafeUser }> = ({ user }) => (
  <span className="flex min-w-0 items-center gap-2.5">
    <Initials name={user.fullName} />
    <UserIdentityText fullName={user.fullName} role={user.roles?.[0] || user.role} jobTitle={user.jobTitle} nameClassName="text-[14px] font-semibold text-ink" titleClassName="text-[12px] text-muted" />
  </span>
);

const Placement: React.FC<{ user: SafeUser; testId?: string }> = ({ user, testId }) => (
  <>
    {user.department || '—'}
    {user.section ? ` / ${user.section}` : ''}
    <span className="flex flex-wrap gap-1">
      {user.isTechnicalOfficeDepartmentHead && <Badge tone="info">TO Head</Badge>}
      {user.isTechnicalOfficeSectionHead && (
        <span data-testid={testId}>
          <Badge tone="info">TO Section Head</Badge>
        </span>
      )}
      {user.isHeadOfSales && <Badge tone="info">Head of Sales</Badge>}
    </span>
  </>
);

export const UsersTab: React.FC<{ token: string | null; admin: AdministrationData }> = ({ token, admin }) => {
  const { api, busy, error, runAction, roles, users: list } = admin;
  const { rows: users, filters } = list;
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<SafeUser | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const ask = (user: SafeUser, title: string, body: string, work: () => Promise<void>) =>
    setQuestion({ title, subject: user.fullName, body, onConfirm: () => void runAction(work).finally(() => setQuestion(null)) });
  const post = (user: SafeUser, step: string) => async () => {
    await api(`/api/admin/users/${user.id}/${step}`, { method: 'POST' });
  };

  const actions = (u: SafeUser) => (
    <span className="flex flex-wrap items-center gap-1 md:flex-nowrap">
      <Button size="sm" variant="secondary" leadingIcon={Pencil} onClick={() => setEditUser(u)}>
        Edit
      </Button>
      <Button
        size="sm"
        variant="tertiary"
        onClick={() =>
          ask(u, u.isActive ? 'Deactivate user' : 'Activate user', `${u.email} will be ${u.isActive ? 'prevented from signing in' : 'allowed to sign in'}.`, post(u, u.isActive ? 'deactivate' : 'activate'))
        }
      >
        {u.isActive ? 'Deactivate' : 'Activate'}
      </Button>
      <Button size="sm" variant="tertiary" onClick={() => ask(u, u.isLocked ? 'Unlock user' : 'Lock user', `${u.email} will be ${u.isLocked ? 'unlocked' : 'locked'}.`, post(u, u.isLocked ? 'unlock' : 'lock'))}>
        {u.isLocked ? 'Unlock' : 'Lock'}
      </Button>
      <Button
        size="sm"
        variant="tertiary"
        className="whitespace-nowrap"
        onClick={() =>
          ask(u, 'Issue password reset', 'This user gets a one-time code by e-mail to choose a new password. If this server does not send e-mail, the code is shown to you once, to hand over.', async () => {
            const r = await api(`/api/admin/users/${u.id}/reset-password`, { method: 'POST' });
            setResetNotice(
              r.emailed
                ? 'The code was sent to this user by e-mail. It works for 60 minutes.'
                : r.resetToken
                  ? `This server does not send e-mail yet. Give this one-time code to the user (shown once, works for 60 minutes). They enter it under "Forgot password", "I already have a code": ${r.resetToken}`
                  : 'The code could not be sent. The account is closed, or this server does not send e-mail yet and only the system administrator may hand over a code.'
            );
          })
        }
      >
        Reset password
      </Button>
    </span>
  );
  const none = busy ? 'Loading users…' : 'No users match the current filters.';

  return (
    <div className="space-y-4">
      <RegionCoverageBanner token={token as string} reloadKey={users.filter((u) => u.isActive !== false).length} />

      <Card>
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-[1.6fr_repeat(5,1fr)_auto]">
          <InputField label="Search" value={filters.q} onChange={(e) => list.setQ(e.target.value)} placeholder="Search name, email, department" />
          <SelectField label="Status" value={filters.status} onChange={(e) => list.setStatus(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="LOCKED">Locked</option>
          </SelectField>
          <InputField label="Role code" value={filters.role} onChange={(e) => list.setRole(e.target.value)} placeholder="Role code" />
          <InputField label="Department" value={filters.department} onChange={(e) => list.setDepartment(e.target.value)} placeholder="Department" />
          <InputField label="Customer id" value={filters.customer} onChange={(e) => list.setCustomer(e.target.value)} placeholder="Customer id" />
          <SelectField label="Sort" value={filters.sort} onChange={(e) => list.setSort(e.target.value)}>
            <option value="createdAt">Newest</option>
            <option value="fullName">Name</option>
            <option value="email">Email</option>
            <option value="lastLoginAt">Last login</option>
          </SelectField>
          <Button leadingIcon={Plus} className="lg:justify-self-start" onClick={() => setCreateOpen(true)}>
            Create
          </Button>
        </div>
      </Card>

      <Card
        title={`${list.total} users`}
        flushBody
        footer={
          <div className="flex items-center justify-end gap-2 text-[14px] text-muted">
            <Button size="sm" variant="secondary" disabled={list.page <= 1} onClick={list.previousPage}>
              Previous
            </Button>
            <span>
              Page {list.page} / {list.pageCount}
            </span>
            <Button size="sm" variant="secondary" disabled={list.page >= list.pageCount} onClick={list.nextPage}>
              Next
            </Button>
          </div>
        }
      >
        <RowList label="Users" className="p-3 md:hidden">
          {users.length === 0 && <li className="eq-muted px-1 py-4 text-center">{none}</li>}
          {users.map((u) => (
            <Row key={`m-${u.id}`} className="space-y-2 text-[14px]" tone={stateRowTone(u.status)}>
              <div className="flex items-start justify-between gap-2">
                <Identity user={u} />
                <StateBadge state={u.status} />
              </div>
              <p className="break-all text-muted">{u.email}</p>
              <div className="text-muted">
                <Placement user={u} />
              </div>
              {actions(u)}
            </Row>
          ))}
        </RowList>

        <div className="hidden md:block">
          <Table raised minWidth={1180} className="mt-1 border-0 shadow-none">
            <THead>
              <tr>
                {COLUMNS.map((h) => (
                  <Th key={h}>{h}</Th>
                ))}
              </tr>
            </THead>
            <TBody>
              {users.length === 0 && (
                <tr>
                  <Td colSpan={COLUMNS.length} className="py-8 text-center">
                    {none}
                  </Td>
                </tr>
              )}
              {users.map((u) => (
                <Tr key={u.id} tone={stateRowTone(u.status)}>
                  <Td>
                    <Identity user={u} />
                  </Td>
                  <Td>{u.email}</Td>
                  <Td>
                    <Placement user={u} testId="section-head-badge" />
                  </Td>
                  <Td>{u.customerId || '—'}</Td>
                  <Td className="text-[13px]">{(u.roles || []).join(', ') || u.role || '—'}</Td>
                  <Td>
                    <StateBadge state={u.status} />
                  </Td>
                  <Td>{u.lastLoginAt ? formatProfileDateTime(u.lastLoginAt) : 'Never'}</Td>
                  <Td>{actions(u)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      </Card>

      {createOpen && (
        <CreateUserDialog
          roles={roles.rows}
          error={error}
          busy={busy}
          onClose={() => setCreateOpen(false)}
          onCreate={(form) =>
            runAction(async () => {
              await api('/api/admin/users', { method: 'POST', body: JSON.stringify(form) });
              setCreateOpen(false);
            })
          }
        />
      )}

      {editUser && (
        <EditUserDialog
          user={editUser}
          users={users}
          roles={roles.rows}
          error={error}
          busy={busy}
          onClose={() => setEditUser(null)}
          onRemoveRole={async (code) => {
            await api(`/api/admin/users/${editUser.id}/roles/${encodeURIComponent(code)}`, { method: 'DELETE' });
            setEditUser((prev) => (prev ? { ...prev, roles: (prev.roles || []).filter((r) => r !== code) } : prev));
            await list.reload();
          }}
          onSave={(payload, roleCode) =>
            runAction(async () => {
              await api(`/api/admin/users/${editUser.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
              if (roleCode && !(editUser.roles || []).includes(roleCode)) {
                await api(`/api/admin/users/${editUser.id}/roles`, { method: 'POST', body: JSON.stringify({ roleCode }) });
              }
              setEditUser(null);
            })
          }
        />
      )}

      <ConfirmDialog question={question} busy={busy} onClose={() => setQuestion(null)} />
      <Modal
        open={resetNotice !== null}
        onClose={() => {
          // The ticket is shown once: a press beside the box must not lose it.
          if (window.confirm('Close this message? It is shown only once.')) setResetNotice(null);
        }}
        title="Issue password reset" widthClassName="max-w-md" footer={<Button onClick={() => setResetNotice(null)}>OK</Button>}>
        <p className="break-words text-[14px] text-ink" role="status">
          {resetNotice}
        </p>
      </Modal>
    </div>
  );
};
