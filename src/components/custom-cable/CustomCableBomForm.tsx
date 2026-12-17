import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Plus, Trash2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { fetchMasterRawMaterials } from '../../services/masterDataApiService';
import type { RawMaterialMasterRecord } from '../../types';
import { CUSTOM_CABLE_BOM_STAGES, CUSTOM_CABLE_BOM_UOMS, defaultBomStage, validateCustomCableBom } from '../../domain/customCableBom';
import {
  buildCableWorkbook,
  CABLE_ATTRIBUTE_HEADERS,
  CABLE_ATTRIBUTE_KEYS,
  parseCableWorkbook,
  type CableAttributes,
  type CableWorkbookCable,
} from '../../domain/cableWorkbook';
import { RawMaterialCombobox } from './RawMaterialCombobox';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from './customCableButtonStyles';
import { getCustomCableDetailApi, type CreateCustomCableInput } from '../../services/customCableRequestApiService';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';

interface BomRow {
  rawMaterialCode: string;
  consumption: string;
  uom: string;
  stage: string;
}

interface ParameterRow {
  label: string;
  value: string;
}

const newRow = (rows: readonly BomRow[]): BomRow => ({ rawMaterialCode: '', consumption: '', uom: 'kg', stage: defaultBomStage('', rows) });

interface Props {
  requestId: string;
  requestNumber: string;
  initialMaterialNumber: string;
  initialPrefill?: CustomCableMatchPrefill | null;
  /** Shown instead of the "Pre-filled from matched cable" note, e.g. when the prefill is the cable being edited. */
  prefillNote?: string | null;
  jwtToken: string | null;
  busy: boolean;
  onSave: (input: CreateCustomCableInput) => void;
  onCancel: () => void;
}

const FIELD = 'mt-1 w-full rounded-none border border-slate-300 p-1.5 text-xs';
const GRID = 'grid grid-cols-[1fr_6rem_5rem_7rem_auto] gap-1.5';
const LABEL = 'text-[11px] font-semibold text-slate-700';
const parameterRows = (parameters: Record<string, string>): ParameterRow[] =>
  Object.entries(parameters).map(([label, value]) => ({ label, value }));

/**
 * Create / edit the customer-only cable from the engineering workbook: one file fills material number,
 * specifications and BOM, every value stays editable, and the reviewed data can be exported again.
 */
export const CustomCableBomForm: React.FC<Props> = ({
  requestId,
  requestNumber,
  initialMaterialNumber,
  initialPrefill,
  prefillNote,
  jwtToken,
  busy,
  onSave,
  onCancel,
}) => {
  const [materialNumber, setMaterialNumber] = useState(initialMaterialNumber || initialPrefill?.materialNumber || '');
  const [itemCode, setItemCode] = useState('');
  const [specificationCode, setSpecificationCode] = useState('');
  const [description, setDescription] = useState(initialMaterialNumber ? '' : initialPrefill?.description || '');
  const [diameter, setDiameter] = useState(initialMaterialNumber ? '' : initialPrefill?.outerDiameterMm || '');
  const [weight, setWeight] = useState(initialMaterialNumber ? '' : initialPrefill?.weightKgKm || '');
  const [attributes, setAttributes] = useState<CableAttributes>(() => {
    if (initialMaterialNumber || !initialPrefill?.attributes) return {};
    return Object.fromEntries(CABLE_ATTRIBUTE_KEYS.map((k) => [k, initialPrefill.attributes[k] ?? ''])) as CableAttributes;
  });
  const [parameters, setParameters] = useState<ParameterRow[]>([]);
  const [bom, setBom] = useState<BomRow[]>(() => {
    if (!initialMaterialNumber && initialPrefill?.bomLines?.length) {
      return initialPrefill.bomLines.map((l) => ({
        rawMaterialCode: l.rawMaterialCode,
        consumption: l.consumption,
        uom: l.uom || 'kg',
        stage: l.stage || 'OTHER',
      }));
    }
    return [newRow([])];
  });
  const [rawMaterials, setRawMaterials] = useState<RawMaterialMasterRecord[]>([]);
  const [rawMaterialsError, setRawMaterialsError] = useState<string | null>(null);
  const [fileCables, setFileCables] = useState<CableWorkbookCable[]>([]);
  const [fileMessage, setFileMessage] = useState<string | null>(() =>
    !initialMaterialNumber && initialPrefill
      ? prefillNote
        ? prefillNote
        : initialPrefill.materialNumber
        ? `Pre-filled from matched cable ${initialPrefill.materialNumber} (${initialPrefill.bomLines.length} BOM item(s)). Confirm Item Code & dimensions before saving.`
        : `Pre-filled from the chosen values (${initialPrefill.bomLines.length} BOM item(s)). Give the cable its material number and confirm Item Code & dimensions before saving.`
      : null
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchMasterRawMaterials(jwtToken).then((res) => {
      if (cancelled) return;
      if (res.ok) setRawMaterials(res.data.filter((m) => m.rawMaterialCode));
      else setRawMaterialsError('Raw materials could not be loaded. Reload to pick from the master.');
    });
    return () => {
      cancelled = true;
    };
  }, [jwtToken]);

  // Editing a saved cable starts from what is stored, so nothing has to be typed or uploaded again.
  useEffect(() => {
    if (!initialMaterialNumber || !jwtToken) return;
    let cancelled = false;
    void getCustomCableDetailApi(jwtToken, requestId)
      .then((detail) => {
        if (cancelled || !detail.cable) return;
        const c = detail.cable;
        setItemCode(c.itemCode);
        setSpecificationCode(c.specificationCode);
        setDescription(c.description);
        setDiameter(String(c.outerDiameterMm));
        setWeight(String(c.weightKgKm));
        setAttributes(Object.fromEntries(CABLE_ATTRIBUTE_KEYS.map((k) => [k, c.attributes[k] ?? ''])) as CableAttributes);
        setParameters(parameterRows(c.parameters));
        if (detail.bom.length > 0) {
          setBom(detail.bom.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: String(l.quantity), uom: l.unit, stage: l.processStage || 'OTHER' })));
        }
      })
      .catch(() => {
        if (!cancelled) setFileMessage('The saved cable could not be loaded. Close the form and try again before saving.');
      });
    return () => {
      cancelled = true;
    };
  }, [initialMaterialNumber, jwtToken, requestId]);

  const applyCable = (cable: CableWorkbookCable) => {
    setMaterialNumber(cable.materialNumber);
    setItemCode(cable.itemCode);
    setSpecificationCode(cable.specificationCode);
    setDescription(cable.description);
    setDiameter(cable.outerDiameterMm == null ? '' : String(cable.outerDiameterMm));
    setWeight(cable.weightKgKm == null ? '' : String(cable.weightKgKm));
    setAttributes(cable.attributes);
    setParameters(parameterRows(cable.parameters));
    setBom(
      cable.bomLines.length
        ? cable.bomLines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: String(l.consumption), uom: l.uom, stage: l.stage }))
        : [newRow([])]
    );
    setWarnings(cable.warnings);
    setProblems([]);
    setFileMessage(`Loaded cable ${cable.materialNumber}: ${cable.bomLines.length} BOM line(s). Review the values before saving.`);
  };

  const readFile = async (file: File) => {
    setProblems([]);
    setWarnings([]);
    setFileCables([]);
    try {
      const book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheets = book.SheetNames.map((name) => ({
        name,
        rows: XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, defval: '' }),
      }));
      const result = parseCableWorkbook(sheets);
      setProblems(result.errors);
      if (result.cables.length === 0) {
        setFileMessage(`No cable could be read from ${file.name}.`);
        return;
      }
      if (result.cables.length === 1) {
        applyCable(result.cables[0]);
        setProblems(result.errors);
        return;
      }
      setFileCables(result.cables);
      setFileMessage(`${file.name} holds ${result.cables.length} cables. Choose the one for ${requestNumber}.`);
    } catch (err) {
      setFileMessage(`Could not read ${file.name}: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  };

  const filledParameters = () =>
    Object.fromEntries(parameters.filter((p) => p.label.trim() && p.value.trim()).map((p) => [p.label.trim(), p.value.trim()]));
  const bomInput = () =>
    bom.map((row) => ({ rawMaterialCode: row.rawMaterialCode.trim(), consumption: Number(row.consumption), uom: row.uom, stage: row.stage }));

  const validate = (): string[] => {
    const found: string[] = [];
    if (!materialNumber.trim()) found.push('Material number is required.');
    if (!(Number(diameter) > 0)) found.push('Outer diameter (mm) must be greater than zero.');
    if (!(Number(weight) > 0)) found.push('Weight (kg/km) must be greater than zero.');
    const check = validateCustomCableBom(bomInput());
    if (check.ok === false) found.push(check.message);
    if (rawMaterials.length > 0) {
      const known = new Set(rawMaterials.map((m) => String(m.rawMaterialCode).toUpperCase()));
      const unknown = bomInput().filter((l) => l.rawMaterialCode && !known.has(l.rawMaterialCode.toUpperCase())).map((l) => l.rawMaterialCode);
      if (unknown.length > 0) found.push(`Raw material not in master data: ${unknown.join(', ')}.`);
    }
    return found;
  };

  const save = () => {
    const found = validate();
    setProblems(found);
    if (found.length > 0) return;
    onSave({
      materialNumber: materialNumber.trim(),
      outerDiameterMm: Number(diameter),
      weightKgKm: Number(weight),
      bomLines: bomInput(),
      description,
      itemCode,
      specificationCode,
      attributes,
      parameters: filledParameters(),
    });
  };

  const exportWorkbook = () => {
    const sheets = buildCableWorkbook({
      materialNumber: materialNumber.trim(),
      description,
      itemCode,
      specificationCode,
      outerDiameterMm: diameter ? Number(diameter) : null,
      weightKgKm: weight ? Number(weight) : null,
      attributes,
      parameters: filledParameters(),
      bomLines: bomInput().filter((l) => l.rawMaterialCode),
    });
    const book = XLSX.utils.book_new();
    for (const sheet of sheets) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
    XLSX.writeFile(book, `cable-${materialNumber.trim() || requestNumber}.xlsx`);
  };

  const patch = (index: number, change: Partial<BomRow>) => setBom((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const pickMaterial = (index: number, code: string) =>
    setBom((rows) =>
      rows.map((r, i) => (i === index ? { ...r, rawMaterialCode: code, stage: defaultBomStage(code, rows.filter((_, j) => j !== index)) } : r))
    );
  const patchParameter = (index: number, change: Partial<ParameterRow>) =>
    setParameters((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));

  const textInput = (label: string, value: string, onChange: (v: string) => void, extra = '') => (
    <label className={`${LABEL} ${extra}`}>
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} className={FIELD} />
    </label>
  );

  return (
    <div className="space-y-3 rounded-none border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.xls"
          aria-label="Cable workbook file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void readFile(file);
          }}
        />
        <button type="button" className={BTN_SECONDARY} onClick={() => fileInput.current?.click()}>
          <FileSpreadsheet className="mr-1 inline h-3 w-3" />
          Import cable workbook (Excel)
        </button>
        <button type="button" className={BTN_SECONDARY} disabled={!materialNumber.trim()} onClick={exportWorkbook}>
          <Download className="mr-1 inline h-3 w-3" />
          Export to Excel
        </button>
      </div>
      {fileMessage && <p role="status" className="text-[11px] text-slate-700">{fileMessage}</p>}
      {fileCables.length > 1 && (
        <label className={LABEL}>
          Cable in file
          <select
            className={FIELD}
            defaultValue=""
            onChange={(e) => {
              const cable = fileCables.find((c) => c.materialNumber === e.target.value);
              if (cable) applyCable(cable);
            }}
          >
            <option value="" disabled>
              Select a material number
            </option>
            {fileCables.map((c) => (
              <option key={c.materialNumber} value={c.materialNumber}>
                {c.materialNumber} {c.description}
              </option>
            ))}
          </select>
        </label>
      )}
      {warnings.length > 0 && (
        <ul aria-label="Import warnings" className="list-disc rounded-none border border-amber-200 bg-amber-50 py-1.5 pl-6 pr-2 text-[11px] text-amber-900">
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {textInput('Material number (cable)', materialNumber, setMaterialNumber)}
        {textInput('Item code', itemCode, setItemCode)}
        {textInput('Specification code', specificationCode, setSpecificationCode)}
        {textInput('Cable description', description, setDescription, 'sm:col-span-3')}
        <label className={LABEL}>
          Outer diameter (mm)
          <input type="number" min="0" step="any" value={diameter} onChange={(e) => setDiameter(e.target.value)} className={FIELD} />
        </label>
        <label className={LABEL}>
          Weight (kg/km)
          <input type="number" min="0" step="any" value={weight} onChange={(e) => setWeight(e.target.value)} className={FIELD} />
        </label>
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-[11px] font-bold text-slate-700">Specifications</legend>
        <p className="text-[11px] text-slate-500">Blank fields take the value the customer configured.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CABLE_ATTRIBUTE_KEYS.map((key) => (
            <React.Fragment key={key}>
              {textInput(CABLE_ATTRIBUTE_HEADERS[key], attributes[key] ?? '', (v) => setAttributes((a) => ({ ...a, [key]: v })))}
            </React.Fragment>
          ))}
        </div>
        {parameters.map((row, index) => (
          <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
            <input aria-label={`Parameter ${index + 1} name`} value={row.label} onChange={(e) => patchParameter(index, { label: e.target.value })} className="h-9 rounded-none border border-slate-300 px-2 text-xs" />
            <input aria-label={`Parameter ${index + 1} value`} value={row.value} onChange={(e) => patchParameter(index, { value: e.target.value })} className="h-9 rounded-none border border-slate-300 px-2 text-xs" />
            <button type="button" aria-label={`Remove parameter ${index + 1}`} className={BTN_DANGER} onClick={() => setParameters((rows) => rows.filter((_, i) => i !== index))}>
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
        <button type="button" className={BTN_SECONDARY} onClick={() => setParameters((rows) => [...rows, { label: '', value: '' }])}>
          <Plus className="mr-1 inline h-3 w-3" />
          Add parameter
        </button>
      </fieldset>

      <div className="space-y-1.5">
        <p className="text-[11px] font-bold text-slate-700">Bill of materials ({bom.length})</p>
        {rawMaterialsError && <p className="text-[11px] text-amber-700">{rawMaterialsError}</p>}
        <div className={`${GRID} text-[10px] font-bold uppercase tracking-wide text-slate-500`}>
          <span>Raw material</span>
          <span>Quantity</span>
          <span>Unit</span>
          <span>Process stage</span>
          <span />
        </div>
        {bom.map((row, index) => (
          <div key={index} className={GRID}>
            <RawMaterialCombobox
              value={row.rawMaterialCode}
              options={rawMaterials}
              ariaLabel={`BOM line ${index + 1} raw material`}
              onChange={(code) => pickMaterial(index, code)}
            />
            <input
              type="number"
              min="0"
              step="any"
              placeholder="Quantity"
              aria-label={`BOM line ${index + 1} quantity`}
              value={row.consumption}
              onChange={(e) => patch(index, { consumption: e.target.value })}
              className="h-9 rounded-none border border-slate-300 px-2 text-xs tabular-nums"
            />
            <select aria-label={`BOM line ${index + 1} unit`} value={row.uom} onChange={(e) => patch(index, { uom: e.target.value })} className="h-9 rounded-none border border-slate-300 px-1.5 text-xs">
              {!(CUSTOM_CABLE_BOM_UOMS as readonly string[]).includes(row.uom) && <option value={row.uom}>{row.uom || 'Select'}</option>}
              {CUSTOM_CABLE_BOM_UOMS.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
            <select aria-label={`BOM line ${index + 1} process stage`} value={row.stage} onChange={(e) => patch(index, { stage: e.target.value })} className="h-9 rounded-none border border-slate-300 px-1.5 text-xs">
              {CUSTOM_CABLE_BOM_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st.charAt(0) + st.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={`Remove BOM line ${index + 1}`}
              className={BTN_DANGER}
              disabled={bom.length === 1}
              onClick={() => setBom((rows) => rows.filter((_, i) => i !== index))}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
        <button type="button" className={BTN_SECONDARY} onClick={() => setBom((rows) => [...rows, newRow(rows)])}>
          <Plus className="mr-1 inline h-3 w-3" />
          Add material
        </button>
      </div>

      {problems.length > 0 && (
        <ul role="alert" className="list-disc rounded-none border border-red-200 bg-red-50 py-1.5 pl-6 pr-2 text-[11px] text-red-800">
          {problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      <div className="flex gap-1.5">
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={save}>
          Save cable & BOM
        </button>
        <button type="button" className={BTN_SECONDARY} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
};
