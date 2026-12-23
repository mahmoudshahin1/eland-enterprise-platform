import { httpClient } from '../../../api/httpClient';
import type { PackingItemView, PackingRule, PalletSettingView } from '../../../domain/packing/packingTypes';
import type { ContainerSafetyVersionView, DrumSafetyVersionView } from '../../../domain/stackingSafety/safetyTypes';

/** R13-7A: the Master Data screens' calls to /api/packing. No prices anywhere in these shapes. */

const BASE = '/api/packing';

export interface PackingAccessView {
  canRead: boolean;
  canEdit: boolean;
}

export interface PackingMaster {
  access: PackingAccessView;
  canApproveFootprint: boolean;
  rules: PackingRule[];
  items: Array<PackingItemView & { validTo?: string | null }>;
  pallet: PalletSettingView;
  palletHistory: PalletSettingView[];
  drums: Array<{ drumCode: string; drumType: string | null; description: string | null }>;
}

export type VersionRecord<T> = T & { id: string; verifiedBy: string | null; verifiedByName: string | null; verifiedAt: string | null; createdBy: string | null; createdAt: string };

export interface DrumSafetyList {
  access: PackingAccessView;
  drums: Array<{ drumCode: string; drumType: string | null; description: string | null; flangeMm: number | null; outerWidthMm: number | null; versions: Array<VersionRecord<DrumSafetyVersionView>> }>;
}

export interface ContainerSafetyList {
  access: PackingAccessView;
  containers: Array<{ typeCode: string; versions: Array<VersionRecord<ContainerSafetyVersionView>> }>;
}

type Body = Record<string, unknown>;
const code = encodeURIComponent;

export const packingMasterApi = {
  master: (token: string) => httpClient.get<PackingMaster>(`${BASE}/master`, { token }),
  addOption: (token: string, body: Body) => httpClient.post<PackingRule>(`${BASE}/options`, body, { token }),
  replaceOption: (token: string, id: string, body: Body) => httpClient.put<PackingRule>(`${BASE}/options/${code(id)}`, body, { token }),
  closeOption: (token: string, id: string) => httpClient.post<PackingRule>(`${BASE}/options/${code(id)}/close`, {}, { token }),
  saveItem: (token: string, body: Body) => httpClient.put<PackingItemView>(`${BASE}/items`, body, { token }),
  retireItem: (token: string, itemCode: string) => httpClient.post<unknown>(`${BASE}/items/${code(itemCode)}/retire`, {}, { token }),
  savePallet: (token: string, body: Body) => httpClient.put<PalletSettingView>(`${BASE}/pallet`, body, { token }),

  drumSafety: (token: string) => httpClient.get<DrumSafetyList>(`${BASE}/drum-safety`, { token }),
  addDrumVersion: (token: string, drumCode: string, body: Body) => httpClient.post<unknown>(`${BASE}/drum-safety/${code(drumCode)}/versions`, body, { token }),
  updateDrumDraft: (token: string, drumCode: string, versionNo: number, body: Body) => httpClient.put<unknown>(`${BASE}/drum-safety/${code(drumCode)}/versions/${versionNo}`, body, { token }),
  verifyDrum: (token: string, drumCode: string, versionNo: number) => httpClient.post<unknown>(`${BASE}/drum-safety/${code(drumCode)}/versions/${versionNo}/verify`, {}, { token }),
  retireDrum: (token: string, drumCode: string, versionNo: number) => httpClient.post<unknown>(`${BASE}/drum-safety/${code(drumCode)}/versions/${versionNo}/retire`, {}, { token }),

  containerSafety: (token: string) => httpClient.get<ContainerSafetyList>(`${BASE}/container-safety`, { token }),
  addContainerVersion: (token: string, typeCode: string, body: Body) => httpClient.post<unknown>(`${BASE}/container-safety/${code(typeCode)}/versions`, body, { token }),
  updateContainerDraft: (token: string, typeCode: string, versionNo: number, body: Body) => httpClient.put<unknown>(`${BASE}/container-safety/${code(typeCode)}/versions/${versionNo}`, body, { token }),
  verifyContainer: (token: string, typeCode: string, versionNo: number) => httpClient.post<unknown>(`${BASE}/container-safety/${code(typeCode)}/versions/${versionNo}/verify`, {}, { token }),
  retireContainer: (token: string, typeCode: string, versionNo: number) => httpClient.post<unknown>(`${BASE}/container-safety/${code(typeCode)}/versions/${versionNo}/retire`, {}, { token }),
};
