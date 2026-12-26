import React, { useState } from 'react';
import { cableVersionApi, type LineCableVersionDto } from '../../services/cableVersionApiService';
import { flowErrorMessage, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { CableVersionDifferences, formatVersionDate } from './CableVersionDifferences';

/**
 * R13-10A: the cable version a quotation line is made with. A newer version never reaches the line by itself: the engineer presses
 * "Use latest", sees what differs, and confirms. The server refuses when a newer version appeared after they looked.
 */
export const LineCableVersion: React.FC<{
  token: string;
  inquiryId: string;
  line: TechnicalLine;
  canChange: boolean;
  onChanged: (next: TechnicalQuotation, message: string) => void;
}> = ({ token, inquiryId, line, canChange, onChanged }) => {
  const info = line.cableVersion ?? null;
  const [preview, setPreview] = useState<LineCableVersionDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!info || !line.materialNumber) return null;

  if (info.proposed) {
    return (
      <p className="text-slate-600" data-testid="line-cable-version-proposed">
        <span className="font-semibold text-[#002f60]">Design uploaded on this quotation.</span> The Cable Master keeps its own until a manager or Section Head adds this one.
      </p>
    );
  }

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  const showDifference = () => run(async () => setPreview(await cableVersionApi.forLine(token, inquiryId, line.id)), 'The difference could not be loaded.');
  const confirm = () =>
    run(async () => {
      if (!preview?.latest) return;
      const next = (await cableVersionApi.useLatest(token, inquiryId, line.id, preview.latest.versionNo)) as TechnicalQuotation;
      setPreview(null);
      onChanged(next, `Line ${line.lineNumber} now uses version ${preview.latest.versionNo} of ${line.materialNumber}. Costing is out of date and is worked out again.`);
    }, 'The line was not moved to the latest version.');

  return (
    <div className="space-y-1" data-testid="line-cable-version" data-line-number={line.lineNumber}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-[#002f60]" data-testid="line-cable-version-label">
          Cable version {info.versionNo}
        </span>
        <span className="text-slate-500">valid from {formatVersionDate(info.validFrom)}{info.validTo ? ` to ${formatVersionDate(info.validTo)}` : ''}</span>
        {info.isLatest ? (
          <span className="text-slate-500" data-testid="line-cable-version-latest">This is the latest version.</span>
        ) : (
          <>
            <span className="text-amber-700" data-testid="line-cable-version-newer">Version {info.latestVersionNo} is available.</span>
            {canChange && !preview && (
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => void showDifference()} data-testid="line-cable-version-use-latest">
                Use latest
              </button>
            )}
          </>
        )}
      </div>
      {preview && (
        <div className="border border-[#ccdcec] bg-white p-2 space-y-2" data-testid="line-cable-version-preview">
          <p className="font-semibold">What changes if line {line.lineNumber} uses version {preview.latest?.versionNo}:</p>
          <CableVersionDifferences differences={preview.differences} bomChanged={preview.bomChanged} />
          <div className="flex gap-2">
            <button type="button" className="eq-btn" disabled={busy} onClick={() => void confirm()} data-testid="line-cable-version-confirm">
              Use version {preview.latest?.versionNo}
            </button>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => setPreview(null)} data-testid="line-cable-version-cancel">
              Keep version {info.versionNo}
            </button>
          </div>
        </div>
      )}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>}
    </div>
  );
};
