import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import {
  createOrgTeamApi,
  fetchOrgStructure,
  linkOrgTeamCustomerApi,
  removeOrgTeamMemberApi,
  setOrgTeamMemberApi,
  unlinkOrgTeamCustomerApi,
  type OrgDepartmentCodeDto,
  type OrgPositionDto,
  type OrgStructureDto,
  type OrgTeamView,
} from '../../../services/orgStructureApiService';

const POSITIONS: Array<{ value: OrgPositionDto; label: string }> = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'SUPERVISOR', label: 'Supervisor' },
  { value: 'ENGINEER', label: 'Engineer' },
];

const control = 'h-9 rounded-none border border-slate-300 bg-white px-2 text-xs';
const button = 'h-9 rounded-none border px-3 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50';
const primary = `${button} border-brand-600 bg-brand-600 text-white hover:bg-brand-700`;
const iconButton = 'inline-flex h-8 w-8 items-center justify-center rounded-none border border-slate-300 bg-white text-slate-600 hover:bg-red-50 hover:text-red-700';

const TeamCard: React.FC<{
  team: OrgTeamView;
  data: OrgStructureDto;
  onChange: (work: () => Promise<unknown>) => void;
  token: string | null;
}> = ({ team, data, onChange, token }) => {
  const [userId, setUserId] = useState('');
  const [position, setPosition] = useState<OrgPositionDto>('ENGINEER');
  const [customerId, setCustomerId] = useState('');
  const memberIds = new Set(team.members.map((m) => m.userId));
  const linkedIds = new Set(team.customers.map((c) => c.customerId));

  return (
    <div className="space-y-3 rounded-none border border-slate-200 bg-white p-3">
      <h4 className="text-xs font-bold text-slate-900">
        {team.name} <span className="font-mono text-[10px] font-normal text-slate-500">{team.code}</span>
      </h4>

      <div className="space-y-1.5">
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Members</p>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
              <th className="py-1 font-semibold">Name</th>
              <th className="py-1 font-semibold">Position</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {team.members.length === 0 && (
              <tr>
                <td colSpan={3} className="py-2 text-slate-500">
                  No members yet.
                </td>
              </tr>
            )}
            {team.members.map((member) => (
              <tr key={member.userId} className="border-b border-slate-100">
                <td className="py-1.5">
                  {member.name}
                  <span className="ml-1 text-[10px] text-slate-500">{member.email}</span>
                </td>
                <td className="py-1.5">
                  <select
                    className={control}
                    value={member.position}
                    aria-label={`Position of ${member.name}`}
                    onChange={(e) => onChange(() => setOrgTeamMemberApi(token, team.id, { userId: member.userId, position: e.target.value as OrgPositionDto }))}
                  >
                    {POSITIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1.5 text-right">
                  <button type="button" className={iconButton} aria-label={`Remove ${member.name}`} onClick={() => onChange(() => removeOrgTeamMemberApi(token, team.id, member.userId))}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-1.5">
          <select className={`${control} min-w-[12rem]`} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="User to add">
            <option value="">Select user…</option>
            {data.users.filter((u) => !memberIds.has(u.id)).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select className={control} value={position} onChange={(e) => setPosition(e.target.value as OrgPositionDto)} aria-label="Position">
            {POSITIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={primary}
            disabled={!userId}
            onClick={() => {
              onChange(() => setOrgTeamMemberApi(token, team.id, { userId, position }));
              setUserId('');
            }}
          >
            <Plus className="mr-1 inline h-3.5 w-3.5" />
            Add member
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Customers</p>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
              <th className="py-1 font-semibold">Code</th>
              <th className="py-1 font-semibold">Name</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {team.customers.length === 0 && (
              <tr>
                <td colSpan={3} className="py-2 text-slate-500">
                  No customers linked.
                </td>
              </tr>
            )}
            {team.customers.map((customer) => (
              <tr key={customer.customerId} className="border-b border-slate-100">
                <td className="py-1.5 font-mono">{customer.code}</td>
                <td className="py-1.5">{customer.name}</td>
                <td className="py-1.5 text-right">
                  <button type="button" className={iconButton} aria-label={`Unlink ${customer.name}`} onClick={() => onChange(() => unlinkOrgTeamCustomerApi(token, team.id, customer.customerId))}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-1.5">
          <select className={`${control} min-w-[14rem]`} value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-label="Customer to link">
            <option value="">Select customer…</option>
            {data.customers.filter((c) => !linkedIds.has(c.id)).map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={primary}
            disabled={!customerId}
            onClick={() => {
              onChange(() => linkOrgTeamCustomerApi(token, team.id, customerId));
              setCustomerId('');
            }}
          >
            <Plus className="mr-1 inline h-3.5 w-3.5" />
            Link customer
          </button>
        </div>
      </div>
    </div>
  );
};

/** System administrators place existing users in teams and link customers to them. */
export const OrganizationAdmin: React.FC<{ token: string | null }> = ({ token }) => {
  const [data, setData] = useState<OrgStructureDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTeam, setNewTeam] = useState<{ departmentCode: OrgDepartmentCodeDto; code: string; name: string }>({
    departmentCode: 'TECHNICAL_OFFICE',
    code: '',
    name: '',
  });

  const load = useCallback(async () => {
    try {
      setData(await fetchOrgStructure(token));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the organization structure.');
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = (work: () => Promise<unknown>) => {
    work()
      .then(() => load())
      .catch((err) => setError(err instanceof Error ? err.message : 'The change failed.'));
  };

  return (
    <section aria-label="Organization" className="space-y-4">
      {error && (
        <p role="alert" className="flex items-start gap-1.5 rounded-none border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-2 rounded-none border border-slate-200 bg-white p-3">
        <label className="text-[11px] font-semibold text-slate-700">
          Department
          <select
            className={`${control} mt-1 block`}
            value={newTeam.departmentCode}
            onChange={(e) => setNewTeam({ ...newTeam, departmentCode: e.target.value as OrgDepartmentCodeDto })}
          >
            {(data?.departments || []).map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-700">
          Team code
          <input className={`${control} mt-1 block font-mono`} value={newTeam.code} onChange={(e) => setNewTeam({ ...newTeam, code: e.target.value })} placeholder="TO_TEAM_A" />
        </label>
        <label className="text-[11px] font-semibold text-slate-700">
          Team name
          <input className={`${control} mt-1 block`} value={newTeam.name} onChange={(e) => setNewTeam({ ...newTeam, name: e.target.value })} placeholder="TO Team A" />
        </label>
        <button
          type="button"
          className={primary}
          disabled={!newTeam.code.trim() || !newTeam.name.trim()}
          onClick={() => {
            change(() => createOrgTeamApi(token, newTeam));
            setNewTeam({ ...newTeam, code: '', name: '' });
          }}
        >
          <Plus className="mr-1 inline h-3.5 w-3.5" />
          Create team
        </button>
      </div>

      {(data?.departments || []).map((department) => (
        <div key={department.code} className="space-y-2">
          <h3 className="text-sm font-bold text-slate-900">{department.name}</h3>
          {department.teams.length === 0 && <p className="text-xs text-slate-500">No teams in this department yet.</p>}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {department.teams.map((team) => (
              <TeamCard key={team.id} team={team} data={data!} onChange={change} token={token} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
};
