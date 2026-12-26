import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { flowErrorMessage, quotationFlowApi, type TechnicalLine } from '../../services/quotationFlowApiService';

/**
 * One button that downloads the technical offer (TDS) and the technical sheet of every cable as one zip.
 * Only what the reader already sees on the lines is taken, through the same file addresses as the one-file buttons.
 */
export const DownloadAllSheetsButton: React.FC<{
  token: string;
  inquiryId: string;
  lines: TechnicalLine[];
  zipName: string;
  onError: (message: string | null) => void;
}> = ({ token, inquiryId, lines, zipName, onError }) => {
  const [busy, setBusy] = useState(false);
  const count = (lines ?? []).reduce((n, l) => n + (l.technicalOffer || l.approvedTds ? 1 : 0) + (l.technicalSheet ? 1 : 0), 0);
  if (count === 0) return null;
  const go = async () => {
    setBusy(true);
    onError(null);
    try {
      await quotationFlowApi.downloadAllSheets(token, inquiryId, lines, zipName);
    } catch (e) {
      onError(flowErrorMessage(e, 'The files could not be downloaded.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="eq-btn2 inline-flex items-center gap-1" disabled={busy} onClick={() => void go()} data-testid="download-all-sheets">
      <Download className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Preparing…' : `Download all TDS and sheets (${count})`}
    </button>
  );
};
