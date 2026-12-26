import React, { useEffect, useMemo, useState } from 'react';
import type { ConfiguratorSelections } from '../../../../domain/cableConfigurator/cableConfiguratorFields';
import { RotateCcw } from 'lucide-react';
import { CustomerPortalTab, type MasterCableCatalogItem } from '../../../../types';
import { CableRecordV2, SelectionStateV2, TechnicalValidationResultV2 } from '../types';
import { parseMasterCableRecordV2 } from '../services/cableSelectionEngineV2';
import { loadAuthoritativeCableCatalog } from '../../../../services/masterDataApiService';
import { useAuth } from '../../../../context/AuthContext';
import { buildConfigurationSnapshot, canProceedToDownstream } from '../services/v2CableConfigurationService';
import type { DrumSelectionHandoffDto } from '../../../../services/v2CuttingLengthApiService';
import type { TechnicalOfficeRequestDto } from '../../../../api/cableConfiguratorApi';
import { Button } from '../../../ui/Button';
import { configuratorFieldLabel, useCableConfigurator } from '../hooks/useCableConfigurator';
import { ConfiguratorStepStrip } from './ConfiguratorStepStrip';
import { ConfiguratorParameterGrid } from './ConfiguratorParameterGrid';
import { CableResultPanelV2 } from './CableResultPanelV2';
import { SendToTechnicalOfficeDialog } from './SendToTechnicalOfficeDialog';
import { CuttingLengthSectionV2 } from './CuttingLengthSectionV2';
import { DrumSelectionSectionV2 } from './DrumSelectionSectionV2';
import { CostingSectionV2 } from './CostingSectionV2';
import { LineCostingGate } from './LineCostingGate';
import { QuotationSectionV2 } from './QuotationSectionV2';

/**
 * Cable Technical Parameter Configurator: the 28 governed parameters (legacy OneFlow cablecfg.js), validated on every
 * change with the same rules the server re-checks. A valid design either matches an approved catalog cable (select it)
 * or goes to the Technical Office as a cable request attached to the inquiry.
 */

interface CableConfiguratorV2Props {
  onNavigateTab?: (tab: CustomerPortalTab) => void;
  onSetGeneratedCableCode?: (code: string) => void;
  /** Inquiry host: a matched catalog cable becomes the line's cable. */
  onSelectResolvedCable?: (cable: CableRecordV2) => void;
  /** Inquiry the "Send to Technical Office" request is attached to; without it the action is not offered. */
  technicalOfficeInquiryId?: string;
  /** Company prefilled in the request (the inquiry's customer for internal users). */
  technicalOfficeCompany?: string;
  onTechnicalOfficeRequestSent?: (request: TechnicalOfficeRequestDto) => void;
  v2InquiryId?: string;
  /** The V2 inquiry version's commercialMetadata, when the host has it (the offer panel reads its path lock). */
  v2InquiryCommercialMetadata?: unknown;
  v2LineId?: string;
  customerMode?: boolean;
  onConfigurationSaved?: () => void;
  /** Host closes the builder without saving; shown as Cancel next to Reset. */
  onCancel?: () => void;
  /** When set, replaces "Send to Technical Office" with "Add to Queue" — parent handles bulk submission. */
  onAddToQueue?: (data: { selections: ConfiguratorSelections; construction: string; requestAnyway: boolean }) => void;
  /** Labels for the onAddToQueue buttons (default "Add to Queue"). */
  queueLabels?: { add: string; anyway: string };
}

export const CableConfiguratorV2: React.FC<CableConfiguratorV2Props> = ({
  onNavigateTab,
  onSetGeneratedCableCode,
  onSelectResolvedCable,
  technicalOfficeInquiryId,
  technicalOfficeCompany,
  onTechnicalOfficeRequestSent,
  v2InquiryId,
  v2InquiryCommercialMetadata,
  v2LineId,
  customerMode = false,
  onCancel,
  onAddToQueue,
  queueLabels,
}) => {
  const { jwtToken, currentUser } = useAuth();
  const isCustomerActor = customerMode || currentUser?.userType === 'customer';
  const state = useCableConfigurator(jwtToken);

  const [catalogItems, setCatalogItems] = useState<CableRecordV2[]>([]);
  const [catalogSource, setCatalogSource] = useState<'POSTGRESQL' | 'LOCALSTORAGE_FALLBACK' | null>(null);
  const [selectedCable, setSelectedCable] = useState<CableRecordV2 | null>(null);
  const [cuttingHandoff, setCuttingHandoff] = useState<DrumSelectionHandoffDto | null>(null);
  const [drumPlanConfirmed, setDrumPlanConfirmed] = useState(false);
  const [dialog, setDialog] = useState<{ requestAnyway: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadAuthoritativeCableCatalog(jwtToken).then((resolved) => {
      if (cancelled) return;
      setCatalogItems(resolved.data.map(parseMasterCableRecordV2));
      setCatalogSource(resolved.source);
    });
    // The load itself mirrors the catalog and fires this event: take its payload, never fetch again (no reload loop).
    const onUpdated = (event: Event) => {
      const items = (event as CustomEvent<MasterCableCatalogItem[] | undefined>).detail;
      if (!cancelled && Array.isArray(items)) setCatalogItems(items.map(parseMasterCableRecordV2));
    };
    window.addEventListener('cableCatalogUpdated', onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('cableCatalogUpdated', onUpdated);
    };
  }, [jwtToken]);

  useEffect(() => {
    if (selectedCable && onSetGeneratedCableCode) onSetGeneratedCableCode(selectedCable.materialNumber || selectedCable.itemCode);
  }, [selectedCable, onSetGeneratedCableCode]);

  // A selected catalog cable no longer applies once the configuration changes.
  useEffect(() => {
    setSelectedCable(null);
    setCuttingHandoff(null);
    setDrumPlanConfirmed(false);
  }, [state.selections]);

  const catalogAuthoritative = catalogSource === 'POSTGRESQL';
  const catalogTotal = state.catalogTotal ?? (catalogAuthoritative ? catalogItems.length : null);

  const handleSelectMatch = (materialNumber: string) => {
    const cable = catalogItems.find((c) => c.materialNumber === materialNumber);
    if (!cable) {
      setNotice(`Cable ${materialNumber} is not in the loaded catalog yet. Reload and try again.`);
      return;
    }
    setNotice(null);
    if (onSelectResolvedCable) onSelectResolvedCable(cable);
    else setSelectedCable(cable);
  };

  const downstream = useMemo(() => {
    if (!selectedCable) return null;
    const validation: TechnicalValidationResultV2 = {
      status: 'EXISTING_APPROVED',
      isValid: true,
      errors: [],
      warnings: [],
      matchingCable: selectedCable,
      similarCables: [],
      summaryDescription: selectedCable.description,
      estimatedDiameterMm: selectedCable.outerDiameterMm || null,
      estimatedWeightKgKm: selectedCable.approxWeightKgKm || null,
    };
    const selections: SelectionStateV2 = { selectionMode: 'TECHNICAL', materialNumber: selectedCable.materialNumber };
    const snapshot = buildConfigurationSnapshot({
      selections,
      validation,
      catalogSource: catalogSource ?? 'LOCALSTORAGE_FALLBACK',
      catalogAuthoritative,
      actorContext: { userId: currentUser?.id, email: currentUser?.email, role: currentUser?.role, customerCode: currentUser?.customerCode },
    });
    return {
      snapshot,
      canCut: canProceedToDownstream(snapshot, 'cuttingLength'),
      canDrum: canProceedToDownstream(snapshot, 'drumSelection'),
    };
  }, [selectedCable, catalogSource, catalogAuthoritative, currentUser]);

  const sendAction = technicalOfficeInquiryId ? (requestAnyway: boolean) => setDialog({ requestAnyway }) : undefined;
  const addToQueueAction = onAddToQueue
    ? (requestAnyway: boolean) => {
        onAddToQueue({ selections: state.selections, construction: state.construction, requestAnyway });
        state.reset();
      }
    : undefined;

  return (
    <div className="space-y-3">
      {catalogSource === 'LOCALSTORAGE_FALLBACK' && (
        <div className="px-3 py-2 rounded-panel border border-warning-100 bg-warning-50 text-[12px] text-warning-700">
          The cable catalog is not loaded from the database yet. Catalog selection and the downstream sections stay blocked until it is.
        </div>
      )}

      <ConfiguratorStepStrip sections={state.sections} verdict={state.verdict} pending={state.catalogPending} />

      <div id="v2-parameter-section" className="p-4 rounded-panel border border-slate-200/80 bg-slate-50/60 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Cable Technical Parameter Configurator</h3>
            <p className="text-[12px] text-slate-500 tabular-nums">
              28 governed parameters in 7 manufacturing sections
              {catalogTotal != null && ` · ${catalogTotal.toLocaleString('en-US')} catalog cables`}
              {state.evaluating && ' · checking…'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="tertiary" size="sm" leadingIcon={RotateCcw} onClick={state.reset}>
              Reset
            </Button>
            {onCancel && (
              <Button variant="tertiary" size="sm" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
        </div>
        {state.cleared.length > 0 && (
          <p className="text-[12px] text-warning-700">Cleared because it no longer fits: {state.cleared.map(configuratorFieldLabel).join(', ')}.</p>
        )}
        <ConfiguratorParameterGrid state={state} />
      </div>

      <CableResultPanelV2
        state={state}
        onSelectMatch={handleSelectMatch}
        onSendToTechnicalOffice={sendAction}
        onAddToQueue={addToQueueAction}
        queueLabels={queueLabels}
      />
      {notice && <p className="text-[12px] text-error-600">{notice}</p>}

      {technicalOfficeInquiryId && dialog && (
        <SendToTechnicalOfficeDialog
          open
          onClose={() => setDialog(null)}
          inquiryId={technicalOfficeInquiryId}
          selections={state.selections}
          construction={state.construction}
          requestAnyway={dialog.requestAnyway}
          defaults={{
            name: currentUser?.fullName || currentUser?.userName || '',
            email: currentUser?.email || '',
            company: technicalOfficeCompany || currentUser?.companyName || '',
          }}
          token={jwtToken}
          onSent={(request) => {
            state.reset();
            onTechnicalOfficeRequestSent?.(request);
          }}
        />
      )}

      {selectedCable && downstream?.canCut && (
        <div id="v2-cutting-section">
          <CuttingLengthSectionV2
            resolvedCable={selectedCable}
            onNavigateTab={onNavigateTab}
            configurationSnapshotId={undefined}
            inquiryId={v2InquiryId}
            lineId={v2LineId}
            jwtToken={jwtToken}
            onHandoffReady={setCuttingHandoff}
          />
        </div>
      )}
      {selectedCable && downstream?.canDrum && cuttingHandoff?.drumHandoffReady && (
        <DrumSelectionSectionV2
          resolvedCable={selectedCable}
          handoff={cuttingHandoff}
          inquiryId={v2InquiryId}
          lineId={v2LineId}
          jwtToken={jwtToken}
          onDrumPlanConfirmed={setDrumPlanConfirmed}
        />
      )}
      {selectedCable && drumPlanConfirmed && !isCustomerActor && downstream && (
        // Not for a Sales representative on a Sales quotation (the server refuses its costing runs).
        <LineCostingGate inquiryId={v2InquiryId} commercialMetadata={v2InquiryCommercialMetadata}>
          <CostingSectionV2
            inquiryId={v2InquiryId}
            lineId={v2LineId}
            jwtToken={jwtToken}
            drumPlanConfirmed={drumPlanConfirmed}
            bomGovernanceBlocked={downstream.snapshot.bomGovernanceBlocked}
            unresolvedBomConflictCount={downstream.snapshot.unresolvedBomConflictCount}
            onCostingUpdated={() => undefined}
          />
        </LineCostingGate>
      )}
      {v2InquiryId && selectedCable && drumPlanConfirmed && !isCustomerActor && (
        <QuotationSectionV2 inquiryId={v2InquiryId} commercialMetadata={v2InquiryCommercialMetadata} />
      )}
      {selectedCable && downstream && !downstream.canCut && (
        <p className="px-3 py-2 rounded-panel border border-slate-200 bg-white text-[12px] text-slate-600">
          Cutting length is blocked — flow state <strong>{downstream.snapshot.flowState}</strong>. Restore the database catalog to continue.
        </p>
      )}
    </div>
  );
};
