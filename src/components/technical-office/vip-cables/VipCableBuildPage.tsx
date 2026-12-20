import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '../../ui/PageHeader';
import { ErrorState } from '../../ui/ErrorState';
import { LoadingState } from '../../ui/LoadingState';
import {
  createCustomCableApi,
  transitionCustomCableRequestApi,
  uploadSingleTicketWorkbookApi,
} from '../../../services/customCableRequestApiService';
import { prefillFromCableParams } from '../../../domain/cableLibrary/cableBuildPrefill';
import { useVipCableBuild } from './useVipCableBuild';
import { VipCableBuildCard } from './VipCableBuildCard';
import { VipCableDocumentReader } from './VipCableDocumentReader';
import { TechnicalOfficeSection } from '../TechnicalOfficeSection';
import type { CableParams } from '../../../domain/cableLibrary/cableParameters';

export interface VipCableBuildPageProps {
  token: string;
  /** The inquiry id, or `request:<id>` for a request without an inquiry. */
  groupKey: string;
  onBack?: () => void;
  onOpenRelease?: (requestId: string) => void;
}

/**
 * VIP Custom Cables · build page of one inquiry: every cable the engineer has on it, each with the requested
 * parameters, the rematch, its history and design files, and the cable editor.
 */
export const VipCableBuildPage: React.FC<VipCableBuildPageProps> = ({ token, groupKey, onBack, onOpenRelease }) => {
  const b = useVipCableBuild(token, groupKey);
  const g = b.group;
  const buildNew = (requestId: string, params: CableParams, description: string, basedOn: string) => {
    b.setError(null);
    b.setNotice('The cable editor is filled from the parameters. Complete the BOM and save.');
    b.setEditor({ requestId, prefill: prefillFromCableParams(params, { description }), basedOn });
  };
  const buildable = new Set((g?.cables ?? []).filter((c) => c.request.state === 'TO_IN_REVIEW').map((c) => c.request.id));
  const title = g?.inquiryNumber ? `VIP Custom Cables · ${g.inquiryNumber}` : 'VIP Custom Cables';

  return (
    <div className="flex flex-col gap-4" data-testid="vip-build-page">
      <PageHeader
        className="mb-0"
        title={title}
        description={g ? `${g.customerName || 'Customer'} · ${g.cables.length} cable${g.cables.length === 1 ? '' : 's'} to build` : undefined}
        actions={
          onBack ? (
            <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={onBack} data-testid="vip-back">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All VIP custom cables
            </button>
          ) : undefined
        }
      />
      {b.error && <ErrorState title="The build step did not complete" message={b.error} next="Check the cable and try again." />}
      {b.notice && (
        <div className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]" role="status">
          {b.notice}
        </div>
      )}
      {b.loading && !g && <LoadingState inline text="Loading the inquiry's cables…" />}
      {g && g.cables.length > 0 && (
        <TechnicalOfficeSection title="Read cable documents" subtitle="Split a file into its cables, read their parameters and rematch" defaultOpen={false} testId="vip-section-documents">
          <VipCableDocumentReader
            token={token}
            inquiryId={g.inquiryId}
            cables={g.cables}
            busy={b.busy}
            buildable={buildable}
            onUse={(requestId, c) => void b.openFromCandidate(requestId, c.source, c.id)}
            onBuildNew={(requestId, params, description) => buildNew(requestId, params, description, 'the parameters read from the document')}
          />
        </TechnicalOfficeSection>
      )}
      {g?.cables.map((cable) => {
        const id = cable.request.id;
        const editor = b.editor?.requestId === id ? b.editor : null;
        return (
          <VipCableBuildCard
            key={id}
            cable={cable}
            token={token}
            busy={b.busy}
            editor={editor}
            onOpenRelease={onOpenRelease}
            onUse={(c) => void b.openFromCandidate(id, c.source, c.id)}
            onBuildNew={(params) => buildNew(id, params, cable.requestedDescription, 'the requested parameters')}
            onEdit={() => b.setEditor({ requestId: id, prefill: null, basedOn: null })}
            onCloseEditor={() => b.setEditor(null)}
            onSave={(input) =>
              void b.run(
                (res) => {
                  const twins = res.warnings.filter((w) => w.code === 'IDENTICAL_BOM').map((w) => w.materialNumber);
                  return twins.length
                    ? `Cable and BOM saved. Note: the BOM is identical to ${twins.join(', ')}.`
                    : 'Cable and BOM saved. Submit it for approval when ready.';
                },
                async () => {
                  const res = await createCustomCableApi(token, id, input);
                  b.setEditor(null);
                  return res;
                }
              )
            }
            onSubmit={() => void b.run('Sent for approval. The Technical Office manager is notified.', () => transitionCustomCableRequestApi(token, id, 'mark_cable_created'))}
            canAssign={b.canAssign}
            engineers={b.engineers}
            assignLoading={b.assignLoading}
            assignError={b.assignError}
            onAssign={(engineerUserId) =>
              void b.run(
                `${cable.request.requestNumber} is assigned to ${b.engineers.find((e) => e.userId === engineerUserId)?.name ?? 'the engineer'}.`,
                () => transitionCustomCableRequestApi(token, id, 'assign', undefined, engineerUserId)
              )
            }
            onUpload={(file) => void b.run(`Design file ${file.name} uploaded and read.`, () => uploadSingleTicketWorkbookApi(token, id, file))}
            onUseDesign={(d) => void b.openFromCandidate(id, 'C2_LIBRARY', d.designBomId)}
          />
        );
      })}
    </div>
  );
};
