import React, { useCallback, useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import {
  ATTACHMENT_SOURCE_CABLE_MASTER,
  ATTACHMENT_SOURCE_MANUAL,
  ATTACHMENT_SOURCE_REPORT_TAILOR,
  LINE_ATTACHMENT_KIND_LABELS,
  lineHasRequiredTechnicalOffer,
} from '../../domain/inquiryLineAttachments';
import {
  CableApprovedTdsDto,
  CableMasterAttachmentDto,
  deleteCableMasterAttachment,
  downloadCableMasterAttachment,
  listCableMasterAttachments,
  uploadCableMasterAttachment,
} from '../../services/cableMasterAttachmentApiService';
import { Button, EmptyState, Field, LoadingState, Modal } from '../ui';
import { Note, RemoveButton } from './masterData/MasterParts';

function sourceLabel(source: string): string {
  if (source === ATTACHMENT_SOURCE_CABLE_MASTER) return 'Cable master default';
  if (source === ATTACHMENT_SOURCE_REPORT_TAILOR) return 'Report Tailor';
  if (source === ATTACHMENT_SOURCE_MANUAL) return 'Manual upload';
  return source;
}

interface CableMasterAttachmentsPanelProps {
  materialNumber: string;
  jwtToken?: string | null;
  canEdit: boolean;
  onClose: () => void;
}

export const CableMasterAttachmentsPanel: React.FC<CableMasterAttachmentsPanelProps> = ({
  materialNumber,
  jwtToken,
  canEdit,
  onClose,
}) => {
  const [attachments, setAttachments] = useState<CableMasterAttachmentDto[]>([]);
  const [approvedTds, setApprovedTds] = useState<CableApprovedTdsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const files = await listCableMasterAttachments(jwtToken, materialNumber);
      setAttachments(files.attachments);
      setApprovedTds(files.approvedTds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load attachments');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, materialNumber]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleUpload = async (file: File) => {
    if (!jwtToken || !canEdit) return;
    setLoading(true);
    setError(null);
    try {
      await uploadCableMasterAttachment(jwtToken, materialNumber, file);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (attachmentId: string) => {
    if (!jwtToken || !canEdit) return;
    setLoading(true);
    setError(null);
    try {
      await deleteCableMasterAttachment(jwtToken, materialNumber, attachmentId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setLoading(false);
    }
  };

  const hasOffer = lineHasRequiredTechnicalOffer(attachments);

  return (
    <Modal
      open
      onClose={onClose}
      title={`Cable ${materialNumber} — default attachments`}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <p className="eq-muted">Defaults copy to inquiry lines when this cable is selected. Technical team only.</p>

      {error && <Note tone="error">{error}</Note>}

      {approvedTds && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-field border border-line px-3 py-2.5" data-testid="cable-approved-tds">
          <div className="min-w-0 flex-1 basis-56">
            <p className="break-words text-[14px] font-semibold text-ink">{approvedTds.fileName}</p>
            <p className="eq-muted">
              Approved TDS · version {approvedTds.versionNo}{approvedTds.approvedByName ? ` · approved by ${approvedTds.approvedByName}` : ''}
            </p>
          </div>
          {jwtToken && (
            <Button variant="tertiary" size="sm" leadingIcon={Download} aria-label={`Download ${approvedTds.fileName}`} title="Download" onClick={() => void downloadCableMasterAttachment(jwtToken, materialNumber, approvedTds)} />
          )}
        </div>
      )}

      {canEdit && jwtToken && (
        <Field label="Upload Technical Offer default" htmlFor="cable-default-file" hint="Max 8 MB per file.">
          <input
            id="cable-default-file"
            type="file"
            className="block w-full text-[14px] text-ink"
            disabled={loading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleUpload(file);
            }}
          />
        </Field>
      )}

      {loading && attachments.length === 0 && <LoadingState inline text="Loading…" />}
      {!loading && !error && attachments.length === 0 && !approvedTds && <EmptyState title="No default attachments configured." />}
      {attachments.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {attachments.map((att) => (
            <li key={att.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words text-[14px] font-semibold text-ink">{att.fileName}</p>
                <p className="eq-muted">
                  {LINE_ATTACHMENT_KIND_LABELS[att.kind] || att.kind} · {sourceLabel(att.source)} · {att.byteSize.toLocaleString('en-US')} bytes
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                {jwtToken && (
                  <Button variant="tertiary" size="sm" leadingIcon={Download} aria-label={`Download ${att.fileName}`} title="Download" onClick={() => void downloadCableMasterAttachment(jwtToken, materialNumber, att)} />
                )}
                {canEdit && jwtToken && (
                  <RemoveButton leadingIcon={Trash2} aria-label={`Delete ${att.fileName}`} title="Delete" onClick={() => void handleDelete(att.id)} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!hasOffer && !approvedTds && <Note tone="warning">Recommended: attach a Technical Offer default for inquiry auto-copy.</Note>}
    </Modal>
  );
};
