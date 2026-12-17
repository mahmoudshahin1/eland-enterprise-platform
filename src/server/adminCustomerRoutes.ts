import { Router } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor } from './auth';
import { requirePermission, hasPermission } from '../domain/rbacEngine';
import { assertCanExportMasterData } from './rbac';
import {
  listCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  setCustomerActive,
  deleteOrDeactivateCustomer,
  listCustomerUsers,
  assignUserToCustomer,
  updateCustomerUser,
  updateCustomerUserPermissions,
  listCustomerAudit,
  listCustomerReferenceMasters,
} from './customerAdminRepository';
import { exportMasterDataExcel } from './masterDataExportService';
import { sendExcelResponse } from './excelWorkbook';
import { listCustomerCableAssignments, removeCustomerCableAssignment, upsertCustomerCableAssignment, listCustomerDrumAssignments, removeCustomerDrumAssignment, upsertCustomerDrumAssignment } from './customerCatalogAssignmentRepository';
import { listAccessories, listCustomerAccessoryAssignments, removeCustomerAccessoryAssignment, upsertAccessory, upsertCustomerAccessoryAssignment } from './accessoryRepository';
import { createCustomerDocument, deleteCustomerDocument, listCustomerDocuments } from './customerDocumentRepository';

export const adminCustomerRouter = Router();

function sendErr(res: any, err: any) {
  if (err instanceof DomainError && (err.code === 'UNAUTHORIZED' || err.code === 'CONFIGURATION_REQUIRED')) {
    const status = err.message.includes('Sign in') ? 401 : 403;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  const status = err.http || (err.code === 'NOT_FOUND' ? 404 : err.code === 'CONFLICT' ? 409 : err.code === 'UNAUTHORIZED' ? 403 : 400);
  return res.status(status).json({ error: err.message, code: err.code || 'ERROR' });
}

async function actorOf(req: { headers: { authorization?: string } }) {
  return resolveRequestActor(req.headers.authorization);
}

adminCustomerRouter.get('/customers', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'VIEW');
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const region = typeof req.query.region === 'string' ? req.query.region : undefined;
    const skip = req.query.skip ? Number(req.query.skip) : 0;
    const take = req.query.take ? Number(req.query.take) : 50;
    res.json(await listCustomers({ q, status, type, region, skip, take }));
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.get('/customers/export', async (req, res) => {
  try {
    const actor = await actorOf(req);
    assertCanExportMasterData(actor, 'customers');
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const region = typeof req.query.region === 'string' ? req.query.region : undefined;
    const exported = await exportMasterDataExcel(actor, 'customers', { q, status, type, region });
    sendExcelResponse(res, exported.filename, exported.buffer);
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.get('/customer-reference-masters', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'VIEW');
    res.json(await listCustomerReferenceMasters());
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.post('/customers', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'CREATE');
    const customer = await createCustomer(actor, req.body || {});
    res.status(201).json({ customer });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.get('/customers/:id/audit', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'VIEW');
    res.json(await listCustomerAudit(req.params.id));
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.get('/customers/:id/catalog/cables', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'CATALOG', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json({ assignments: await listCustomerCableAssignments(req.params.id) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.put('/customers/:id/catalog/cables/:materialNumber', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'CATALOG', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    const assignment = await upsertCustomerCableAssignment(actor, { ...req.body, customerId: req.params.id, cableMaterialNumber: req.params.materialNumber });
    res.json({ assignment });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.delete('/customers/:id/catalog/cables/:materialNumber', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'CATALOG', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json(await removeCustomerCableAssignment(actor, req.params.id, req.params.materialNumber));
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.get('/customers/:id/catalog/drums', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'DRUM', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json({ assignments: await listCustomerDrumAssignments(req.params.id) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.put('/customers/:id/catalog/drums/:drumCode', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'DRUM', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    const assignment = await upsertCustomerDrumAssignment(actor, { ...req.body, customerId: req.params.id, drumCode: req.params.drumCode });
    res.json({ assignment });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.delete('/customers/:id/catalog/drums/:drumCode', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'DRUM', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json(await removeCustomerDrumAssignment(actor, req.params.id, req.params.drumCode));
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.get('/accessories', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER', 'ACCESSORY', 'MANAGE');
    res.json({ accessories: await listAccessories(req.query.active === undefined ? undefined : req.query.active === 'true') });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.put('/accessories/:code', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER', 'ACCESSORY', 'MANAGE');
    res.json({ accessory: await upsertAccessory(actor, { ...req.body, code: req.params.code }) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.get('/customers/:id/catalog/accessories', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ACCESSORY', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json({ assignments: await listCustomerAccessoryAssignments(req.params.id) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.put('/customers/:id/catalog/accessories/:code', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ACCESSORY', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json({ assignment: await upsertCustomerAccessoryAssignment(actor, { ...req.body, customerId: req.params.id, accessoryCode: req.params.code }) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.delete('/customers/:id/catalog/accessories/:code', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ACCESSORY', 'CUSTOMER_ASSIGNMENT', 'MANAGE');
    res.json(await removeCustomerAccessoryAssignment(actor, req.params.id, req.params.code));
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.get('/customers/:id/documents', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'CUSTOMER', 'PROFILE', 'MANAGE');
    res.json({ documents: await listCustomerDocuments(req.params.id) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.post('/customers/:id/documents', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'CUSTOMER', 'PROFILE', 'MANAGE');
    res.status(201).json({ document: await createCustomerDocument(actor, { ...req.body, customerId: req.params.id }) });
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.delete('/customers/:id/documents/:documentId', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'CUSTOMER', 'PROFILE', 'MANAGE');
    res.json(await deleteCustomerDocument(actor, req.params.documentId));
  } catch (err) { sendErr(res, err); }
});

adminCustomerRouter.get('/customers/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'VIEW');
    res.json(await getCustomerById(req.params.id));
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.patch('/customers/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'UPDATE');
    const customer = await updateCustomer(actor, req.params.id, req.body || {});
    res.json({ customer });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.post('/customers/:id/activate', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'ACTIVATE');
    const customer = await setCustomerActive(actor, req.params.id, true);
    res.json({ customer });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.post('/customers/:id/deactivate', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER', 'ACTIVATE');
    const customer = await setCustomerActive(actor, req.params.id, false);
    res.json({ customer });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.delete('/customers/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    if (!hasPermission(actor, 'ADMIN', 'CUSTOMER', 'ACTIVATE') && !hasPermission(actor, 'ADMIN', 'CUSTOMER', 'UPDATE')) {
      requirePermission(actor, 'ADMIN', 'CUSTOMER', 'ACTIVATE');
    }
    res.json(await deleteOrDeactivateCustomer(actor, req.params.id));
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.get('/customer-users', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER_USER', 'VIEW');
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const skip = req.query.skip ? Number(req.query.skip) : 0;
    const take = req.query.take ? Number(req.query.take) : 50;
    res.json(await listCustomerUsers({ q, customerId, status, skip, take }));
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.post('/customer-users', async (req, res) => {
  try {
    const actor = await actorOf(req);
    if (!hasPermission(actor, 'ADMIN', 'CUSTOMER_USER', 'ASSIGN') && !hasPermission(actor, 'ADMIN', 'CUSTOMER_USER', 'CREATE')) {
      requirePermission(actor, 'ADMIN', 'CUSTOMER_USER', 'ASSIGN');
    }
    const assignment = await assignUserToCustomer(actor, {
      customerId: req.body?.customerId,
      userAccountId: req.body?.userAccountId || req.body?.userId,
    });
    res.status(201).json({ assignment });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.patch('/customer-users/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER_USER', 'UPDATE');
    const status = req.body?.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const customerRole = req.body?.customerRole === 'OWNER' ? 'OWNER' : req.body?.customerRole === 'USER' ? 'USER' : undefined;
    const assignment = await updateCustomerUser(actor, req.params.id, status, customerRole);
    res.json({ assignment });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.put('/customer-users/:id/permissions', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER_USER', 'UPDATE');
    const codes = Array.isArray(req.body?.permissionCodes) ? req.body.permissionCodes : [];
    const assignment = await updateCustomerUserPermissions(actor, req.params.id, codes);
    res.json({ assignment });
  } catch (err) {
    sendErr(res, err);
  }
});

adminCustomerRouter.post('/customer-users/:id/unassign', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'ADMIN', 'CUSTOMER_USER', 'UPDATE');
    const assignment = await updateCustomerUser(actor, req.params.id, 'INACTIVE');
    res.json({ assignment });
  } catch (err) {
    sendErr(res, err);
  }
});
