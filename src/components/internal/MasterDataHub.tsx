import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Building2, Cable, CheckCircle2, Coins, Layers3, ShieldAlert, Ship, SlidersHorizontal } from 'lucide-react';
import { INTERNAL_HOME_PATH } from '../../app/shellRoutes';
import { WoodenDrumIcon } from '../common/WoodenDrumIcon';
import { useAuth } from '../../context/AuthContext';
import { computeMasterDataQuality, type MasterDataQualityResult } from '../../services/masterDataQualityService';
import { rollbackNotice } from '../../domain/masterImportRollback';
import { DrumMasterAdminPanel } from './DrumMasterAdminPanel';
import { CustomerMasterAdminPanel } from './CustomerMasterAdminPanel';
import {
  deactivateRawMaterialViaApi,
  fetchMasterBoms,
  fetchMasterCables,
  fetchMasterDrums,
  fetchMasterImportHistory,
  downloadMasterImportReport,
  fetchMasterQuality,
  rollbackMasterImport,
  fetchMasterRawMaterials,
  localMasterSnapshots,
  mirrorMasterDataToLocalStorage,
  resolveMasterListPreferringPostgres,
} from '../../services/masterDataApiService';
import { MasterDataImport } from './MasterDataImport';
import { ImportCenterPage } from './importCenter/ImportCenterPage';
import { Badge, Card, PageHeader, Tabs } from '../ui';
import { TechnicalOfficeExcelPreImport } from '../cable-configurator/v2/components/TechnicalOfficeExcelPreImport';
import { TechnicalOfficeMasterParams } from '../cable-configurator/v2/components/TechnicalOfficeMasterParams';
import { TechnicalOfficeMappingQueue } from '../cable-configurator/v2/components/TechnicalOfficeMappingQueue';
import { TechnicalOfficeBomGovernanceQueue } from '../cable-configurator/v2/components/TechnicalOfficeBomGovernanceQueue';
import { isMasterDataSectionShown } from '../../domain/internalNavPolicy';
import { isTechnicalOfficeTabHidden } from '../../domain/technicalOfficeHiddenModules';
import { MarketMetalImportPanel } from './MarketMetalImportPanel';
import { PackingOptionsPanel } from './packing/PackingOptionsPanel';
import { DrumSafetyPanel } from './packing/DrumSafetyPanel';
import { ContainerSafetyPanel } from './packing/ContainerSafetyPanel';
import { ShippingCostMasterPanel } from './ShippingCostMasterPanel';
import { MasterDataReadinessPanel } from './MasterDataReadinessPanel';
import { BomGrid } from './masterData/BomGrid';
import { CableGrid } from './masterData/CableGrid';
import { Note } from './masterData/MasterParts';
import { QualityPanel } from './masterData/QualityPanel';
import { RawGrid } from './masterData/RawGrid';
import { canEditLineTechnicalAttachments } from '../../domain/inquiryLineAttachments';
import {
  CableBomRawMaterial,
  DrumMasterRecord,
  ImportBatchRecord,
  MasterCableCatalogItem,
  RawMaterialMasterRecord,
} from '../../types';

type HubTab =
  | 'quality'
  | 'readiness'
  | 'customers'
  | 'cables'
  | 'boms'
  | 'raw'
  | 'drums'
  | 'packing'
  | 'drum-safety'
  | 'container-safety'
  | 'import'
  | 'metals'
  | 'shipping'
  | 'params'
  | 'engineering-mapping'
  | 'bom-governance';

function useMasterTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    const evts = [
      'cableCatalogUpdated',
      'cableBomsUpdated',
      'drumMasterUpdated',
      'rawMaterialsUpdated',
      'importBatchesUpdated',
    ];
    evts.forEach((e) => window.addEventListener(e, bump));
    return () => evts.forEach((e) => window.removeEventListener(e, bump));
  }, []);
  return tick;
}

export const MasterDataHub: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const canEditCableAttachments = canEditLineTechnicalAttachments({
    userType: currentUser?.userType,
    permissions: currentUser?.permissions,
  });
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tick = useMasterTick();
  const roleCodes = [...(currentUser?.roles || []), currentUser?.role || ''];
  const paramsHidden = isTechnicalOfficeTabHidden('params', roleCodes);
  const governanceHidden =
    roleCodes.some((r) => String(r).toUpperCase() === 'TECHNICAL_OFFICE_ENGINEER') &&
    !roleCodes.some((r) => ['SYSTEM_ADMINISTRATOR', 'TECHNICAL_OFFICE_MANAGER'].includes(String(r).toUpperCase()));
  const [tab, setTab] = useState<HubTab>(() => {
    // Deep links from other modules: /internal/master-data?tab=drums|shipping|import|cables|engineering-mapping|bom-governance|...
    const wanted = new URLSearchParams(window.location.search).get('tab');
    const known: HubTab[] = ['quality', 'readiness', 'customers', 'cables', 'boms', 'raw', 'drums', 'packing', 'drum-safety', 'container-safety', 'import', 'metals', 'shipping', 'params', 'engineering-mapping', 'bom-governance'];
    return wanted && (known as string[]).includes(wanted) && isMasterDataSectionShown(wanted, roleCodes) ? (wanted as HubTab) : 'quality';
  });
  useEffect(() => {
    const wanted = searchParams.get('tab') as HubTab | null;
    if (wanted && isMasterDataSectionShown(wanted, roleCodes)) setTab(wanted);
  }, [searchParams]);
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const [importView, setImportView] = useState<'wizard' | 'legacy'>('wizard');
  /** An open import batch is a page of its own: it draws its own title, path and steps. */
  const [batchOpen, setBatchOpen] = useState(false);
  const [cables, setCables] = useState<MasterCableCatalogItem[]>([]);
  const [boms, setBoms] = useState<CableBomRawMaterial[]>([]);
  const [drums, setDrums] = useState<DrumMasterRecord[]>([]);
  const [rms, setRms] = useState<RawMaterialMasterRecord[]>([]);
  const [batches, setBatches] = useState<ImportBatchRecord[]>([]);
  const [dataSource, setDataSource] = useState<'POSTGRESQL' | 'LOCALSTORAGE_FALLBACK'>('LOCALSTORAGE_FALLBACK');
  const [actionError, setActionError] = useState<string | null>(null);
  const [rollbackMessage, setRollbackMessage] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState<string | null>(null);
  const [serverQuality, setServerQuality] = useState<MasterDataQualityResult | null>(null);

  const reload = useCallback(async () => {
    const local = localMasterSnapshots();
    if (!jwtToken) {
      setCables(local.cables);
      setBoms(local.boms);
      setDrums(local.drums);
      setRms(local.rawMaterials);
      setBatches(local.importBatches);
      setServerQuality(null);
      setDataSource('LOCALSTORAGE_FALLBACK');
      return;
    }
    const [cRes, bRes, dRes, rRes, iRes, qRes] = await Promise.all([
      fetchMasterCables(jwtToken),
      fetchMasterBoms(jwtToken),
      fetchMasterDrums(jwtToken),
      fetchMasterRawMaterials(jwtToken),
      fetchMasterImportHistory(jwtToken),
      fetchMasterQuality(jwtToken),
    ]);
    const c = resolveMasterListPreferringPostgres(cRes, local.cables);
    const b = resolveMasterListPreferringPostgres(bRes, local.boms);
    const d = resolveMasterListPreferringPostgres(dRes, local.drums);
    const r = resolveMasterListPreferringPostgres(rRes, local.rawMaterials);
    const i = resolveMasterListPreferringPostgres(iRes, local.importBatches);
    setCables(c.data);
    setBoms(b.data);
    setDrums(d.data);
    setRms(r.data);
    setBatches(i.data);
    setServerQuality(qRes.ok ? qRes.data : null);
    const anyPg =
      c.source === 'POSTGRESQL' ||
      b.source === 'POSTGRESQL' ||
      d.source === 'POSTGRESQL' ||
      r.source === 'POSTGRESQL';
    setDataSource(anyPg ? 'POSTGRESQL' : 'LOCALSTORAGE_FALLBACK');
    if (cRes.ok) mirrorMasterDataToLocalStorage({ cables: cRes.data });
    if (bRes.ok) mirrorMasterDataToLocalStorage({ boms: bRes.data });
    if (dRes.ok) mirrorMasterDataToLocalStorage({ drums: dRes.data });
    if (rRes.ok) mirrorMasterDataToLocalStorage({ rawMaterials: rRes.data });
  }, [jwtToken]);

  useEffect(() => {
    void reload();
  }, [reload, tick]);

  const quality = useMemo(
    () => serverQuality || computeMasterDataQuality({ cables, boms, drums, rawMaterials: rms }),
    [serverQuality, cables, boms, drums, rms]
  );

  const onDeactivateRm = async (code: string) => {
    setActionError(null);
    const result = await deactivateRawMaterialViaApi(code, jwtToken);
    if (result.ok === false) {
      setActionError(result.error);
      return;
    }
    await reload();
  };

  const onRollbackImport = async (batch: ImportBatchRecord) => {
    if (!jwtToken) return;
    setActionError(null);
    setRollbackMessage(null);
    setRollingBack(batch.batchNumber);
    const result = await rollbackMasterImport(batch.batchNumber, jwtToken);
    setRollingBack(null);
    if (result.ok === false) {
      setActionError(result.error);
      return;
    }
    setRollbackMessage(rollbackNotice(result));
    await reload();
  };

  const onDownloadImportReport = async (batch: ImportBatchRecord) => {
    if (!jwtToken) return;
    const result = await downloadMasterImportReport(batch.batchNumber, jwtToken);
    if (result.ok === false) setActionError(result.error);
  };

  const allTabs: { id: HubTab; label: string; icon: React.ElementType; count?: number }[] = [
    { id: 'quality', label: 'Data Quality', icon: ShieldAlert, count: quality.issues.length },
    { id: 'readiness', label: 'Readiness', icon: AlertTriangle },
    { id: 'customers', label: 'Customers', icon: Building2 },
    { id: 'cables', label: 'Cable Master', icon: Cable },
    { id: 'boms', label: 'Cable BOM', icon: Layers3 },
    { id: 'raw', label: 'Raw Materials', icon: Layers3 },
    { id: 'drums', label: 'Drum Master', icon: WoodenDrumIcon },
    // R13-7A: packing rules and the verified drum and container safety data.
    { id: 'packing', label: 'Packing Options', icon: Layers3 },
    { id: 'drum-safety', label: 'Drum Safety Data', icon: ShieldAlert },
    { id: 'container-safety', label: 'Container Safety Data', icon: Ship },
    { id: 'import', label: 'Import Center', icon: CheckCircle2 },
    { id: 'metals', label: 'LME Prices', icon: Coins },
    { id: 'shipping', label: 'Shipping Cost', icon: Ship },
    ...(governanceHidden
      ? []
      : [
          { id: 'engineering-mapping' as HubTab, label: 'Engineering Mapping', icon: SlidersHorizontal },
          { id: 'bom-governance' as HubTab, label: 'BOM Governance', icon: Layers3 },
        ]),
    // Master parameters stay administrator-only (hidden from Technical Office roles, decision D4).
    ...(paramsHidden ? [] : [{ id: 'params' as HubTab, label: 'Master Parameters', icon: SlidersHorizontal }]),
  ];
  const tabs = allTabs.filter((t) => isMasterDataSectionShown(t.id, roleCodes));

  const openTab = (id: HubTab) => {
    setTab(id);
    setSearchParams({ tab: id }, { replace: true });
    setQ('');
  };
  const current = tabs.find((t) => t.id === tab);
  const inBatch = tab === 'import' && importView === 'wizard' && batchOpen;

  return (
    <div className="space-y-5">
      {!inBatch && (
        <>
          <PageHeader
            className="mb-0"
            breadcrumbs={[
              { label: 'Home', onClick: () => navigate(INTERNAL_HOME_PATH) },
              ...(tab === 'quality' || !current ? [{ label: 'Master data' }] : [{ label: 'Master data', onClick: () => openTab('quality') }, { label: current.label }]),
            ]}
            title="Cable, BOM, Raw Material & Drum Masters"
            description="Official Energya master files are imported through the Import Center. Grids and data-quality figures read the database."
          />
          <p className="-mt-2"><Badge tone={dataSource === 'POSTGRESQL' ? 'success' : 'warning'}>Source: {dataSource === 'POSTGRESQL' ? 'database' : 'the copy in this browser'}</Badge></p>
        </>
      )}
      {actionError ? <Note tone="error">{actionError}</Note> : null}
      {rollbackMessage ? <Note tone="warning" role="alert">{rollbackMessage}</Note> : null}

      {/* The shared Tabs cannot stand on two lines, and these are sixteen: the shared tab look, wrapped. */}
      {!inBatch && (
        <div role="tablist" aria-label="Master data" className="eq-tabs flex flex-wrap border-b border-line">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-label={t.count ? `${t.label}, ${t.count.toLocaleString('en-US')}` : undefined} onClick={() => openTab(t.id)} className="inline-flex items-center gap-1.5">
              <t.icon className="h-4 w-4" aria-hidden />
              {t.label}
              {t.count ? <span className="eq-chip">{t.count.toLocaleString('en-US')}</span> : null}
            </button>
          ))}
        </div>
      )}

      {tab === 'import' && (
        <div className="space-y-5">
          {!inBatch && (
            <Tabs
              label="Import Center"
              items={[
                { id: 'wizard', label: 'Import Wizard' },
                { id: 'legacy', label: 'Legacy templates' },
              ]}
              activeId={importView}
              onChange={(id) => setImportView(id as 'wizard' | 'legacy')}
            />
          )}
          {importView === 'wizard' ? (
            <ImportCenterPage onBatchOpen={setBatchOpen} onMasterData={() => openTab('quality')} />
          ) : (
            <>
              <MasterDataImport />
              {/* Moved from Technical Office in rc6: bulk Excel pre-import (Method B) of engineering cable rows. */}
              <Card aria-label="Bulk Excel pre-import" title="Bulk Excel pre-import (Method B)" subtitle="Validate engineering cable rows from Excel before they are mapped and approved.">
                <TechnicalOfficeExcelPreImport />
              </Card>
            </>
          )}
        </div>
      )}
      {tab === 'params' && !paramsHidden && <TechnicalOfficeMasterParams />}
      {tab === 'metals' && <MarketMetalImportPanel />}
      {tab === 'shipping' && <ShippingCostMasterPanel />}
      {tab === 'packing' && <PackingOptionsPanel />}
      {tab === 'drum-safety' && <DrumSafetyPanel />}
      {tab === 'container-safety' && <ContainerSafetyPanel />}
      {tab === 'engineering-mapping' && !governanceHidden && <TechnicalOfficeMappingQueue />}
      {tab === 'bom-governance' && !governanceHidden && <TechnicalOfficeBomGovernanceQueue />}
      {tab === 'readiness' && <MasterDataReadinessPanel />}
      {tab === 'quality' && (
        <QualityPanel
          quality={quality}
          batches={batches}
          signedIn={Boolean(jwtToken)}
          rollingBack={rollingBack}
          onRollback={(b) => void onRollbackImport(b)}
          onReport={(b) => void onDownloadImportReport(b)}
        />
      )}
      {tab === 'customers' && <CustomerMasterAdminPanel jwtToken={jwtToken} onError={setActionError} />}
      {tab === 'cables' && <CableGrid cables={cables} q={q} setQ={setQ} jwtToken={jwtToken} canEditAttachments={canEditCableAttachments} />}
      {tab === 'boms' && <BomGrid boms={boms} q={q} setQ={setQ} jwtToken={jwtToken} />}
      {tab === 'raw' && <RawGrid rms={rms} q={q} setQ={setQ} jwtToken={jwtToken} onDeactivate={onDeactivateRm} />}
      {tab === 'drums' && <DrumMasterAdminPanel drums={drums} jwtToken={jwtToken} onReload={reload} onError={setActionError} />}
    </div>
  );
};
