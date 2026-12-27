import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { CableGlyph } from '../cable-build/CableGlyph';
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
        <span className="font-semibold text-ink">Design uploaded on this quotation.</span> The Cable Master keeps its own until a manager or Section Head adds this one.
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

  const dates = `valid from ${formatVersionDate(info.validFrom)}${info.validTo ? ` to ${formatVersionDate(info.validTo)}` : ''}`;
  const errorNote = error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>;

  return (
    <div className="rounded-panel border border-line bg-white px-4 py-2.5 text-[13px]" data-testid="line-cable-version" data-line-number={line.lineNumber}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-9 w-9 flex-none place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
          <CableGlyph className="h-4 w-4" />
        </span>
        <div className="min-w-[200px] flex-1">
          <p className="font-semibold text-ink">
            <span data-testid="line-cable-version-label">Cable version {info.versionNo}</span> · {dates}
          </p>
          {info.isLatest ? (
            <p className="text-muted" data-testid="line-cable-version-latest">This is the latest version.</p>
          ) : (
            <p className="text-muted" data-testid="line-cable-version-newer">Version {info.latestVersionNo} is available.</p>
          )}
        </div>
        {!info.isLatest && canChange && (
          <button type="button" className="eq-btn2 !border-transparent !bg-tint" disabled={busy} onClick={() => void showDifference()} data-testid="line-cable-version-use-latest">
            Use latest
          </button>
        )}
      </div>
      <Modal
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={
          <>
            Cable version
            <span className="block text-[13px] font-normal text-muted">
              Line {line.lineNumber} · {line.materialNumber} · Cable version {info.versionNo}, {dates}
            </span>
            <span className="eq-chip mt-1.5" data-tone="near">Version {preview?.latest?.versionNo} is available.</span>
          </>
        }
        footer={
          <>
            <button type="button" className="eq-btn inline-flex items-center gap-1.5" disabled={busy} onClick={() => void confirm()} data-testid="line-cable-version-confirm">
              <Check className="h-4 w-4" aria-hidden /> Use version {preview?.latest?.versionNo}
            </button>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => setPreview(null)} data-testid="line-cable-version-cancel">
              Keep version {info.versionNo}
            </button>
          </>
        }
        widthClassName="max-w-[720px]"
      >
        {preview && (
          <div className="space-y-3" data-testid="line-cable-version-preview">
            <p className="text-[15px] font-semibold text-ink">What changes if line {line.lineNumber} uses version {preview.latest?.versionNo}:</p>
            <CableVersionDifferences differences={preview.differences} bomChanged={preview.bomChanged} fullBleed />
            {errorNote}
          </div>
        )}
      </Modal>
      {!preview && errorNote}
    </div>
  );
};
