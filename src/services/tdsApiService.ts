import { getBlob, httpClient } from '../api/httpClient';
import type { TdsCableInput } from '../domain/tds/tdsSheetModel';

/** Product data for one cable's Technical Data Sheet (no BOM, cost or customer information). */
export async function fetchTdsCableInput(token: string, materialNumber: string): Promise<TdsCableInput> {
  const data = await httpClient.get<{ cable: TdsCableInput }>(`/api/cables/${encodeURIComponent(materialNumber)}/tds`, { token });
  return data.cable;
}

/** The full-colour A4 Technical Data Sheet as a PDF file. */
export async function fetchTdsPdf(token: string, materialNumber: string): Promise<Blob> {
  const { blob } = await getBlob(`/api/cables/${encodeURIComponent(materialNumber)}/tds.pdf`, { token });
  return blob;
}
