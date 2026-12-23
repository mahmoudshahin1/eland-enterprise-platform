/** Client for cable versions (R13-10A): the history of a cable (read only) and the quotation line's own version actions. */
import { httpClient } from '../api/httpClient';
import type { CableSnapshot, CableVersionDifference } from '../domain/cableVersions/cableVersionDiff';

export type { CableSnapshot, CableVersionDifference };

export interface CableVersionDto {
  id: string;
  materialNumber: string;
  versionNo: number;
  status: 'CURRENT' | 'SUPERSEDED';
  validFrom: string;
  validTo: string | null;
  reason: string;
  createdBy: string | null;
  sourceBatch: string | null;
  bomVersionNo: number | null;
  snapshot: CableSnapshot;
  usedByInquiryLines: number;
  usedByQuotationLines: number;
}

export interface CableVersionComparisonDto {
  materialNumber: string;
  from: CableVersionDto;
  to: CableVersionDto;
  differences: CableVersionDifference[];
  bomChanged: boolean;
}

export interface LineCableVersionDto {
  lineId: string;
  materialNumber: string | null;
  pinned: CableVersionDto | null;
  latest: CableVersionDto | null;
  isLatest: boolean;
  differences: CableVersionDifference[];
  bomChanged: boolean;
}

const LIBRARY = '/api/custom-cable-requests/library';
const enc = encodeURIComponent;

export const cableVersionApi = {
  list: (token: string, materialNumber: string) => httpClient.get<{ materialNumber: string; versions: CableVersionDto[] }>(`/api/cable-versions/${enc(materialNumber)}`, { token }).then((r) => r.versions),
  compare: (token: string, materialNumber: string, from: number, to: number) =>
    httpClient.get<CableVersionComparisonDto>(`/api/cable-versions/${enc(materialNumber)}/compare?from=${from}&to=${to}`, { token }),
  forLine: (token: string, inquiryId: string, lineId: string) =>
    httpClient.get<LineCableVersionDto>(`${LIBRARY}/quotations/${enc(inquiryId)}/lines/${enc(lineId)}/cable-version`, { token }),
  useLatest: (token: string, inquiryId: string, lineId: string, expectedLatestVersionNo: number) =>
    httpClient.post<unknown>(`${LIBRARY}/quotations/${enc(inquiryId)}/lines/${enc(lineId)}/cable-version/use-latest`, { expectedLatestVersionNo }, { token }),
};
