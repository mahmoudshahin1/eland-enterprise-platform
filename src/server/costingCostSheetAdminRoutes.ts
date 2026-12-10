/**
 * Costing Configuration endpoints of the CostSheet estimate parameter tables (admin only).
 * Mounted at /api/admin/costing/costsheet. Same permission as the other costing configuration routes.
 */
import { Router, type Request, type Response } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { assertCanManageCostingConfiguration } from './rbac';
import {
  getEstimateSetting,
  listActiveCurrencyCodes,
  listDrumPrices,
  listIncotermInsurance,
  listRawMaterialParameters,
  listScrapRules,
  listVolumeTiers,
  saveDrumPrice,
  saveEstimateSetting,
  saveIncotermInsurance,
  saveRawMaterialParameter,
  saveScrapRule,
  saveVolumeTier,
  type ScrapPartInput,
} from './costing/costSheetParametersRepository';

export const costingCostSheetAdminRouter = Router();

class InputError extends Error {}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown, label: string): string => {
  const s = String(value ?? '').trim();
  if (!s) throw new InputError(`${label} is required.`);
  return s;
};
const num = (value: unknown, label: string, min = -Infinity): number => {
  const n = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(n) || n < min) throw new InputError(`${label} must be a number${min > -Infinity ? ` of at least ${min}` : ''}.`);
  return n;
};
const optionalNum = (value: unknown, label: string, min = -Infinity): number | null =>
  value === null || value === undefined || value === '' ? null : num(value, label, min);
const currencyCode = (value: unknown): string | null => {
  const s = String(value ?? '').trim().toUpperCase();
  if (!s) return null;
  if (!/^[A-Z]{2,4}$/.test(s)) throw new InputError('Currency must be a currency code such as USD.');
  return s;
};

async function guard(req: Request, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanManageCostingConfiguration(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

const actorLabel = (actor: RequestActor) => actor.name || actor.email || actor.id || 'costing-admin';

function fail(res: Response, err: unknown) {
  if (err instanceof InputError) return res.status(400).json({ error: err.message, code: 'VALIDATION_FAILED' });
  const e = err as { code?: string; message?: string };
  if (e.code === 'NOT_FOUND') return res.status(404).json({ error: e.message, code: e.code });
  if (e.code === 'P2002') return res.status(409).json({ error: 'A record with this key already exists.', code: 'CONFLICT' });
  return res.status(500).json({ error: e.message || 'Costing configuration request failed.', code: e.code || 'INTERNAL' });
}

/** GET (list) + PUT (save one row, then return the refreshed list) for one table. */
function table<T>(path: string, load: () => Promise<T>, key: string, save: (body: Record<string, unknown>, actor: RequestActor) => Promise<unknown>) {
  costingCostSheetAdminRouter.get(path, async (req, res) => {
    if (!(await guard(req, res))) return;
    try {
      res.json({ [key]: await load() });
    } catch (err) {
      fail(res, err);
    }
  });
  costingCostSheetAdminRouter.put(path, async (req, res) => {
    const actor = await guard(req, res);
    if (!actor) return;
    try {
      await save(record(req.body), actor);
      res.json({ [key]: await load() });
    } catch (err) {
      fail(res, err);
    }
  });
}

table('/raw-material-parameters', listRawMaterialParameters, 'rows', (b, actor) =>
  saveRawMaterialParameter(
    {
      rawMaterialCode: text(b.rawMaterialCode, 'Raw material code'),
      addon: num(b.addon, 'Add-on', 0),
      addonCurrency: currencyCode(b.addonCurrency),
      clearance: num(b.clearance, 'Clearance', 0),
      clearancePct: num(b.clearancePct, 'Clearance %', 0),
      factor: num(b.factor, 'Factor', 0.0001),
    },
    actorLabel(actor)
  )
);

const SCRAP_KINDS: readonly string[] = ['PERCENT', 'FIXED_LENGTH_M', 'PER_CUT_M', 'FIXED_MASS_KG'];
function scrapParts(value: unknown): ScrapPartInput[] {
  if (!Array.isArray(value)) throw new InputError('Scrap parts must be a list.');
  return value.map((raw, i) => {
    const p = record(raw);
    const kind = String(p.kind || '').toUpperCase();
    if (!SCRAP_KINDS.includes(kind)) throw new InputError(`Part ${i + 1}: unknown scrap kind.`);
    const group = Array.isArray(p.materialGroup) ? p.materialGroup.map((c) => String(c).trim()).filter(Boolean) : [];
    return { kind: kind as ScrapPartInput['kind'], value: num(p.value, `Part ${i + 1} value`, 0), materialGroup: group };
  });
}

table('/scrap-rules', listScrapRules, 'rows', (b, actor) =>
  saveScrapRule(
    {
      id: b.id ? String(b.id) : undefined,
      ruleName: text(b.ruleName, 'Rule name').toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
      name: text(b.name, 'Name'),
      active: b.active !== false,
      parts: scrapParts(b.parts),
    },
    actorLabel(actor)
  )
);

table('/volume-tiers', listVolumeTiers, 'rows', (b, actor) =>
  saveVolumeTier(
    { id: b.id ? String(b.id) : undefined, minMeters: num(b.minMeters, 'Minimum meters', 0), adjFraction: num(b.adjFraction, 'Adjustment'), active: b.active !== false },
    actorLabel(actor)
  )
);

table('/estimate-settings', getEstimateSetting, 'setting', (b, actor) => {
  const fxBasis = String(b.fxBasis || '').toUpperCase();
  const marginMode = String(b.marginMode || '').toUpperCase();
  if (fxBasis !== 'SELL' && fxBasis !== 'BUY') throw new InputError('FX basis must be SELL or BUY.');
  if (marginMode !== 'MARGIN_ON_PRICE' && marginMode !== 'MARKUP_ON_COST') throw new InputError('Margin mode must be MARGIN_ON_PRICE or MARKUP_ON_COST.');
  const margin = optionalNum(b.defaultMarginPct, 'Default margin', 0);
  if (margin !== null && marginMode === 'MARGIN_ON_PRICE' && margin >= 1) throw new InputError('Margin on price must be below 100 %.');
  return saveEstimateSetting(
    {
      mohPct: num(b.mohPct, 'Manufacturing overhead', 0),
      finPct: num(b.finPct, 'Finance cost', 0),
      gaPct: num(b.gaPct, 'G&A and marketing', 0),
      insuranceRate: num(b.insuranceRate, 'Insurance rate', 0),
      fxBasis,
      marginMode,
      defaultMarginPct: margin,
    },
    actorLabel(actor)
  );
});

table('/drum-prices', listDrumPrices, 'rows', (b) =>
  saveDrumPrice({
    drumCode: text(b.drumCode, 'Drum code'),
    unitPrice: optionalNum(b.unitPrice, 'Drum price', 0),
    priceCurrency: currencyCode(b.priceCurrency),
  })
);

table('/incoterm-insurance', listIncotermInsurance, 'rows', (b, actor) =>
  saveIncotermInsurance(
    { code: text(b.code, 'Incoterm code'), insuranceCharged: typeof b.insuranceCharged === 'boolean' ? b.insuranceCharged : null },
    actorLabel(actor)
  )
);

costingCostSheetAdminRouter.get('/currencies', async (req, res) => {
  if (!(await guard(req, res))) return;
  try {
    res.json({ currencies: await listActiveCurrencyCodes() });
  } catch (err) {
    fail(res, err);
  }
});
