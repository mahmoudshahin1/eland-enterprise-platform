import React, { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Badge, Button } from '../../ui';
import { uploadFile, type UploadResult } from '../../../services/importCenterApiService';
import { formatBytes, isBatchEditable, LIFECYCLE_LABEL } from './importCenterLogic';
import { ErrorBanner, ProgressBar, Section, errorMessage, type StepProps } from './shared';

export const UploadStep: React.FC<StepProps> = ({ token, batchId, detail, caps, refresh, goTo }) => {
  const input = useRef<HTMLInputElement>(null);
  const [pct, setPct] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<UploadResult | null>(null);
  const editable = isBatchEditable(detail.batch.lifecycleStatus);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setPct(0);
    try {
      // The File object is the request body: nothing is read into memory or base64-encoded here.
      const result = await uploadFile(token, batchId, file, setPct);
      setLast(result);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <Section
        title="Upload workbook"
        hint="Excel (.xlsx) or CSV. The file streams to the server, which fingerprints it and discovers its sheets."
      >
        {!caps.canCreate ? (
          <p className="text-[13px] text-slate-600">You do not have permission to upload files (IMPORT_BATCH: CREATE).</p>
        ) : !editable ? (
          <p className="text-[13px] text-slate-600">This batch is {LIFECYCLE_LABEL[detail.batch.lifecycleStatus]}; files can no longer be added.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={input}
              type="file"
              accept=".xlsx,.csv"
              aria-label="Choose a workbook"
              disabled={busy}
              onChange={(e) => void onFile(e.target.files?.[0])}
              className="text-[13px]"
            />
            <Button size="sm" leadingIcon={Upload} disabled={busy} onClick={() => input.current?.click()}>
              {busy ? 'Uploading...' : 'Choose file'}
            </Button>
          </div>
        )}
        {busy ? <ProgressBar percent={pct} label={`Uploading ${pct}%`} /> : null}
        <ErrorBanner message={error} />
        {last?.duplicates.length ? (
          <div role="alert" className="border border-warning-100 bg-warning-50 px-3 py-2 text-[13px] text-warning-700">
            Duplicate fingerprint: this exact file (sha256 {last.file.sha256.slice(0, 12)}...) is already in{' '}
            {last.duplicates.map((d) => `${d.batchNumber} (${d.lifecycleStatus ?? 'legacy'})`).join(', ')}. Submitting is blocked while an identical file set is active in another batch.
          </div>
        ) : null}
      </Section>

      <Section title="Files in this batch">
        {detail.files.length === 0 ? (
          <p className="text-[13px] text-slate-600">No file uploaded yet.</p>
        ) : (
          <ul className="space-y-2">
            {detail.files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 border border-[#ccdcec] px-3 py-2 text-[13px]">
                <span className="font-semibold">{f.fileName}</span>
                <Badge tone="neutral">{formatBytes(f.sizeBytes)}</Badge>
                <code className="text-[11px] text-slate-600" title={f.sha256}>
                  sha256 {f.sha256}
                </code>
              </li>
            ))}
          </ul>
        )}
        {detail.files.length > 0 ? (
          <Button size="sm" onClick={() => goTo('structure')}>
            Continue to Structure
          </Button>
        ) : null}
      </Section>
    </div>
  );
};
