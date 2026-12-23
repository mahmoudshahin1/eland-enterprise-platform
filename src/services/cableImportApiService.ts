/** Client for the cable import (/api/cable-library): the template, the upload, the approval queue and the decision. R13-9. */
import { httpClient } from '../api/httpClient';
import type { CableImportBatchView, CableImportRowView } from '../domain/cableLibrary/cableImport';

export type { CableImportBatchView, CableImportRowView };

const BASE = '/api/cable-library';

export interface UploadedCableImport {
  batchId: string;
  fileName: string;
  rows: number;
  existingMaterials: number;
  managersNotified: number;
}

export interface CableImportDecisionResult {
  batchId: string;
  status: string;
  approved: number;
  rejected: number;
  createdCables: string[];
  notApplied: string[];
}

export const cableImportApi = {
  list: (token: string) => httpClient.get<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[] }>(`${BASE}/imports`, { token }),
  upload: (token: string, file: { fileName: string; contentBase64: string }) => httpClient.post<UploadedCableImport>(`${BASE}/imports`, file, { token }),
  decide: (token: string, batchId: string, input: { decision: 'APPROVE' | 'REJECT'; reason?: string; rowIds?: string[] }) =>
    httpClient.post<CableImportDecisionResult>(`${BASE}/imports/${encodeURIComponent(batchId)}/decision`, input, { token }),
  /** Saves the empty Excel template. */
  downloadTemplate: async (token: string) => {
    const { blob } = await httpClient.getBlob(`${BASE}/import-template.xlsx`, { token });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'cable-import-template.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  },
};
