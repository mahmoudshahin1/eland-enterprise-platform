/**
 * /api/packing: the packing and safety master data (R13-7A). Routes only read the request and call one service; each service
 * checks the role itself (read: Technical Office and the Master Data roles; change: Technical Office manager level only (O41)).
 * There is no delete route: records are closed, retired or replaced, never removed.
 */

import { Router, type Request, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from '../auth';
import { sendHttpError } from '../httpErrorMapper';
import {
  addContainerSafetyVersion,
  listContainerSafety,
  retireContainerSafetyVersion,
  updateContainerSafetyDraft,
  verifyContainerSafetyVersion,
} from './containerSafetyService';
import { addDrumSafetyVersion, listDrumSafety, retireDrumSafetyVersion, updateDrumSafetyDraft, verifyDrumSafetyVersion } from './drumSafetyService';
import { closePackingOption, createPackingOption, getPackingMaster, replacePackingOption, retirePackingItem, savePackingItem, savePalletSetting } from './packingMasterService';

export const packingRouter = Router();

async function actorOf(req: Request, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

function route(handler: (req: Request, actor: RequestActor) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const actor = await actorOf(req, res);
    if (!actor) return;
    try {
      res.json(await handler(req, actor));
    } catch (err) {
      sendHttpError(res, err, { authenticated: true });
    }
  };
}

const body = (req: Request) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const versionNo = (req: Request) => Number(req.params.versionNo);

packingRouter.get('/master', route((_req, actor) => getPackingMaster(actor)));
packingRouter.post('/options', route((req, actor) => createPackingOption(body(req), actor)));
packingRouter.put('/options/:id', route((req, actor) => replacePackingOption(req.params.id, body(req), actor)));
packingRouter.post('/options/:id/close', route((req, actor) => closePackingOption(req.params.id, actor)));
packingRouter.put('/items', route((req, actor) => savePackingItem(body(req), actor)));
packingRouter.post('/items/:code/retire', route((req, actor) => retirePackingItem(req.params.code, actor)));
packingRouter.put('/pallet', route((req, actor) => savePalletSetting(body(req), actor)));

packingRouter.get('/drum-safety', route((_req, actor) => listDrumSafety(actor)));
packingRouter.post('/drum-safety/:drumCode/versions', route((req, actor) => addDrumSafetyVersion(req.params.drumCode, body(req), actor)));
packingRouter.put('/drum-safety/:drumCode/versions/:versionNo', route((req, actor) => updateDrumSafetyDraft(req.params.drumCode, versionNo(req), body(req), actor)));
packingRouter.post('/drum-safety/:drumCode/versions/:versionNo/verify', route((req, actor) => verifyDrumSafetyVersion(req.params.drumCode, versionNo(req), actor)));
packingRouter.post('/drum-safety/:drumCode/versions/:versionNo/retire', route((req, actor) => retireDrumSafetyVersion(req.params.drumCode, versionNo(req), actor)));

packingRouter.get('/container-safety', route((_req, actor) => listContainerSafety(actor)));
packingRouter.post('/container-safety/:typeCode/versions', route((req, actor) => addContainerSafetyVersion(req.params.typeCode, body(req), actor)));
packingRouter.put('/container-safety/:typeCode/versions/:versionNo', route((req, actor) => updateContainerSafetyDraft(req.params.typeCode, versionNo(req), body(req), actor)));
packingRouter.post('/container-safety/:typeCode/versions/:versionNo/verify', route((req, actor) => verifyContainerSafetyVersion(req.params.typeCode, versionNo(req), actor)));
packingRouter.post('/container-safety/:typeCode/versions/:versionNo/retire', route((req, actor) => retireContainerSafetyVersion(req.params.typeCode, versionNo(req), actor)));
