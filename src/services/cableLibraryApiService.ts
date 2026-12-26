/**
 * Client for the cable library (/api/custom-cable-requests/library): read cable files, Rematch with match %
 * and differences, cable history, cables on a Technical Office quotation, and the VIP Custom Cables build page.
 */
import { httpClient } from '../api/httpClient';
import { fileToBase64 } from './rfqIntakeApiService';
import type { TechnicalLine, TechnicalQuotation } from './quotationFlowApiService';
import type { CableParams } from '../domain/cableLibrary/cableParameters';
import type { CableHistory, CableLibrarySourceKind, RematchCandidate } from '../domain/cableLibrary/cableRematch';
import type { CableDesign, DesignDifference } from '../domain/cableLibrary/cableUploadReview';
import type { CableCandidateView } from '../domain/cableLibrary/cableCandidates';
import type { CableDocumentEntry } from '../domain/cableLibrary/cableDocumentSplit';
import type { LineCableSpec } from '../domain/cableLibrary/lineCableSpec';
import type { CustomCableMatchPrefill } from '../domain/designBomCableMatch';
import type { CreateCustomCableInput, CustomCableRequestDto } from './customCableRequestApiService';

export type { CableParams, CableHistory, CableLibrarySourceKind, RematchCandidate, CableDocumentEntry, LineCableSpec, CableCandidateView };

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

/** A line of the quotation that has a cable already, as it was read; the stamp goes back with the choice to update it. */
export interface LineWithCable {
  lineId: string;
  lineNumber: number;
  description: string;
  lengthMeters: number;
  tolerancePercent: number | null;
  tdsFileName: string | null;
  hasDrums: boolean;
  stamp: string;
}

/** For a cable that is on a line: the line it updates, or a line of its own. */
export interface LineChoiceInput {
  updateLine?: { lineId: string; stamp: string } | null;
  addAsNew?: boolean;
}

/** A cable read from C2 files (or found by its number) on a quotation, to review before it is added. */
export interface ReviewCable {
  materialNumber: string;
  fileName: string | null;
  description: string | null;
  weightKgKm: number | null;
  diameterMm: number | null;
  sumKg: number;
  lines: Array<{ code: string; description: string | null; quantity: number; uom: string; isNew: boolean }>;
  state: 'NEW' | 'IN_MASTER' | 'IN_MASTER_DIFFERS' | 'CHECK';
  reasons: string[];
  note: string | null;
  difference: DesignDifference | null;
  waiting: boolean;
  tdsFileName: string | null;
  itemId: string | null;
  lengthMeters: number | null;
  /** The lines that have it already, each with its design and what the master's cable changes on it. */
  onLines?: Array<LineWithCable & { design: CableDesign; fromMaster: DesignDifference | null }>;
  /** The line it updates unless the engineer chooses otherwise. */
  updateLineId?: string | null;
  /** It waits for the master and only this line uses it (uploaded here, or built on the line). */
  ownOfLine?: 'UPLOADED' | 'BUILT' | null;
}

export interface ReviewItem {
  id: string;
  itemNo: number;
  text: string;
  lengthMeters: number | null;
  /** The list came from Sales or the customer, not from the Technical Office. */
  fromSales?: boolean;
}

export interface CableUploadReview {
  cables: ReviewCable[];
  items: ReviewItem[];
  unusedFiles: Array<{ fileName: string; reason: string }>;
  /** Lines of the quotation with no material number (custom or typed by the customer): no upload can update them. */
  linesWithoutCable?: Array<{ lineNumber: number; description: string }>;
}

export interface ReviewedCableInput extends LineChoiceInput {
  materialNumber: string;
  description: string | null;
  weightKgKm: number | null;
  diameterMm: number | null;
  lines: Array<{ code: string; description: string | null; quantity: number; uom: string }>;
  useBom: 'MASTER' | 'FILE';
  itemId: string | null;
  lengthMeters: number;
  tolerancePercent: number | null;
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

/** One result of the manual search (R13-9): a Cable Master cable with the library's figures against what was typed. */
export interface CableSearchRow {
  materialNumber: string;
  itemCode: string;
  customerCode: string;
  description: string;
  params: CableParams;
  parameterScore: number | null;
  textSimilarity: number | null;
}

export interface CableSearchQuery {
  q?: string;
  conductor?: string;
  cores?: string;
  sizeMm2?: string;
  voltage?: string;
  insulation?: string;
  armour?: string;
  sheath?: string;
  page?: number;
  pageSize?: number;
  inquiryId?: string;
  forQuotationLine?: boolean;
}

/** One item of an item list Sales attached, with its proposals (up to three, separate scores). Nothing is chosen until Use this. */
export interface ItemProposal {
  id: string;
  attachmentId: string;
  itemNo: number;
  sourceRef: string | null;
  text: string;
  materialNumber: string | null;
  quantity: number | null;
  uom: string | null;
  status: 'OPEN' | 'BOUND' | string;
  boundLineId: string | null;
  changedAt: string | null;
  changeNote: string | null;
  candidates: CableCandidateView[];
}

export interface ItemProposalList {
  proposals: ItemProposal[];
  itemLists: Array<{ id: string; fileName: string; items: number; addedBy?: 'SALES' | 'TECHNICAL_OFFICE' | 'COSTING' | 'ADMIN' | 'CUSTOMER' }>;
  /** The lines that have a proposed cable already, by material number. */
  onLines?: Record<string, LineWithCable[]>;
}

export interface BulkCableInput {
  description: string;
  lengthMeters: number | null;
  tolerancePercent?: number | null;
  params: CableParams;
  fileIndex?: number;
  /** Which cable was chosen. The server looks it up and works the match and the reference out itself. */
  use?: { source: CableLibrarySourceKind; id: string; materialNumber: string | null } | null;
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
  /** Which cable was chosen (source and id): the server looks it up and works the match out itself; no percent is sent. */
  useMatch: (token: string, inquiryId: string, lineId: string, candidate: { source: CableLibrarySourceKind; id: string }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/use`, candidate, { token }),
  buildNewCable: (token: string, inquiryId: string, lineId: string, input: CreateCustomCableInput) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/new-cable`, input, { token }),
  /** Names the cable the manager reviewed: a cable saved again since is refused (409, reload). */
  approveNewCable: (token: string, inquiryId: string, lineId: string, reviewed: { materialNumber: string; builtAt: string | null; cableUpdatedAt?: string | null }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/new-cable/approve`, reviewed, { token }),
  /** The other answer to a waiting built cable: back to the engineer, with the reason. */
  returnNewCable: (token: string, inquiryId: string, lineId: string, input: { materialNumber: string; builtAt: string | null; cableUpdatedAt?: string | null; reason: string }) =>
    httpClient.post<unknown>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/new-cable/return`, input, { token }),
  /** Reads C2's BOM files for review; `tdsNames` are matched by name. Nothing is written. */
  readCables: (token: string, inquiryId: string, files: UploadedCableFile[], tdsNames: string[]) =>
    httpClient.post<CableUploadReview>(`${BASE}/quotations/${id(inquiryId)}/cables/read`, { files, tdsNames }, { token }),
  findCables: (token: string, inquiryId: string, numbers: string) => httpClient.post<CableUploadReview>(`${BASE}/quotations/${id(inquiryId)}/cables/find`, { numbers }, { token }),
  addCables: (token: string, inquiryId: string, cables: ReviewedCableInput[]) =>
    httpClient.post<{
      added: Array<{ materialNumber: string; lineId: string; lineNumber: number; waits: boolean }>;
      updated?: Array<{ materialNumber: string; lineId: string; lineNumber: number; changes: string[]; drumsToRedo: boolean; tdsRemoved: string[]; waits: boolean }>;
      technical: TechnicalQuotation;
    }>(`${BASE}/quotations/${id(inquiryId)}/cables/add`, { cables }, { token }),
  addCableTds: (token: string, inquiryId: string, lineId: string, file: UploadedCableFile) =>
    httpClient.post<{ technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/cables/${id(lineId)}/tds`, file, { token }),
  addInBulk: (token: string, inquiryId: string, cables: BulkCableInput[], files: UploadedCableFile[]) =>
    httpClient.post<{ added: number; failed: Array<{ position: number; description: string; reason: string }>; technical: TechnicalQuotation }>(
      `${BASE}/quotations/${id(inquiryId)}/lines/bulk`,
      { cables, files },
      { token }
    ),

  /** Manual search (R13-9): reads only. */
  search: (token: string, query: CableSearchQuery) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') p.set(k, String(v));
    return httpClient.get<{ total: number; page: number; pageSize: number; hits: CableSearchRow[] }>(`${BASE}/search?${p.toString()}`, { token });
  },
  /** Bind: the searched cable becomes a line. The server works the match out from the criteria. */
  bindSearched: (token: string, inquiryId: string, input: { materialNumber: string; lengthMeters: number; criteria: Omit<CableSearchQuery, 'page' | 'pageSize' | 'inquiryId' | 'forQuotationLine'> }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/lines/bind-searched`, input, { token }),

  proposals: (token: string, inquiryId: string) => httpClient.get<ItemProposalList>(`${BASE}/quotations/${id(inquiryId)}/proposals`, { token }),
  readItemList: (token: string, inquiryId: string, attachmentId: string) =>
    httpClient.post<ItemProposalList & { items: number; warnings: string[] }>(`${BASE}/quotations/${id(inquiryId)}/proposals/read`, { attachmentId }, { token }),
  refreshProposals: (token: string, inquiryId: string) => httpClient.post<ItemProposalList & { changed: number }>(`${BASE}/quotations/${id(inquiryId)}/proposals/refresh`, {}, { token }),
  acceptExactProposals: (token: string, inquiryId: string) =>
    httpClient.post<ItemProposalList & { accepted: number; skipped: Array<{ itemNo: number; reason: string }>; technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/proposals/accept-exact`, {}, { token }),
  useProposal: (token: string, inquiryId: string, proposalId: string, input: { source: CableLibrarySourceKind; id: string; lengthMeters?: number } & LineChoiceInput) =>
    httpClient.post<ItemProposalList & { technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/proposals/${id(proposalId)}/use`, input, { token }),

  vipGroup: (token: string, groupKey: string) => httpClient.get<VipBuildGroup>(`${BASE}/vip/${id(groupKey)}`, { token }),
  vipPrefill: (token: string, source: CableLibrarySourceKind, candidateId: string) =>
    httpClient.post<{ prefill: CustomCableMatchPrefill; basedOn: string }>(`${BASE}/vip/prefill`, { source, id: candidateId }, { token }),
};
