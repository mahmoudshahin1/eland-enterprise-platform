import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  createOrgTeamApi,
  fetchOrgStructure,
  linkOrgTeamCustomerApi,
  removeOrgTeamMemberApi,
  setOrgTeamMemberApi,
  setOrgTeamRegionApi,
  type OrgRegionDto,
  unlinkOrgTeamCustomerApi,
  type OrgDepartmentCodeDto,
  type OrgPositionDto,
  type OrgStructureDto,
  type OrgTeamView,
} from '../../../services/orgStructureApiService';
import { Badge, Button, Card, EmptyState, LoadingState, Select, Table, TBody, Tabs, Td, Th, THead } from '../../ui';
import { Failure, Initials, InputField, SelectField } from './AdminParts';
import { MARKET_REGIONS, REGION_LABEL } from '../../../domain/quotationFlow';

const POSITIONS: Array<{ value: OrgPositionDto; label: string }> = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'SUPERVISOR', label: 'Supervisor' },
  { value: 'ENGINEER', label: 'Engineer' },
];

const RemoveButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <Button size="sm" variant="tertiary" aria-label={label} onClick={onClick}>
    <Trash2 className="h-4 w-4" aria-hidden />
  </Button>
);

const TeamCard: React.FC<{
  team: OrgTeamView;
  data: OrgStructureDto;
  onChange: (work: () => Promise<unknown>) => void;
  token: string | null;
  /** Sales and Technical Office teams serve a market region. */
  regional: boolean;
}> = ({ team, data, onChange, token, regional }) => {
  const [userId, setUserId] = useState('');
  const [position, setPosition] = useState<OrgPositionDto>('ENGINEER');
  const [customerId, setCustomerId] = useState('');
  const memberIds = new Set(team.members.map((m) => m.userId));
  const linkedIds = new Set(team.customers.map((c) => c.customerId));

  return (
    <Card title={team.name} subtitle={team.code} flushBody>
      {regional && (
        <div className="px-[18px] pt-3">
          <SelectField
            label="Market region"
            aria-label={`Market region of ${team.name}`}
            wrapClassName="max-w-[16rem]"
            value={team.marketRegion ?? ''}
            onChange={(e) => onChange(() => setOrgTeamRegionApi(token, team.id, (e.target.value || null) as OrgRegionDto | null))}
          >
            <option value="">Every region</option>
            {MARKET_REGIONS.map((r) => (
              <option key={r} value={r}>
                {REGION_LABEL[r]}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      <section aria-label={`Members of ${team.name}`}>
        <h4 className="px-[18px] pt-3 text-[14px] font-semibold text-ink">Members</h4>
        <div className="flex flex-wrap items-end gap-2 px-[18px] pt-2">
          <SelectField label="User to add" aria-label="User to add" wrapClassName="min-w-[12rem] flex-1" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Select user…</option>
            {data.users.filter((u) => !memberIds.has(u.id)).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="Position" aria-label="Position" wrapClassName="w-36" value={position} onChange={(e) => setPosition(e.target.value as OrgPositionDto)}>
            {POSITIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </SelectField>
          <Button
            variant="secondary"
            leadingIcon={Plus}
            disabled={!userId}
            onClick={() => {
              onChange(() => setOrgTeamMemberApi(token, team.id, { userId, position }));
              setUserId('');
            }}
          >
            Add member
          </Button>
        </div>
        <Table className="mt-3 border-0 shadow-none">
          <THead>
            <tr>
              <Th>Name</Th>
              <Th>Position</Th>
              <Th aria-label="Actions" />
            </tr>
          </THead>
          <TBody>
            {team.members.length === 0 && (
              <tr>
                <Td colSpan={3} className="text-muted">
                  No members yet.
                </Td>
              </tr>
            )}
            {team.members.map((member) => (
              <tr key={member.userId}>
                <Td>
                  <span className="flex items-center gap-2.5">
                    <Initials name={member.name} />
                    <span className="min-w-0">
                      <span className="block font-semibold">{member.name}</span>
                      <span className="block break-all text-[12px] text-muted">{member.email}</span>
                    </span>
                  </span>
                </Td>
                <Td>
                  <Select
                    className="min-w-[8rem]"
                    value={member.position}
                    aria-label={`Position of ${member.name}`}
                    onChange={(e) => onChange(() => setOrgTeamMemberApi(token, team.id, { userId: member.userId, position: e.target.value as OrgPositionDto }))}
                  >
                    {POSITIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </Select>
                </Td>
                <Td className="text-right">
                  <RemoveButton label={`Remove ${member.name}`} onClick={() => onChange(() => removeOrgTeamMemberApi(token, team.id, member.userId))} />
                </Td>
              </tr>
            ))}
          </TBody>
        </Table>
      </section>

      <section aria-label={`Customers of ${team.name}`} className="border-t border-line">
        <h4 className="px-[18px] pt-4 text-[14px] font-semibold text-ink">Customers</h4>
        <div className="flex flex-wrap items-end gap-2 px-[18px] pt-2">
          <SelectField label="Customer to link" aria-label="Customer to link" wrapClassName="min-w-[14rem] flex-1" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Select customer…</option>
            {data.customers.filter((c) => !linkedIds.has(c.id)).map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </SelectField>
          <Button
            variant="secondary"
            leadingIcon={Plus}
            disabled={!customerId}
            onClick={() => {
              onChange(() => linkOrgTeamCustomerApi(token, team.id, customerId));
              setCustomerId('');
            }}
          >
            Link customer
          </Button>
        </div>
        <Table className="mt-3 border-0 shadow-none">
          <THead>
            <tr>
              <Th>Code</Th>
              <Th>Name</Th>
              <Th aria-label="Actions" />
            </tr>
          </THead>
          <TBody>
            {team.customers.length === 0 && (
              <tr>
                <Td colSpan={3} className="text-muted">
                  No customers linked.
                </Td>
              </tr>
            )}
            {team.customers.map((customer) => (
              <tr key={customer.customerId}>
                <Td className="font-semibold">{customer.code}</Td>
                <Td>{customer.name}</Td>
                <Td className="text-right">
                  <RemoveButton label={`Unlink ${customer.name}`} onClick={() => onChange(() => unlinkOrgTeamCustomerApi(token, team.id, customer.customerId))} />
                </Td>
              </tr>
            ))}
          </TBody>
        </Table>
      </section>
    </Card>
  );
};

/** System administrators place existing users in teams and link customers to them. */
export const OrganizationAdmin: React.FC<{ token: string | null }> = ({ token }) => {
  const [data, setData] = useState<OrgStructureDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<string>('TECHNICAL_OFFICE');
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

  const departments = data?.departments || [];
  const current = departments.some((d) => d.code === shown) ? shown : (departments[0]?.code ?? '');

  return (
    <section aria-label="Organization" className="space-y-4">
      <Failure message={error} />

      <Card title="Create team">
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_auto]">
          <SelectField label="Department" value={newTeam.departmentCode} onChange={(e) => setNewTeam({ ...newTeam, departmentCode: e.target.value as OrgDepartmentCodeDto })}>
            {departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <InputField label="Team code" value={newTeam.code} onChange={(e) => setNewTeam({ ...newTeam, code: e.target.value })} placeholder="TO_TEAM_A" />
          <InputField label="Team name" value={newTeam.name} onChange={(e) => setNewTeam({ ...newTeam, name: e.target.value })} placeholder="TO Team A" />
          <Button
            leadingIcon={Plus}
            className="justify-self-start"
            disabled={!newTeam.code.trim() || !newTeam.name.trim()}
            onClick={() => {
              change(() => createOrgTeamApi(token, newTeam));
              setShown(newTeam.departmentCode);
              setNewTeam({ ...newTeam, code: '', name: '' });
            }}
          >
            Create team
          </Button>
        </div>
      </Card>

      {!data && !error && <LoadingState text="Loading the teams…" />}
      {departments.length > 0 && (
        <Tabs
          label="Departments"
          activeId={current}
          onChange={setShown}
          items={departments.map((d) => ({ id: d.code, label: <>{d.name}{d.teams.length > 0 && <Badge>{d.teams.length}</Badge>}</> }))}
        />
      )}
      {/* Every department stays on the page, so a half-made choice in one is still there when the reader comes back to it. */}
      {departments.map((department) => (
        <div key={department.code} hidden={department.code !== current}>
          {department.teams.length === 0 && <EmptyState title="No teams in this department yet." />}
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {department.teams.map((team) => (
              <TeamCard key={team.id} team={team} data={data!} onChange={change} token={token} regional={department.code === 'SALES' || department.code === 'TECHNICAL_OFFICE'} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
};
