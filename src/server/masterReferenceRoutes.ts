import { Router } from 'express';
import { resolveRequestActor } from './auth';
import { requirePermission } from '../domain/rbacEngine';
import { listCountries, listTechnicalStandards, listCableStandards, replaceCableStandards, upsertCountry, upsertTechnicalStandard } from './masterReferenceRepository';

export const masterReferenceRouter = Router();
const actorOf = (req: { headers: { authorization?: string } }) => resolveRequestActor(req.headers.authorization);
const send = (res: any, err: any) => res.status(err?.code === 'NOT_FOUND' ? 404 : err?.code === 'UNAUTHORIZED' ? 403 : err?.code === 'DATA_REQUIRED' ? 503 : 400).json({ error: err?.message || 'Master reference request failed.', code: err?.code || 'VALIDATION_FAILED' });

masterReferenceRouter.get('/reference/countries', async (req, res) => { try { const actor = await actorOf(req); requirePermission(actor, 'MASTER', 'COUNTRY', 'VIEW'); res.json({ countries: await listCountries(req.query.active === undefined ? undefined : req.query.active === 'true') }); } catch (err) { send(res, err); } });
masterReferenceRouter.put('/reference/countries/:code', async (req, res) => { try { const actor = await actorOf(req); requirePermission(actor, 'MASTER', 'COUNTRY', 'MANAGE'); res.json({ country: await upsertCountry(actor, { ...req.body, code: req.params.code }) }); } catch (err) { send(res, err); } });
masterReferenceRouter.get('/reference/technical-standards', async (req, res) => { try { const actor = await actorOf(req); requirePermission(actor, 'MASTER', 'TECHNICAL_STANDARD', 'VIEW'); res.json({ standards: await listTechnicalStandards(req.query.active === undefined ? undefined : req.query.active === 'true') }); } catch (err) { send(res, err); } });
masterReferenceRouter.put('/reference/technical-standards/:code', async (req, res) => { try { const actor = await actorOf(req); requirePermission(actor, 'MASTER', 'TECHNICAL_STANDARD', 'MANAGE'); res.json({ standard: await upsertTechnicalStandard(actor, { ...req.body, code: req.params.code }) }); } catch (err) { send(res, err); } });
masterReferenceRouter.get('/reference/cables/:materialNumber/standards', async (req, res) => { try { const actor = await actorOf(req); requirePermission(actor, 'CABLE', 'CABLE_MASTER', 'VIEW'); res.json({ standards: await listCableStandards(req.params.materialNumber) }); } catch (err) { send(res, err); } });
masterReferenceRouter.put('/reference/cables/:materialNumber/standards', async (req, res) => { try { const actor = await actorOf(req); requirePermission(actor, 'MASTER', 'CABLE_STANDARD', 'MANAGE'); res.json({ standards: await replaceCableStandards(actor, req.params.materialNumber, Array.isArray(req.body?.standards) ? req.body.standards : []) }); } catch (err) { send(res, err); } });
