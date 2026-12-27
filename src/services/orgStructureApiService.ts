import { httpClient } from '../api/httpClient';

export type OrgPositionDto = 'MANAGER' | 'SUPERVISOR' | 'ENGINEER';
export type OrgDepartmentCodeDto = 'TECHNICAL_OFFICE' | 'SALES' | 'COSTING' | 'PROCUREMENT' | 'PLANNING' | 'FINANCE';
export type OrgRegionDto = 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA';

export interface OrgMeView {
  visibility: 'unrestricted' | 'teams' | 'own';
  isSupervisor: boolean;
  coworkers: Array<{ userId: string; name: string }>;
}

export interface OrgTeamView {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  marketRegion: OrgRegionDto | null;
  members: Array<{ userId: string; name: string; email: string; position: OrgPositionDto }>;
  customers: Array<{ customerId: string; code: string; name: string }>;
}

export interface OrgStructureDto {
  departments: Array<{ code: OrgDepartmentCodeDto; name: string; teams: OrgTeamView[] }>;
  users: Array<{ id: string; name: string; email: string }>;
  customers: Array<{ id: string; code: string; name: string }>;
}

const BASE = '/api/org';

export const fetchOrgMe = (token: string | null): Promise<OrgMeView> => httpClient.get<OrgMeView>(`${BASE}/me`, { token });

export async function fetchTeamEngineers(token: string | null): Promise<Array<{ userId: string; name: string }>> {
  const data = await httpClient.get<{ engineers: Array<{ userId: string; name: string }> }>(`${BASE}/team-engineers`, { token });
  return data.engineers;
}

export const fetchOrgStructure = (token: string | null): Promise<OrgStructureDto> =>
  httpClient.get<OrgStructureDto>(`${BASE}/structure`, { token });

export const createOrgTeamApi = (token: string | null, input: { departmentCode: OrgDepartmentCodeDto; code: string; name: string }) =>
  httpClient.post<{ id: string }>(`${BASE}/teams`, input, { token });

export const setOrgTeamRegionApi = (token: string | null, teamId: string, marketRegion: OrgRegionDto | null) =>
  httpClient.put<{ ok: true }>(`${BASE}/teams/${encodeURIComponent(teamId)}/region`, { marketRegion }, { token });

export const setOrgTeamMemberApi = (token: string | null, teamId: string, input: { userId: string; position: OrgPositionDto }) =>
  httpClient.put<{ ok: true }>(`${BASE}/teams/${encodeURIComponent(teamId)}/members`, input, { token });

export const removeOrgTeamMemberApi = (token: string | null, teamId: string, userId: string) =>
  httpClient.del<{ ok: true }>(`${BASE}/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, { token });

export const linkOrgTeamCustomerApi = (token: string | null, teamId: string, customerId: string) =>
  httpClient.put<{ ok: true }>(`${BASE}/teams/${encodeURIComponent(teamId)}/customers`, { customerId }, { token });

export const unlinkOrgTeamCustomerApi = (token: string | null, teamId: string, customerId: string) =>
  httpClient.del<{ ok: true }>(`${BASE}/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}`, { token });
