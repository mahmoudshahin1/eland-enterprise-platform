/** Client for the cable import (/api/cable-library): the template, the upload, the approval queue and the decision. R13-9. */
import { httpClient } from '../api/httpClient';
import type { CableImportBatchView, CableImportRowView } from '../domain/cableLibrary/cableImport';
import type { ImportReviewBomLine, ImportReviewField, ImportRowReview } from '../domain/cableLibrary/cableImportReview';

export type { CableImportBatchView, CableImportRowView, ImportReviewBomLine, ImportReviewField, ImportRowReview };

const BASE = '/api/cable-library';

export interface UploadedCableImport {
  batchId: string;
  fileName: string;
  rows: number;
  existingMaterials: number;
  managersNotified: number;
  /** What the file held that was not read. */
  readNotes?: string[];
}

export interface CableImportDecisionResult {
  batchId: string;
  status: string;
  approved: number;
  rejected: number;
  createdCables: string[];
  notApplied: string[];
  /** R13-10A: the existing cables that got a new version from this decision. */
  versioned?: Array<{ materialNumber: string; versionNo: number | null; changedFields: string[] }>;
}

export const cableImportApi = {
  list: (token: string) => httpClient.get<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[] }>(`${BASE}/imports`, { token }),
  upload: (token: string, file: { fileName: string; contentBase64: string }) => httpClient.post<UploadedCableImport>(`${BASE}/imports`, file, { token }),
  review: (token: string, batchId: string) => httpClient.get<{ batchId: string; fingerprint: string; rows: ImportRowReview[] }>(`${BASE}/imports/${encodeURIComponent(batchId)}/review`, { token }),
  /** `fingerprint`: that of the review on the screen; the server approves only what it showed. */
  decide: (token: string, batchId: string, input: { decision: 'APPROVE' | 'REJECT'; reason?: string; rowIds?: string[] }, fingerprint?: string) =>
    httpClient.post<CableImportDecisionResult>(`${BASE}/imports/${encodeURIComponent(batchId)}/decision`, input, { token, ...(fingerprint ? { headers: { 'If-Match': fingerprint } } : {}) }),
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
