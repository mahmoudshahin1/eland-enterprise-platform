import React from 'react';
import { ErrorState } from '../ui/ErrorState';
import { Tabs } from '../ui/Tabs';
import { PageHeader } from '../ui/PageHeader';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { useAuth } from '../../context/AuthContext';
import { createCustomCableApi, transitionCustomCableRequestApi } from '../../services/customCableRequestApiService';
import { computeStageSla } from '../../domain/stageTargets';
import { CustomCableBomForm } from '../custom-cable/CustomCableBomForm';
import { TicketMatchingPanel, UploadedCablesCatalogPanel } from './DesignBomMatchingPanel';
import { useDesignWorkbench } from './useDesignWorkbench';
import { TechnicalOfficeRequestHeader } from './TechnicalOfficeRequestHeader';
import { TechnicalOfficeKeyFacts } from './TechnicalOfficeKeyFacts';
import { TechnicalOfficeSection } from './TechnicalOfficeSection';
import { RequestedParametersList } from './RequestedParametersList';
import { RequestCommentsPanel } from './RequestCommentsPanel';
import { DesignValuesSection } from './DesignValuesSection';
import { BomTable } from './BomTable';
import { technicalOfficeDeadline, technicalOfficeStateLabel } from './technicalOfficeWorkPresentation';

export { requestedParameters } from './designWorkbenchPresentation';

/**
 * Technical Office · Design workbench (item 16). The shared request header and key facts first, then the
 * engineer's sections in the order of the work: Requested parameters, Design, Bill of materials, Matching
 * existing cables, Messages. One primary action in the ActionBar follows the request's state.
 */
export function TeDesignWorkbench({ requestId, onPick, onOpenRelease }: { requestId: string | null; onPick: (id: string) => void; onOpenRelease: (id: string) => void }) {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken || '';
  const wb = useDesignWorkbench(token, requestId, currentUser?.id);
  const { detail, editing, matchPrefill, viewMode, busy } = wb;
  const r = detail?.request;
  const cable = detail?.cable;
  const canEdit = r?.state === 'TO_IN_REVIEW';
  const readyToSubmit = Boolean(canEdit && cable && detail && detail.bom.length > 0);
  // What the action bar says when no button is showing, so it never says "nothing" while work is left.
  const workbenchIdleText = editing
    ? 'Save the cable and its bill of materials in the editor below, then submit it for approval.'
    : canEdit && cable && !readyToSubmit
      ? 'Add the bill of materials (Edit cable & BOM in More actions) before you can submit for approval.'
      : 'Nothing is waiting for you on this request.';

  const toolbar = (
    <div className="flex flex-wrap items-end gap-3">
      {/* Item 10.2: the mode switch is the shared tab bar, not two primary buttons. */}
      <Tabs
        label="Design workbench mode"
        activeId={viewMode}
        onChange={(id) => wb.setViewMode(id as typeof viewMode)}
        items={[
          { id: 'ticket', label: 'Ticket Design' },
          { id: 'uploaded', label: 'Uploaded Cables & Matching' },
        ]}
      />
      <label className="eq-label min-w-[260px]">
        Ticket
        <select
          className="eq-input"
          value={requestId || ''}
          onChange={(e) => {
            if (e.target.value) {
              wb.setViewMode('ticket');
              onPick(e.target.value);
            }
          }}
        >
          <option value="">Choose a ticket…</option>
          {wb.pickable.map((x) => (
            <option key={x.id} value={x.id}>
              {x.requestNumber} · {x.description.slice(0, 48)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );

  const toggleEditor = () => {
    wb.setMatchPrefill(null);
    wb.setEditing((v) => !v);
  };

  const actions: ActionBarAction[] = r
    ? [
        {
          id: 'submit',
          label: 'Submit for Tech Lead approval',
          kind: 'primary',
          hidden: !readyToSubmit,
          onClick: () =>
            wb.run('Sent for approval. The Technical Office manager is notified.', () => transitionCustomCableRequestApi(token, r.id, 'mark_cable_created')),
        },
        { id: 'build', label: 'Build cable & BOM', kind: 'primary', hidden: !(canEdit && !cable && !editing), onClick: toggleEditor },
        { id: 'edit', label: editing ? 'Close editor' : 'Edit cable & BOM', inMenu: true, hidden: !(canEdit && (cable || editing)), onClick: toggleEditor },
        { id: 'approval', label: 'View approval', inMenu: true, hidden: r.state !== 'CABLE_CREATED', onClick: () => onOpenRelease(r.id) },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      {r && viewMode === 'ticket' ? (
        <TechnicalOfficeRequestHeader
          requestNumber={r.requestNumber}
          inquiryNumber={r.inquiryNumber}
          inquiryVersion={r.inquiryVersion}
          customerName={r.customerName}
          state={r.state}
          sla={computeStageSla(r.updatedAt, r.state)}
          assigneeName={r.holderName}
          actions={toolbar}
        />
      ) : (
        <PageHeader className="mb-0" title="Design workbench" description="Pick a ticket in technical design or browse uploaded cables." actions={toolbar} />
      )}
      {wb.error ? <ErrorState title="The design step did not complete" message={wb.error} next="Check the request and try again." /> : null}

      {viewMode === 'uploaded' ? (
        <UploadedCablesCatalogPanel
          token={token}
          onOpenTicket={(id) => {
            wb.setViewMode('ticket');
            onPick(id);
          }}
          onError={(msg) => wb.setError(msg)}
        />
      ) : !r || !detail ? null : (
        <>
          <TechnicalOfficeKeyFacts
            facts={{
              description: r.description,
              lineNumber: r.lineNumber,
              requestedQuantity: r.requestedQuantity,
              requestedLengthMeters: r.requestedLengthMeters,
              sentByName: r.sentByName,
              sentAt: r.createdAt,
              deadline: technicalOfficeDeadline({ state: r.state, updatedAt: r.updatedAt, sla: computeStageSla(r.updatedAt, r.state) }),
            }}
          />
          <div className="eq-panel overflow-visible p-0">
            <ActionBar
              title="Your next step"
              status={technicalOfficeStateLabel(r.state).label}
              actions={actions}
              busy={busy}
              notice={wb.notice}
              sticky={false}
              emptyText={workbenchIdleText}
              testId="to-workbench-actions"
            />
          </div>

          <TechnicalOfficeSection title="Requested parameters" subtitle={`${wb.params.length} shown`} testId="to-section-parameters">
            <RequestedParametersList params={wb.params} description={r.description} />
          </TechnicalOfficeSection>

          <TechnicalOfficeSection title="Design" subtitle="Cross-section and calculated values" testId="to-section-design">
            <DesignValuesSection detail={detail} />
          </TechnicalOfficeSection>

          <TechnicalOfficeSection title="Bill of materials" subtitle="By layer" defaultOpen={wb.bomByStage.length <= 12} forceOpen={editing} testId="to-section-bom">
            {editing ? (
              <CustomCableBomForm
                key={`${r.id}-${matchPrefill?.materialNumber || r.createdMaterialNumber || 'blank'}`}
                requestId={r.id}
                requestNumber={r.requestNumber}
                initialMaterialNumber={r.createdMaterialNumber || ''}
                initialPrefill={matchPrefill}
                jwtToken={jwtToken}
                busy={busy}
                onSave={(input) =>
                  wb.run('Cable and BOM saved. Send it for approval when ready.', async () => {
                    const res = await createCustomCableApi(token, r.id, input);
                    wb.setEditing(false);
                    wb.setMatchPrefill(null);
                    const twins = res.warnings.filter((w) => w.code === 'IDENTICAL_BOM').map((w) => w.materialNumber);
                    if (twins.length) wb.setNotice(`Saved. Warning: the BOM is identical to ${twins.join(', ')}.`);
                  })
                }
                onCancel={() => {
                  wb.setEditing(false);
                  wb.setMatchPrefill(null);
                }}
              />
            ) : (
              <BomTable rows={wb.bomByStage} />
            )}
          </TechnicalOfficeSection>

          <TechnicalOfficeSection title="Matching existing cables" defaultOpen={false} testId="to-section-matching">
            <TicketMatchingPanel
              bare
              token={token}
              requestId={r.id}
              canEdit={canEdit}
              busy={busy}
              onStartFromMatch={(prefill) => {
                wb.setMatchPrefill(prefill);
                wb.setEditing(true);
              }}
              onNotice={(msg) => {
                wb.setError(null);
                wb.setNotice(msg);
              }}
              onError={(msg) => wb.setError(msg)}
              onUploaded={wb.load}
            />
          </TechnicalOfficeSection>

          <TechnicalOfficeSection title="Messages" subtitle="Internal comments on this request" defaultOpen={false} testId="to-section-messages">
            <RequestCommentsPanel requestId={r.id} token={token} />
          </TechnicalOfficeSection>
        </>
      )}
    </div>
  );
}
