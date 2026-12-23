import React from 'react';
import type { CustomCableDetailDto } from '../../services/customCableRequestApiService';
import { formatDuration } from '../../domain/requestSlaTimeline';

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

const ACTION_LABEL: Record<string, string> = {
  assign: 'Assigned',
  take: 'Taken',
  release: 'Released',
  return_to_engineer: 'Returned to engineer',
  mark_cable_created: 'Submitted for approval',
};

export const DrawerSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-1.5 border-b border-slate-200 pb-3">
    <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</h3>
    {children}
  </section>
);

const Fact: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="min-w-0">
    <dt className="text-[10px] text-slate-500">{label}</dt>
    <dd className="truncate text-xs font-medium text-slate-900 tabular-nums">{value}</dd>
  </div>
);

export const RequestFacts: React.FC<{ detail: CustomCableDetailDto; statusLabel: string }> = ({ detail, statusLabel }) => {
  const r = detail.request;
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
      <Fact label="INQ number" value={dash(r.inquiryNumber)} />
      <Fact label="Line" value={dash(r.lineNumber)} />
      <Fact label="TCR number" value={r.requestNumber} />
      <Fact label="Process" value={r.vip ? 'VIP fast track' : r.processCode ? 'Standard' : '—'} />
      <Fact label="Customer" value={dash(r.customerName)} />
      <Fact label="Status" value={statusLabel} />
      <Fact label="Requested quantity" value={r.requestedQuantity != null ? r.requestedQuantity.toLocaleString() : '—'} />
      <Fact label="Requested length (m)" value={r.requestedLengthMeters != null ? r.requestedLengthMeters.toLocaleString() : '—'} />
      <div className="col-span-2">
        <dt className="text-[10px] text-slate-500">Cable description</dt>
        <dd className="text-xs font-medium text-slate-900">{dash(r.description)}</dd>
      </div>
    </dl>
  );
};

export const CableSpecs: React.FC<{ cable: CustomCableDetailDto['cable'] }> = ({ cable }) => {
  if (!cable) return <p className="text-xs text-slate-500">No cable has been created yet.</p>;
  const attributes = Object.entries(cable.attributes).filter(([, v]) => v);
  return (
    <div className="space-y-1.5">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Fact label="Material number" value={<span className="font-mono">{cable.materialNumber}</span>} />
        <Fact label="Approval" value={cable.approvalStatus} />
        <Fact label="Outer diameter (mm)" value={cable.outerDiameterMm} />
        <Fact label="Weight (kg/km)" value={cable.weightKgKm} />
        <Fact label="Item code" value={dash(cable.itemCode)} />
        <Fact label="Specification code" value={dash(cable.specificationCode)} />
        <div className="col-span-2">
          <dt className="text-[10px] text-slate-500">Cable Master description</dt>
          <dd className="text-xs font-medium text-slate-900">{dash(cable.description)}</dd>
        </div>
      </dl>
      {Object.keys(cable.parameters).length > 0 && (
        <dl aria-label="Other imported parameters" className="grid grid-cols-3 gap-x-3 gap-y-1.5 rounded-none border border-slate-200 p-2">
          {Object.entries(cable.parameters).map(([label, value]) => (
            <Fact key={label} label={label} value={value} />
          ))}
        </dl>
      )}
      {attributes.length > 0 && (
        <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 rounded-none bg-slate-50 p-2">
          {attributes.map(([key, value]) => (
            <Fact key={key} label={key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())} value={value} />
          ))}
        </dl>
      )}
    </div>
  );
};

/** Which BOM the table shows: the line's own version, the one in force, the only one, or (none in force) every line with its version. */
const bomVersionText = (v: NonNullable<CustomCableDetailDto['bomVersion']>) =>
  v.basis === 'NONE_IN_FORCE'
    ? 'No BOM version in force: all lines of this cable are shown.'
    : v.basis === 'ONLY'
      ? `BOM version ${v.versionNo}.`
      : `BOM version ${v.versionNo}: ${v.basis === 'LINE' ? 'the one this quotation line is made with' : 'the one in force'}.`;

export const BomTable: React.FC<{ bom: CustomCableDetailDto['bom']; version?: CustomCableDetailDto['bomVersion'] }> = ({ bom, version }) =>
  bom.length === 0 ? (
    <p className="text-xs text-slate-500">No BOM lines yet.</p>
  ) : (
    <>
    {version && <p className="mb-1 text-[11px] text-slate-500" data-testid="bom-version-shown">{bomVersionText(version)}</p>}
    <table className="w-full text-left text-[11px]">
      <thead className="text-[10px] uppercase text-slate-500">
        <tr>
          <th className="py-1 pr-2">Code</th>
          <th className="py-1 pr-2">Name</th>
          <th className="py-1 pr-2 text-right">Qty</th>
          <th className="py-1 pr-2">Unit</th>
          <th className="py-1">Stage</th>
          {version?.basis === 'NONE_IN_FORCE' && <th className="py-1 pl-2 text-right">Version</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {bom.map((line, i) => (
          <tr key={`${line.rawMaterialCode}-${line.processStage}-${i}`}>
            <td className="py-1 pr-2 font-mono font-bold">{line.rawMaterialCode}</td>
            <td className="py-1 pr-2">{dash(line.rawMaterialName)}</td>
            <td className="py-1 pr-2 text-right tabular-nums">{line.quantity}</td>
            <td className="py-1 pr-2">{line.unit}</td>
            <td className="py-1">{line.processStage ? line.processStage.charAt(0) + line.processStage.slice(1).toLowerCase() : '—'}</td>
            {version?.basis === 'NONE_IN_FORCE' && <td className="py-1 pl-2 text-right tabular-nums">{line.bomVersion ?? '—'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
    </>
  );

export const CommentsList: React.FC<{ comments: CustomCableDetailDto['comments'] }> = ({ comments }) =>
  comments.length === 0 ? (
    <p className="text-xs text-slate-500">No comments.</p>
  ) : (
    <ul className="space-y-1.5">
      {comments.map((c) => (
        <li key={c.id} className="rounded-none bg-slate-50 p-2 text-xs">
          <p className="text-[10px] text-slate-500">
            {c.authorName} · {new Date(c.createdAt).toLocaleString()}
          </p>
          <p className="whitespace-pre-wrap text-slate-800">{c.content}</p>
        </li>
      ))}
    </ul>
  );

const CABLE_FIELD_LABELS: Record<string, string> = {
  family: 'Cable Family',
  familySubType: 'Family Sub-type',
  voltage: 'Voltage',
  voltageClass: 'Voltage Class',
  voltageLevel: 'Voltage Level',
  u0: 'U0',
  u: 'U',
  u0_u: 'U0/U',
  um: 'Um',
  applicableConstruction: 'Applicable Construction',
  standard: 'Standard',
  constructionLogic: 'Construction Logic',
  conductorMaterial: 'Conductor Material',
  conductorClass: 'Conductor Class',
  conductorConstruction: 'Conductor Construction',
  conductorShape: 'Conductor Shape',
  conductorCompacting: 'Conductor Compacting',
  conductorSize: 'Conductor Size (mm²)',
  conductorWaterTight: 'Conductor Water Tight',
  cores: 'Cores',
  coresCount: 'Cores Count',
  insulation: 'Insulation',
  insulationColor: 'Insulation Color',
  insulationThicknessMm: 'Insulation Thickness (mm)',
  semiConApplicable: 'Semi-Con Applicable',
  innerSemiConductor: 'Inner Semi-Conductor',
  outerSemiConductor: 'Outer Semi-Conductor',
  outerSemiConductorType: 'Outer Semi-Conductor Type',
  screenType: 'Screen Type',
  screenMaterial: 'Screen Material',
  screenCSA: 'Screen CSA (mm²)',
  screenWaterTight: 'Screen Water Tight',
  screenConstruction: 'Screen Construction',
  fillerBinder: 'Filler / Binder',
  bedding: 'Bedding',
  armour: 'Armour',
  armourMaterial: 'Armour Material',
  armourCSA: 'Armour CSA (mm²)',
  armourWaterTight: 'Armour Water Tight',
  innerSheath: 'Inner Sheath',
  sheathing: 'Outer Sheath',
  sheathingColor: 'Outer Sheath Color',
  waterTight: 'Overall Water Tight',
  termiteProtection: 'Termite Protection',
  uvResistant: 'UV Resistant',
  cpr: 'CPR',
  cprClass: 'CPR Class',
  specialArea: 'Special Area',
  graphite: 'Graphite',
  edr: 'EDR',
  coreIdentification: 'Core Identification',
  coreNumbering: 'Core Numbering',
  customerIdentification: 'Customer Identification',
  coreConstruction: 'Core Construction',
  cuttingLength: 'Cutting Length (m)',
  lengthTolerance: 'Length Tolerance',
  drumType: 'Drum Type',
  specialCustomerRequirements: 'Special Requirements',
};

/** Read-only grid of all customer cable configuration parameters sent with the request. */
/** Nested configuration values (selections, imported cable, specification rows) as readable text, never [object Object]. */
function readableConfigValue(val: unknown): string {
  if (val == null) return '—';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (Array.isArray(val)) return val.map(readableConfigValue).filter((v) => v && v !== '—').join(', ') || '—';
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    const named = rec.materialNumber ?? rec.label ?? rec.name ?? rec.description ?? rec.value;
    if (named != null && typeof named !== 'object') {
      const extra = rec.description && rec.description !== named ? ` · ${String(rec.description)}` : '';
      return `${String(named)}${extra}`;
    }
    return Object.entries(rec)
      .filter(([, v]) => v != null && v !== '' && typeof v !== 'object')
      .map(([k, v]) => `${k}: ${typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}`)
      .join(' · ') || '—';
  }
  return String(val);
}

export const CustomerCableConfig: React.FC<{ configuration: unknown }> = ({ configuration }) => {
  if (!configuration || typeof configuration !== 'object') {
    return <p className="text-xs text-slate-500">No cable configuration data was sent with this request.</p>;
  }
  const entries = Object.entries(configuration as Record<string, unknown>).filter(([key, val]) => {
    if (key === 'selectionMode' || key === 'coreColors' || key === 'specialAdditives') return false;
    if (val === null || val === undefined || val === '') return false;
    if (Array.isArray(val) && val.length === 0) return false;
    return true;
  });
  if (entries.length === 0) return <p className="text-xs text-slate-500">No cable parameters were configured.</p>;
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
      {entries.map(([key, val]) => {
        const label = CABLE_FIELD_LABELS[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
        const value = readableConfigValue(val);
        return <Fact key={key} label={label} value={value} />;
      })}
    </dl>
  );
};

export const EngineerAndTimeline: React.FC<{ detail: CustomCableDetailDto }> = ({ detail }) => (
  <div className="space-y-2">
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
      <Fact label="Current engineer" value={dash(detail.engineer.name)} />
      <Fact label="Opened" value={when(detail.timestamps.openedAt)} />
      <Fact label="Assigned" value={when(detail.timestamps.assignedAt)} />
      <Fact label="Submitted for approval" value={when(detail.timestamps.submittedForApprovalAt)} />
      <Fact label="Approved" value={when(detail.timestamps.approvedAt)} />
    </dl>
    <dl className="grid grid-cols-3 gap-2 rounded-none border border-slate-200 p-2">
      <Fact label="Total elapsed" value={formatDuration(detail.sla.totalMs)} />
      <Fact label="With engineer" value={formatDuration(detail.sla.withEngineerMs)} />
      <Fact label="Waiting for Tech Lead" value={formatDuration(detail.sla.waitingForLeadMs)} />
    </dl>
    {detail.engineerHistory.length > 0 && (
      <ol className="space-y-0.5 text-[11px] text-slate-700">
        {detail.engineerHistory.map((h, i) => (
          <li key={`${h.at}-${i}`}>
            <span className="tabular-nums text-slate-500">{new Date(h.at).toLocaleString()}</span> · {ACTION_LABEL[h.action] || h.action}
            {h.holderName ? ` · ${h.holderName}` : ''}
            {h.byName ? ` (by ${h.byName})` : ''}
          </li>
        ))}
      </ol>
    )}
  </div>
);
