/** Client for the cable import (/api/cable-library): the template, the upload, the approval queue and the decision. R13-9. */
import { httpClient } from '../api/httpClient';
import type { CableImportBatchView, CableImportRowView, CableImportTdsView, CableImportUnmatchedTds } from '../domain/cableLibrary/cableImport';
import type { ImportReviewBomLine, ImportReviewField, ImportRowReview } from '../domain/cableLibrary/cableImportReview';
import type {
  CableImportCableDrumView, CableImportDrumView, ImportCableDrumLine, ImportCableDrumReview, ImportDrumReview, ImportDrumReviewField,
} from '../domain/cableLibrary/importDrumReview';

export type { CableImportBatchView, CableImportRowView, CableImportTdsView, CableImportUnmatchedTds, ImportReviewBomLine, ImportReviewField, ImportRowReview };
export type { CableImportCableDrumView, CableImportDrumView, ImportCableDrumLine, ImportCableDrumReview, ImportDrumReview, ImportDrumReviewField };

const BASE = '/api/cable-library';

export interface UploadedCableImport {
  batchId: string;
  fileName: string;
  rows: number;
  existingMaterials: number;
  managersNotified: number;
  /** What the file held that was not read. */
  readNotes?: string[];
  /** R13-14.6: the drums staged, and the cables with a drum list staged. */
  drums?: number;
  cableDrumLists?: number;
}

/** A cable built on a quotation and not in the Cable Master yet. */
export interface QuotationCableWaiting {
  materialNumber: string;
  description: string;
  inquiryId: string;
  inquiryNumber: string;
  customerName: string;
  lineId: string;
  lineNumber: number;
  builtBy: string | null;
  builtAt: string | null;
  /** Sent back with the decision: a cable saved again since is not decided unseen. */
  cableUpdatedAt: string;
  diameterMm: number;
  weightKgKm: number;
  attributes: Record<string, string>;
  bomLines: Array<{ rawMaterialCode: string; description: string | null; consumption: number; uom: string; stage: string }>;
  /** Whether the reader decides it; when not, why. */
  canDecide: boolean;
  cannotDecide: string | null;
}

/** The cables of one Master Data import that wait: nobody uses or prices them before the decision. */
export interface ImportedCablesBatch {
  batchId: string;
  fileName: string;
  importedBy: string;
  importedAt: string;
  cables: Array<{ materialNumber: string; description: string; diameterMm: number | null; weightKgKm: number | null; bomLines: number }>;
  /** Sent back with the approval: cables changed since are not approved unseen. */
  fingerprint: string;
  canDecide: boolean;
  cannotDecide: string | null;
}

export interface ImportedCableBom {
  materialNumber: string;
  lines: Array<{ rawMaterialCode: string; description: string | null; consumption: number; uom: string; stage: string }>;
}

/** A cable or a file that was left out, with the reasons. */
export interface NotTakenCable {
  fileName: string;
  materialNumber: string | null;
  reasons: string[];
  /** Only its weight does not add up: it can be taken as it is. */
  canAccept?: boolean;
}

export interface UploadedCableFiles extends UploadedCableImport {
  notTaken: NotTakenCable[];
  newMaterials: string[];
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
  /** R13-14.2: the TDS files approved (or rejected) with the rows. */
  tdsFiles?: number;
  /** R13-14.6: the drums written, the cables whose drum list was approved, and what was rejected. */
  drumsCreated?: string[];
  drumsUpdated?: string[];
  drumRows?: number;
  cableDrumLists?: string[];
  rejectedDrumRows?: number;
  rejectedCableDrumLists?: number;
  /** Cables whose BOM the approver corrected, with the version the correction became. */
  corrected?: Array<{ materialNumber: string; versionNo: number }>;
  /** Materials added without a price with the approved cables. */
  newMaterials?: string[];
}

/** A BOM the approver corrected (its cable's next version). */
export interface CableBomEdit {
  rowId: string;
  weightKgKm: string;
  lines: Array<{ code: string; description: string; quantity: string; uom: string; stage: string }>;
}

const tdsUrl = (batchId: string, tdsId?: string) => `${BASE}/imports/${encodeURIComponent(batchId)}/tds${tdsId ? `/${encodeURIComponent(tdsId)}` : ''}`;

export const cableImportApi = {
  list: (token: string) => httpClient.get<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[]; canAddToMaster?: boolean; quotationCables?: QuotationCableWaiting[]; importedCables?: ImportedCablesBatch[] }>(`${BASE}/imports`, { token }),
  importedBom: (token: string, materialNumber: string) => httpClient.get<ImportedCableBom>(`${BASE}/imported-cables/${encodeURIComponent(materialNumber)}/bom`, { token }),
  decideImported: (token: string, batchId: string, input: { decision: 'APPROVE' | 'REJECT'; reason?: string; materialNumbers?: string[]; fingerprint: string }) =>
    httpClient.post<{ cables: string[] }>(`${BASE}/imported-cables/${encodeURIComponent(batchId)}/decision`, input, { token }),
  /** The BOM files of C2, many at once, or the filled template. */
  uploadFiles: (token: string, files: Array<{ fileName: string; contentBase64: string }>, acceptWeightOf?: string[]) => httpClient.post<UploadedCableFiles>(`${BASE}/imports/files`, { files, ...(acceptWeightOf ? { acceptWeightOf } : {}) }, { token }),
  /** An import for TDS PDFs of cables already in the Cable Master; the PDFs are then added to it. */
  openTdsImport: (token: string, fileNames: string[]) => httpClient.post<UploadedCableFiles>(`${BASE}/imports/tds-only`, { fileNames }, { token }),
  review: (token: string, batchId: string) => httpClient.get<{ batchId: string; fingerprint: string; rows: ImportRowReview[]; drums?: ImportDrumReview[]; cableDrums?: ImportCableDrumReview[] }>(`${BASE}/imports/${encodeURIComponent(batchId)}/review`, { token }),
  /** `fingerprint`: that of the review on the screen; the server approves only what it showed. */
  decide: (token: string, batchId: string, input: { decision: 'APPROVE' | 'REJECT'; reason?: string; rowIds?: string[]; edits?: CableBomEdit[] }, fingerprint?: string) =>
    httpClient.post<CableImportDecisionResult>(`${BASE}/imports/${encodeURIComponent(batchId)}/decision`, input, { token, ...(fingerprint ? { headers: { 'If-Match': fingerprint } } : {}) }),
  addTds: (token: string, batchId: string, file: { fileName: string; contentBase64: string }) => httpClient.post<{ id: string; unchanged: boolean }>(tdsUrl(batchId), file, { token }),
  matchTds: (token: string, batchId: string, tdsId: string, rowId: string) => httpClient.post<{ id: string }>(`${tdsUrl(batchId, tdsId)}/match`, { rowId }, { token }),
  removeTds: (token: string, batchId: string, tdsId: string) => httpClient.del<{ id: string }>(tdsUrl(batchId, tdsId), { token }),
  /** Opens the PDF in a new tab. */
  openTds: async (token: string, batchId: string, tdsId: string) => {
    const { blob } = await httpClient.getBlob(`${tdsUrl(batchId, tdsId)}/file`, { token });
    const href = URL.createObjectURL(blob);
    window.open(href, '_blank', 'noopener');
    // The new tab has read it long before this.
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  },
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
