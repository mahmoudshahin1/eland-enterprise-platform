import React, { useState } from 'react';
import { Badge, Button, Card, EmptyState } from '../../ui';
import { uploadFile, type UploadResult } from '../../../services/importCenterApiService';
import { formatBytes, isBatchEditable, LIFECYCLE_LABEL } from './importCenterLogic';
import { FilePick } from '../masterData/FilePick';
import { Note } from '../masterData/MasterParts';
import { ProgressBar, errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

export const UploadStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, refresh, goTo } = props;
  const [pct, setPct] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<UploadResult | null>(null);
  const editable = isBatchEditable(detail.batch.lifecycleStatus);

  const onFile = async (file: File) => {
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
    }
  };

  return (
    <WizardPage
      step="upload"
      props={props}
      error={error}
      hint="Excel (.xlsx) or CSV. The file streams to the server, which fingerprints it and discovers its sheets."
      actions={detail.files.length > 0 ? <Button onClick={() => goTo('structure')}>Continue to Structure</Button> : undefined}
    >
      <Card title="Upload workbook">
        <div className="space-y-3">
          {!caps.canCreate ? (
            <Note>You do not have permission to upload files.</Note>
          ) : !editable ? (
            <Note>This batch is {LIFECYCLE_LABEL[detail.batch.lifecycleStatus]}; files can no longer be added.</Note>
          ) : (
            <FilePick
              label="Choose a workbook"
              accept=".xlsx,.csv"
              text="Choose or drop a workbook"
              hint="Excel (.xlsx) or CSV"
              disabled={busy}
              primary={detail.files.length === 0}
              chooseLabel={busy ? 'Uploading...' : 'Choose file'}
              onFile={(file) => void onFile(file)}
            />
          )}
          {busy ? <ProgressBar percent={pct} label={`Uploading ${pct}%`} /> : null}
          {last?.duplicates.length ? (
            <Note tone="warning" role="alert">
              This exact file (sha256 {last.file.sha256.slice(0, 12)}...) is already in {last.duplicates.map((d) => `${d.batchNumber} (${d.lifecycleStatus ? LIFECYCLE_LABEL[d.lifecycleStatus] ?? d.lifecycleStatus : 'older import'})`).join(', ')}. Submitting is blocked
              while an identical file set is active in another batch.
            </Note>
          ) : null}
        </div>
      </Card>

      <Card title="Files in this batch">
        {detail.files.length === 0 ? (
          <EmptyState title="No file uploaded yet." hint="Choose a workbook to start." />
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {detail.files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[14px] text-ink">
                <b className="break-all font-semibold">{f.fileName}</b>
                <Badge tone="neutral">{formatBytes(f.sizeBytes)}</Badge>
                <span className="eq-muted min-w-0 break-all">sha256 {f.sha256}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </WizardPage>
  );
};
