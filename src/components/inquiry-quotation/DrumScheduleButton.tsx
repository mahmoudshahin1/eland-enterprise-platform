import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchDrumScheduleDocument } from '../../services/v2QuotationApiService';
import { actionButtonClass, type ActionKind } from '../ui/ActionBar';

/** "Download Drum Schedule (PDF)" — GET /api/v2/inquiries/:id/drum-schedule/pdf, separate from the commercial offer. */
export const DrumScheduleButton: React.FC<{ inquiryId: string; fileStem?: string | null; kind?: ActionKind; className?: string }> = ({
  inquiryId,
  fileStem,
  kind = 'secondary',
  className,
}) => {
  const { jwtToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    if (!jwtToken) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await fetchDrumScheduleDocument(jwtToken, inquiryId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `drum-schedule-${fileStem || inquiryId}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The drum schedule could not be downloaded.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-col">
      <button type="button" className={className || actionButtonClass(kind)} disabled={busy} onClick={() => void download()} data-action="drum-schedule-pdf">
        <Download className="h-4 w-4" aria-hidden /> {busy ? 'Preparing…' : 'Download Drum Schedule (PDF)'}
      </button>
      {error && <span role="alert" className="mt-1 text-[12px] text-accent-700">{error}</span>}
    </span>
  );
};
