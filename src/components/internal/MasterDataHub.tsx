import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isMasterDataSectionShown } from '../../domain/internalNavPolicy';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  Cable,
  CheckCircle2,
  Coins,
  Download,
  Layers3,
  Search,
  ShieldAlert,
  Ship,
  SlidersHorizontal,
} from 'lucide-react';
import { WoodenDrumIcon } from '../common/WoodenDrumIcon';
import { useAuth } from '../../context/AuthContext';
import { computeMasterDataQuality, type MasterDataQualityResult } from '../../services/masterDataQualityService';
import { rollbackNotice } from '../../domain/masterImportRollback';
import { DrumMasterAdminPanel } from './DrumMasterAdminPanel';
import { CustomerMasterAdminPanel } from './CustomerMasterAdminPanel';
import {
  deactivateRawMaterialViaApi,
  downloadMasterExcel,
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
import { Tabs } from '../ui';
import { TechnicalOfficeExcelPreImport } from '../cable-configurator/v2/components/TechnicalOfficeExcelPreImport';
import { TechnicalOfficeMasterParams } from '../cable-configurator/v2/components/TechnicalOfficeMasterParams';
import { TechnicalOfficeMappingQueue } from '../cable-configurator/v2/components/TechnicalOfficeMappingQueue';
import { TechnicalOfficeBomGovernanceQueue } from '../cable-configurator/v2/components/TechnicalOfficeBomGovernanceQueue';
import { isTechnicalOfficeTabHidden } from '../../domain/technicalOfficeHiddenModules';
import { MarketMetalImportPanel } from './MarketMetalImportPanel';
import { PackingOptionsPanel } from './packing/PackingOptionsPanel';
import { DrumSafetyPanel } from './packing/DrumSafetyPanel';
import { ContainerSafetyPanel } from './packing/ContainerSafetyPanel';
import { ShippingCostMasterPanel } from './ShippingCostMasterPanel';
import { MasterDataReadinessPanel } from './MasterDataReadinessPanel';
import { CableMasterAttachmentsButton } from './CableMasterAttachmentsPanel';
import { CableVersionsButton } from './CableVersionsPanel';
import { canEditLineTechnicalAttachments } from '../../domain/inquiryLineAttachments';
import {
  CableBomRawMaterial,
  DrumMasterRecord,
  ImportBatchRecord,
  MasterCableCatalogItem,
  RawMaterialMasterRecord,
} from '../../types';
import { DashboardStatCard } from '../common/DashboardStatCard';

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

function FilterBar({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative max-w-md">
      <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-9 pr-3 py-2 text-xs rounded-none border border-slate-200 bg-white"
      />
    </div>
  );
}

function qualityKpiIcon(key: string) {
  const k = key.toLowerCase();
  if (k.includes('drum')) return WoodenDrumIcon;
  if (k.includes('cable')) return Cable;
  if (k.includes('bom')) return Layers3;
  if (k.includes('raw') || k.includes('material')) return Layers3;
  if (k.includes('price') || k.includes('costing')) return Coins;
  if (k.includes('invalid') || k.includes('missing')) return AlertTriangle;
  return ShieldAlert;
}

export const MasterDataHub: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const canEditCableAttachments = canEditLineTechnicalAttachments({
    userType: currentUser?.userType,
    permissions: currentUser?.permissions,
  });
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
  const [q, setQ] = useState('');
  const [importView, setImportView] = useState<'wizard' | 'legacy'>('wizard');
  const [cables, setCables] = useState<MasterCableCatalogItem[]>([]);
  const [boms, setBoms] = useState<CableBomRawMaterial[]>([]);
  const [drums, setDrums] = useState<DrumMasterRecord[]>([]);
  const [rms, setRms] = useState<RawMaterialMasterRecord[]>([]);
  const [batches, setBatches] = useState<ImportBatchRecord[]>([]);
  const [dataSource, setDataSource] = useState<'POSTGRESQL' | 'LOCALSTORAGE_FALLBACK'>('LOCALSTORAGE_FALLBACK');
  const [actionError, setActionError] = useState<string | null>(null);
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
    if (!jwtToken || !window.confirm(`Rollback import ${batch.batchNumber}? Later edits will be preserved as conflicts.`)) return;
    setActionError(null);
    setRollingBack(batch.batchNumber);
    const result = await rollbackMasterImport(batch.batchNumber, jwtToken);
    setRollingBack(null);
    if (result.ok === false) {
      setActionError(result.error);
      return;
    }
    const notice = rollbackNotice(result);
    if (notice) setActionError(notice);
    await reload();
  };

  const onDownloadImportReport = async (batch: ImportBatchRecord) => {
    if (!jwtToken) return;
    const result = await downloadMasterImportReport(batch.batchNumber, jwtToken);
    if (result.ok === false) setActionError(result.error);
  };

  const allTabs: { id: HubTab; label: string; icon: React.ElementType }[] = [
    { id: 'quality', label: 'Data Quality', icon: ShieldAlert },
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

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#ccdcec] px-[22px] py-[18px]">
        <span className="block text-[12px] tracking-[0.14em] uppercase text-[#3373b5]">
          Administration · Master data
        </span>
        <h1 className="eq-h1 mt-1">Cable, BOM, Raw Material & Drum Masters</h1>
        <p className="text-[15px] text-black mt-1.5 max-w-4xl">
          Official Energya master files are imported through the Import Center. Grids and data-quality figures read the
          database. <span className="eq-muted">Source: {dataSource}</span>
        </p>
        {actionError ? <p role="alert" className="mt-2 border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] text-red-700">{actionError}</p> : null}
      </div>

      <div className="flex flex-wrap bg-white border border-[#ccdcec]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setTab(t.id);
              setSearchParams({ tab: t.id }, { replace: true });
              setQ('');
            }}
            role="tab"
            aria-selected={tab === t.id}
            className={`px-[14px] py-3 text-[14px] flex items-center gap-1.5 border-b-[3px] ${
              tab === t.id ? 'border-[#f05335] text-[#0050a2] font-bold' : 'border-transparent text-black hover:text-[#0050a2]'
            }`}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'import' && (
        <div className="space-y-5">
          <Tabs
            items={[
              { id: 'wizard', label: 'Import Wizard' },
              { id: 'legacy', label: 'Legacy templates' },
            ]}
            activeId={importView}
            onChange={(id) => setImportView(id as 'wizard' | 'legacy')}
          />
          {importView === 'wizard' ? (
            <ImportCenterPage />
          ) : (
            <>
              <MasterDataImport />
              {/* Moved from Technical Office in rc6: bulk Excel pre-import (Method B) of engineering cable rows. */}
              <section className="eq-card p-0" aria-label="Bulk Excel pre-import">
                <header className="border-b border-[#ccdcec] px-4 py-3">
                  <h2 className="eq-h2">Bulk Excel pre-import (Method B)</h2>
                  <p className="text-[13px] text-[#3373b5]">Validate engineering cable rows from Excel before they are mapped and approved.</p>
                </header>
                <div className="p-4">
                  <TechnicalOfficeExcelPreImport />
                </div>
              </section>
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

      {tab === 'readiness' && (
        <div className="bg-white rounded-none border border-slate-200 p-5">
          <h3 className="text-sm font-bold mb-3">Increment 5 — data governance readiness</h3>
          <MasterDataReadinessPanel />
        </div>
      )}

      {tab === 'quality' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
            {Object.entries(quality.kpi).map(([k, v]) => (
              <DashboardStatCard
                key={k}
                icon={qualityKpiIcon(k)}
                label={k.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())}
                value={v}
              />
            ))}
          </div>
          <div className="bg-white rounded-none border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold">
              Issues ({quality.issues.length} shown, first 200)
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 sticky top-0">
                  <tr>
                    <th className="p-2 text-left">Severity</th>
                    <th className="p-2 text-left">Domain</th>
                    <th className="p-2 text-left">Key</th>
                    <th className="p-2 text-left">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {quality.issues.slice(0, 200).map((i, idx) => (
                    <tr key={idx} className="border-t border-slate-100">
                      <td className="p-2">
                        <span
                          className={`px-1.5 py-0.5 rounded-none font-bold ${
                            i.severity === 'ERROR'
                              ? 'bg-red-100 text-red-700'
                              : i.severity === 'WARNING'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {i.severity}
                        </span>
                      </td>
                      <td className="p-2">{i.domain}</td>
                      <td className="p-2 font-mono">{i.key}</td>
                      <td className="p-2">{i.message}</td>
                    </tr>
                  ))}
                  {quality.issues.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-slate-500">
                        No quality issues in current store. Import official extracts if masters are empty.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-white rounded-none border border-slate-200 p-4">
            <h3 className="text-sm font-bold mb-2">Recent import batches</h3>
            {batches.length === 0 ? (
              <p className="text-xs text-slate-500">No import batches yet. Use Import Center.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="p-1">Batch</th>
                    <th className="p-1">Type</th>
                    <th className="p-1">File</th>
                    <th className="p-1">OK / Err</th>
                    <th className="p-1">Status</th>
                    <th className="p-1">Report</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.slice(0, 12).map((b) => (
                    <tr key={b.batchNumber} className="border-t border-slate-100">
                      <td className="p-1 font-mono">{b.batchNumber}</td>
                      <td className="p-1">{b.dataType}</td>
                      <td className="p-1">{b.sourceFile}</td>
                      <td className="p-1">
                        {b.successCount}/{b.errorCount}
                      </td>
                      <td className="p-1 font-bold">
                        <span>{b.status}</span>
                        {b.status === 'COMMITTED' && jwtToken ? (
                          <button
                            type="button"
                            className="ml-2 text-[11px] text-red-700 underline disabled:opacity-50"
                            disabled={rollingBack === b.batchNumber}
                            onClick={() => void onRollbackImport(b)}
                          >
                            {rollingBack === b.batchNumber ? 'Rolling back…' : 'Rollback'}
                          </button>
                        ) : null}
                      </td>
                      <td className="p-1">
                        {jwtToken ? (
                          <button type="button" className="inline-flex items-center gap-1 text-[11px] text-[#0050a2] underline" onClick={() => void onDownloadImportReport(b)}>
                            <Download className="h-3 w-3" /> XLSX
                          </button>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'customers' && <CustomerMasterAdminPanel jwtToken={jwtToken} onError={setActionError} />}
      {tab === 'cables' && (
        <CableGrid
          cables={cables}
          q={q}
          setQ={setQ}
          jwtToken={jwtToken}
          canEditAttachments={canEditCableAttachments}
        />
      )}
      {tab === 'boms' && <BomGrid boms={boms} q={q} setQ={setQ} jwtToken={jwtToken} />}
      {tab === 'raw' && <RawGrid rms={rms} q={q} setQ={setQ} jwtToken={jwtToken} onDeactivate={onDeactivateRm} />}
      {tab === 'drums' && (
        <DrumMasterAdminPanel drums={drums} jwtToken={jwtToken} onReload={reload} onError={setActionError} />
      )}
    </div>
  );
};

function CableGrid({
  cables,
  q,
  setQ,
  jwtToken,
  canEditAttachments,
}: {
  cables: MasterCableCatalogItem[];
  q: string;
  setQ: (v: string) => void;
  jwtToken?: string | null;
  canEditAttachments: boolean;
}) {
  const rows = cables.filter((c) =>
    `${c.cableCode} ${c.itemCode} ${c.customerCode} ${c.family || ''} ${c.description}`
      .toLowerCase()
      .includes(q.toLowerCase())
  );
  return (
    <div className="bg-white rounded-none border border-slate-200 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="text-sm font-bold">Cable Master ({rows.length})</h3>
        <div className="flex items-center gap-2 flex-wrap">
          <FilterBar value={q} onChange={setQ} placeholder="Search material / item / spec / description" />
          <button
            type="button"
            className="px-3 py-2 text-xs font-bold rounded-none border border-slate-200"
            onClick={() => void downloadMasterExcel('cables', jwtToken || '', { q })}
          >
            Export Excel
          </button>
        </div>
      </div>
      <div className="overflow-x-auto max-h-[560px]">
        <table className="w-full text-[11px]">
          <thead className="bg-slate-50 sticky top-0">
            <tr>
              <th className="p-2 text-left">Material No</th>
              <th className="p-2 text-left">Item Code</th>
              <th className="p-2 text-left">Spec</th>
              <th className="p-2 text-left">Family</th>
              <th className="p-2 text-left">Description</th>
              <th className="p-2 text-right">Weight</th>
              <th className="p-2 text-right">Ø</th>
              <th className="p-2 text-left">Price</th>
              <th className="p-2 text-center">Attachments</th>
              <th className="p-2 text-center">Versions</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 500).map((c) => (
              <tr key={c.id} className="border-t border-slate-100">
                <td className="p-2 font-mono font-bold">{c.cableCode}</td>
                <td className="p-2 font-mono">{c.itemCode}</td>
                <td className="p-2">{c.customerCode}</td>
                <td className="p-2">{c.family || '—'}</td>
                <td className="p-2 max-w-[320px] truncate">{c.description}</td>
                <td className="p-2 text-right font-mono">{c.approxWeightKgKm}</td>
                <td className="p-2 text-right font-mono">{c.outerDiameterMm}</td>
                <td className="p-2">
                  {c.priceConfigured === false ? (
                    <span className="text-amber-700 font-bold">PRICE_NOT_CONFIGURED</span>
                  ) : (
                    c.standardPriceUsdPerM
                  )}
                </td>
                <td className="p-2 text-center">
                  <CableMasterAttachmentsButton
                    materialNumber={c.cableCode}
                    jwtToken={jwtToken}
                    canEdit={canEditAttachments}
                  />
                </td>
                <td className="p-2 text-center">
                  <CableVersionsButton materialNumber={c.cableCode} jwtToken={jwtToken} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BomGrid({
  boms,
  q,
  setQ,
  jwtToken,
}: {
  boms: CableBomRawMaterial[];
  q: string;
  setQ: (v: string) => void;
  jwtToken?: string | null;
}) {
  const rows = boms.filter((b) =>
    `${b.cableMaterialNumber} ${b.rawMaterial} ${b.customerCode} ${b.itemCode}`.toLowerCase().includes(q.toLowerCase())
  );
  return (
    <div className="bg-white rounded-none border border-slate-200 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="text-sm font-bold">Cable BOM ({rows.length})</h3>
        <div className="flex items-center gap-2 flex-wrap">
          <FilterBar value={q} onChange={setQ} placeholder="Search cable / RM / spec" />
          <button
            type="button"
            className="px-3 py-2 text-xs font-bold rounded-none border border-slate-200"
            onClick={() => void downloadMasterExcel('cable-boms', jwtToken || '', { q })}
          >
            Export Excel
          </button>
        </div>
      </div>
      <p className="text-[11px] text-slate-500" data-testid="bom-grid-version-note">Each cable shows one version of its BOM: the one in force. A cable marked &quot;none in force&quot; shows all its lines.</p>
      <div className="overflow-x-auto max-h-[560px]">
        <table className="w-full text-[11px]">
          <thead className="bg-slate-50 sticky top-0">
            <tr>
              <th className="p-2 text-left">Cable</th>
              <th className="p-2 text-right">BOM version</th>
              <th className="p-2 text-left">Item</th>
              <th className="p-2 text-left">Spec</th>
              <th className="p-2 text-left">RM</th>
              <th className="p-2 text-right">Consumption</th>
              <th className="p-2 text-left">UOM</th>
              <th className="p-2 text-right">Scrap %</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 800).map((b, i) => (
              <tr key={b.id || i} className="border-t border-slate-100">
                <td className="p-2 font-mono">{b.cableMaterialNumber}</td>
                <td className="p-2 text-right font-mono">{b.bomVersion ?? '—'}{b.noBomVersionInForce ? ' (none in force)' : ''}</td>
                <td className="p-2 font-mono">{b.itemCode}</td>
                <td className="p-2">{b.customerCode}</td>
                <td className="p-2 font-mono">{b.rawMaterial}</td>
                <td className="p-2 text-right font-mono">{b.weight}</td>
                <td className="p-2">{b.unitKm}</td>
                <td className="p-2 text-right font-mono">{b.scrapPercent != null ? `${b.scrapPercent}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RawGrid({
  rms,
  q,
  setQ,
  jwtToken,
  onDeactivate,
}: {
  rms: RawMaterialMasterRecord[];
  q: string;
  setQ: (v: string) => void;
  jwtToken?: string | null;
  onDeactivate: (code: string) => void;
}) {
  const rows = rms.filter((r) =>
    `${r.rawMaterialCode} ${r.description}`.toLowerCase().includes(q.toLowerCase())
  );
  return (
    <div className="bg-white rounded-none border border-slate-200 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="text-sm font-bold">Raw Materials ({rows.length})</h3>
        <div className="flex items-center gap-2 flex-wrap">
          <FilterBar value={q} onChange={setQ} placeholder="Search RM code / description" />
          <button
            type="button"
            className="px-3 py-2 text-xs font-bold rounded-none border border-slate-200"
            onClick={() => void downloadMasterExcel('raw-materials', jwtToken || '', { q })}
          >
            Export Excel
          </button>
        </div>
      </div>
      <div className="overflow-x-auto max-h-[560px]">
        <table className="w-full text-[11px]">
          <thead className="bg-slate-50 sticky top-0">
            <tr>
              <th className="p-2 text-left">Code</th>
              <th className="p-2 text-left">Description</th>
              <th className="p-2 text-left">UOM</th>
              <th className="p-2 text-left">Currency</th>
              <th className="p-2 text-left">Price</th>
              <th className="p-2 text-left">Status</th>
              <th className="p-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="p-2 font-mono font-bold">{r.rawMaterialCode}</td>
                <td className="p-2">{r.description}</td>
                <td className="p-2">{r.uom}</td>
                <td className="p-2">{r.currency || '—'}</td>
                <td className="p-2">
                  {r.priceHidden ? (
                    <span className="text-slate-500">For Costing</span>
                  ) : r.priceStatus === 'PRICE_NOT_CONFIGURED' ? (
                    <span className="text-amber-700 font-bold">PRICE_NOT_CONFIGURED</span>
                  ) : (
                    r.price
                  )}
                </td>
                <td className="p-2">{r.status}</td>
                <td className="p-2">
                  {r.status === 'ACTIVE' && (
                    <button
                      className="text-[10px] font-bold text-red-600"
                      onClick={() => onDeactivate(r.rawMaterialCode)}
                    >
                      Deactivate
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

