import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  createCustomCableApi,
  getCustomCableDetailApi,
  listCustomCableWorkbench,
  transitionCustomCableRequestApi,
  type CustomCableDetailDto,
  type CustomCableRequestDto,
} from '../../services/customCableRequestApiService';
import { CustomCableBomForm } from '../custom-cable/CustomCableBomForm';
import { CableCrossSection, layersFromConstruction } from '../ui/CableCrossSection';
import { CUSTOM_CABLE_BOM_STAGES } from '../../domain/customCableBom';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';
import { TicketMatchingPanel, UploadedCablesCatalogPanel } from './DesignBomMatchingPanel';

const LABEL: Record<string, string> = {
  family: 'Family', voltage: 'Voltage', standard: 'Standard', conductor: 'Conductor material', conductorSize: 'Cores × size',
  cores: 'Cores', insulation: 'Insulation', screen: 'Screen', armour: 'Armour', sheath: 'Outer sheath', sheathColour: 'Sheath colour', coreColour: 'Core colours',
};
const humanize = (k: string) => LABEL[k] || k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The requested parameters, whatever shape the request stored (configurator selections, imported workbook or search). */
export function requestedParameters(configuration: unknown): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || Array.isArray(o) || depth > 2) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (v == null || v === '') continue;
      if (typeof v === 'object') visit(v, depth + 1);
      else if (!/id$|token|kind|version/i.test(k)) out.push([humanize(k), String(v)]);
    }
  };
  visit(configuration, 0);
  return out.slice(0, 45);
}

/** Technical Office · Design workbench: parameters, cross-section, calculated values and the BOM by layer for one ticket. */
export function TeDesignWorkbench({ requestId, onPick, onOpenRelease }: { requestId: string | null; onPick: (id: string) => void; onOpenRelease: (id: string) => void }) {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken || '';
  const [list, setList] = useState<CustomCableRequestDto[]>([]);
  const [detail, setDetail] = useState<CustomCableDetailDto | null>(null);
  const [editing, setEditing] = useState(false);
  const [matchPrefill, setMatchPrefill] = useState<CustomCableMatchPrefill | null>(null);
  const [viewMode, setViewMode] = useState<'ticket' | 'uploaded'>('ticket');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    listCustomCableWorkbench(token, 'technical_office')
      .then((r) => setList(r.requests.filter((x) => x.state === 'TO_IN_REVIEW' || x.state === 'CABLE_CREATED')))
      .catch((e) => setError((e as Error).message));
  }, [token]);

  const load = useCallback(async () => {
    if (!token || !requestId) return setDetail(null);
    try {
      setDetail(await getCustomCableDetailApi(token, requestId));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token, requestId]);
  useEffect(() => {
    setEditing(false);
    setMatchPrefill(null);
    void load();
  }, [load]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const params = useMemo(() => requestedParameters(detail?.request.configuration), [detail]);
  const bomByStage = useMemo(() => {
    const order = [...CUSTOM_CABLE_BOM_STAGES, ''] as string[];
    return [...(detail?.bom || [])].sort((a, b) => order.indexOf(a.processStage) - order.indexOf(b.processStage));
  }, [detail]);

  const mine = list.filter((r) => r.holderUserId === currentUser?.id);
  const r = detail?.request;
  const cable = detail?.cable;
  const canEdit = r?.state === 'TO_IN_REVIEW';

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-white border border-[#ccdcec] px-[22px] py-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="eq-h1">Design workbench</h2>
          <p className="text-[14px]">{r ? `${r.customerName || 'Customer'} · ${r.inquiryNumber ? `${r.inquiryNumber} line ${r.lineNumber ?? ''}` : 'direct request'} · ${r.requestNumber}` : 'Pick a ticket in technical design or browse uploaded cables.'}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex gap-1" role="tablist" aria-label="Design workbench mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'ticket'}
              className={viewMode === 'ticket' ? 'eq-btn' : 'eq-btn2'}
              onClick={() => setViewMode('ticket')}
            >
              Ticket Design
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'uploaded'}
              className={viewMode === 'uploaded' ? 'eq-btn' : 'eq-btn2'}
              onClick={() => setViewMode('uploaded')}
            >
              Uploaded Cables &amp; Matching
            </button>
          </div>
          <label className="eq-label min-w-[280px]">
            Ticket
            <select className="eq-input" value={requestId || ''} onChange={(e) => { if (e.target.value) { setViewMode('ticket'); onPick(e.target.value); } }}>
              <option value="">Choose a ticket…</option>
              {(mine.length ? mine : list).map((x) => (
                <option key={x.id} value={x.id}>{x.requestNumber} · {x.description.slice(0, 48)}</option>
              ))}
            </select>
          </label>
        </div>
      </section>
      {error ? <div role="alert" className="border border-[#f05335] bg-[#fdeeea] px-3 py-2 text-[14px]">{error}</div> : null}
      {notice ? <div role="status" className="border border-[#99b9da] bg-[#eef4fa] px-3 py-2 text-[14px]">{notice}</div> : null}

      {viewMode === 'uploaded' ? (
        <UploadedCablesCatalogPanel
          token={token}
          onOpenTicket={(id) => {
            setViewMode('ticket');
            onPick(id);
          }}
          onError={(msg) => setError(msg)}
        />
      ) : !r ? null : (
        <>
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-start">
            <section className="eq-card p-4">
              <div className="flex justify-between items-baseline mb-2">
                <h3 className="eq-h2">Requested parameters</h3>
                <span className="text-[12px] text-[#3373b5]">{params.length} shown</span>
              </div>
              {params.length === 0 ? (
                <p className="eq-muted">The request carries only a description: {r.description}</p>
              ) : (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[14px]">
                  {params.map(([k, v], i) => (
                    <React.Fragment key={`${k}-${i}`}>
                      <dt className="text-[#3373b5]">{k}</dt>
                      <dd className="m-0 break-words">{v}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
            </section>
            <section className="eq-card p-4">
              <h3 className="eq-h2 mb-2">Cross-section</h3>
              {cable ? (
                <CableCrossSection layers={layersFromConstruction(cable.attributes)} size={200} />
              ) : (
                <p className="eq-muted">Drawn once the cable construction is saved.</p>
              )}
            </section>
            <section className="eq-card p-4">
              <h3 className="eq-h2 mb-2">Calculated design values</h3>
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-y-1.5 text-[14px]">
                <dt>Material number</dt><dd className="m-0 font-semibold tabular-nums">{cable?.materialNumber || r.createdMaterialNumber || '—'}</dd>
                <dt>Overall diameter</dt><dd className="m-0 tabular-nums">{cable ? `${cable.outerDiameterMm} mm` : '[mm]'}</dd>
                <dt>Total weight</dt><dd className="m-0 tabular-nums">{cable ? `${cable.weightKgKm} kg/km` : '[kg/km]'}</dd>
                <dt>BOM items</dt><dd className="m-0 tabular-nums">{detail.bom.length}</dd>
                <dt>Approval status</dt><dd className="m-0">{cable?.approvalStatus || 'Not created'}</dd>
              </dl>
              {cable ? <p className="mt-2 text-[14px]"><b>Description:</b> {cable.description}</p> : null}
            </section>
          </div>

          <TicketMatchingPanel
            token={token}
            requestId={r.id}
            canEdit={canEdit}
            busy={busy}
            onStartFromMatch={(prefill) => {
              setMatchPrefill(prefill);
              setEditing(true);
            }}
            onNotice={(msg) => {
              setError(null);
              setNotice(msg);
            }}
            onError={(msg) => setError(msg)}
            onUploaded={load}
          />

          <section className="eq-card p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="eq-h2">Bill of materials by layer</h3>
              <div className="flex flex-wrap gap-2">
                {canEdit ? (
                  <button
                    type="button"
                    className="eq-btn2"
                    onClick={() => {
                      setMatchPrefill(null);
                      setEditing((v) => !v);
                    }}
                  >
                    {editing ? 'Close editor' : cable ? 'Edit cable & BOM' : 'Build cable & BOM'}
                  </button>
                ) : null}
                {canEdit && cable && detail.bom.length > 0 ? (
                  <button type="button" className="eq-btn" disabled={busy}
                    onClick={() => run('Sent for approval. The Technical Office manager is notified.', () => transitionCustomCableRequestApi(token, r.id, 'mark_cable_created'))}>
                    Send for approval
                  </button>
                ) : null}
                {r.state === 'CABLE_CREATED' ? <button type="button" className="eq-btn2" onClick={() => onOpenRelease(r.id)}>View approval</button> : null}
              </div>
            </div>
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
                  run('Cable and BOM saved. Send it for approval when ready.', async () => {
                    const res = await createCustomCableApi(token, r.id, input);
                    setEditing(false);
                    setMatchPrefill(null);
                    const twins = res.warnings.filter((w) => w.code === 'IDENTICAL_BOM').map((w) => w.materialNumber);
                    if (twins.length) setNotice(`Saved. Warning: the BOM is identical to ${twins.join(', ')}.`);
                  })
                }
                onCancel={() => {
                  setEditing(false);
                  setMatchPrefill(null);
                }}
              />
            ) : bomByStage.length === 0 ? (
              <p className="eq-muted">No BOM yet. Build the cable to add materials layer by layer.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="eq-table min-w-[620px]">
                  <thead><tr><th>Layer</th><th>Raw material code</th><th>Material</th><th>Quantity</th></tr></thead>
                  <tbody>
                    {bomByStage.map((b, i) => (
                      <tr key={`${b.rawMaterialCode}-${b.processStage}-${i}`}>
                        <td>{b.processStage ? humanize(b.processStage.toLowerCase()) : '—'}</td>
                        <td className="tabular-nums">{b.rawMaterialCode}</td>
                        <td>{b.rawMaterialName || <span className="eq-chip bg-[#fcddd7] text-black">Not in raw materials</span>}</td>
                        <td className="tabular-nums">{b.quantity} {b.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
