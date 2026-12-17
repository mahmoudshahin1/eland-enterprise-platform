/**
 * Client for the cable library (/api/custom-cable-requests/library): read cable files, Rematch with match %
 * and differences, cable history, cables on a Technical Office quotation, and the VIP Custom Cables build page.
 */
import { httpClient } from '../api/httpClient';
import { fileToBase64 } from './rfqIntakeApiService';
import type { TechnicalLine, TechnicalQuotation } from './quotationFlowApiService';
import type { CableParams } from '../domain/cableLibrary/cableParameters';
import type { CableHistory, CableLibrarySourceKind, RematchCandidate } from '../domain/cableLibrary/cableRematch';
import type { CableDocumentEntry } from '../domain/cableLibrary/cableDocumentSplit';
import type { LineCableSpec } from '../domain/cableLibrary/lineCableSpec';
import type { CustomCableMatchPrefill } from '../domain/designBomCableMatch';
import type { CreateCustomCableInput, CustomCableRequestDto } from './customCableRequestApiService';

export type { CableParams, CableHistory, CableLibrarySourceKind, RematchCandidate, CableDocumentEntry, LineCableSpec };

export interface CableMatchResult {
  candidates: RematchCandidate[];
  history: CableHistory;
}

export type ReadCableEntry = CableDocumentEntry & CableMatchResult;

export interface UploadedCableFile {
  fileName: string;
  mimeType: string;
  contentBase64: string;
}

export interface BrowseCable {
  materialNumber: string;
  itemCode: string;
  description: string;
  params: CableParams;
}

/** A Technical Office line with the custom cable's specs, as the server sends it. */
export type TechnicalLineWithSpec = TechnicalLine & { spec?: LineCableSpec | null };

export interface QuotationLineMatch extends CableMatchResult {
  lineId: string;
  lineNumber: number;
  description: string;
  materialNumber: string | null;
  params: CableParams;
}

export interface BulkCableInput {
  description: string;
  lengthMeters: number | null;
  tolerancePercent?: number | null;
  params: CableParams;
  fileIndex?: number;
  use?: { source: CableLibrarySourceKind; id: string; materialNumber: string | null; reference?: string | null; matchPercent?: number } | null;
}

export interface VipUploadedDesign {
  designBomId: string;
  materialNumber: string;
  designation: string | null;
  fileName: string | null;
  uploadedAt: string;
  uploadedBy: string | null;
  itemCount: number;
}

export interface VipBuildCable extends CableMatchResult {
  request: CustomCableRequestDto;
  params: CableParams;
  requestedDescription: string;
  uploadedDesigns: VipUploadedDesign[];
}

export interface VipBuildGroup {
  key: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  customerName: string | null;
  cables: VipBuildCable[];
}

const BASE = '/api/custom-cable-requests/library';
const id = (v: string) => encodeURIComponent(v);

export async function filesToUpload(files: File[]): Promise<UploadedCableFile[]> {
  return Promise.all(files.map(async (f) => ({ fileName: f.name, mimeType: f.type || 'application/octet-stream', contentBase64: await fileToBase64(f) })));
}

/**
 * Where the library is read for. `forQuotationLine`: Add cable on a Technical Office quotation, which offers only
 * approved (or imported) Cable Master cables; the VIP build page leaves it off.
 */
export interface CableLibraryRequestContext {
  inquiryId?: string;
  excludeRequestIds?: string[];
  forQuotationLine?: boolean;
}

export const cableLibraryApi = {
  /** Split the files into cables and rematch each one. */
  read: (token: string, files: UploadedCableFile[], ctx: CableLibraryRequestContext = {}) =>
    httpClient.post<{ entries: ReadCableEntry[]; warnings: string[] }>(
      `${BASE}/read`,
      { files: files.map((f) => ({ name: f.fileName, contentBase64: f.contentBase64 })), ...ctx },
      { token }
    ),
  rematch: (token: string, cables: Array<{ params: CableParams; materialNumber?: string | null }>, ctx: CableLibraryRequestContext = {}) =>
    httpClient
      .post<{ cables: Array<CableMatchResult & { params: CableParams; description: string }> }>(`${BASE}/rematch`, { cables, ...ctx }, { token })
      .then((r) => r.cables),
  browse: (token: string, query: { q?: string; page?: number; pageSize?: number; inquiryId?: string; forQuotationLine?: boolean }) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') p.set(k, String(v));
    return httpClient.get<{ total: number; page: number; pageSize: number; cables: BrowseCable[] }>(`${BASE}/cables?${p.toString()}`, { token });
  },

  rematchQuotation: (token: string, inquiryId: string, lineId?: string | null) =>
    httpClient.post<{ lines: QuotationLineMatch[] }>(`${BASE}/quotations/${id(inquiryId)}/rematch`, lineId ? { lineId } : {}, { token }).then((r) => r.lines),
  saveLineSpec: (token: string, inquiryId: string, lineId: string, input: { params: CableParams; tolerancePercent?: number | null }) =>
    httpClient.put<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/spec`, input, { token }),
  saveLineColour: (token: string, inquiryId: string, lineId: string, colour: string) =>
    httpClient.put<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/colour`, { colour }, { token }),
  useMatch: (token: string, inquiryId: string, lineId: string, candidate: { source: CableLibrarySourceKind; id: string; matchPercent?: number }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/use`, candidate, { token }),
  buildNewCable: (token: string, inquiryId: string, lineId: string, input: CreateCustomCableInput) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/new-cable`, input, { token }),
  /** Names the cable the manager reviewed: a cable saved again since is refused (409, reload). */
  approveNewCable: (token: string, inquiryId: string, lineId: string, reviewed: { materialNumber: string; builtAt: string | null; cableUpdatedAt?: string | null }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/new-cable/approve`, reviewed, { token }),
  addInBulk: (token: string, inquiryId: string, cables: BulkCableInput[], files: UploadedCableFile[]) =>
    httpClient.post<{ added: number; failed: Array<{ position: number; description: string; reason: string }>; technical: TechnicalQuotation }>(
      `${BASE}/quotations/${id(inquiryId)}/lines/bulk`,
      { cables, files },
      { token }
    ),

  vipGroup: (token: string, groupKey: string) => httpClient.get<VipBuildGroup>(`${BASE}/vip/${id(groupKey)}`, { token }),
  vipPrefill: (token: string, source: CableLibrarySourceKind, candidateId: string) =>
    httpClient.post<{ prefill: CustomCableMatchPrefill; basedOn: string }>(`${BASE}/vip/prefill`, { source, id: candidateId }, { token }),
};
