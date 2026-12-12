import { Router, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Environment } from '../../config/environment.js';
import { AppError } from '../../http/errors.js';
import { createAuthenticator } from '../../security/authentication.js';
import { InventoryService } from './inventory.service.js';

const id = z.string().uuid();
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/);
const unit = z.enum(['litre', 'kilogram', 'piece']);
const item = z.object({ name: z.string().trim().min(2).max(120), unit, lowStockThreshold: quantity, unusualUseThreshold: quantity.optional() }).strict();
const movement = z.object({ itemId: id, quantity, unit, reason: z.string().trim().min(3).max(255) }).strict();
const usage = z.object({ itemId: id, quantity, unit }).strict();
const adjustment = movement.extend({ direction: z.enum(['increase', 'decrease']) });
const reversal = z.object({ itemId: id, movementId: id, quantity, unit, reason: z.string().trim().min(3).max(255) }).strict();
function wrap(handler: RequestHandler): RequestHandler { return (req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); }; }
function key(req: Parameters<RequestHandler>[0]) { const value = req.header('idempotency-key'); if (!value || value.length > 200) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required.'); return value; }

export function createInventoryRouter(db: Knex, environment: Environment): Router {
  const router = Router(); const auth = createAuthenticator(db, environment); const service = new InventoryService(db);
  if (environment.nodeEnv === 'production') router.use((_req, _res, next) => next(new AppError(503, 'M09_PRODUCTION_DISABLED', 'Inventory policy is not approved for production.')));
  router.post('/inventory/items', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); res.status(201).json({ data: await service.createItem(req, actor, item.parse(req.body)) }); }));
  router.get('/inventory/items/:itemId/balance', wrap(async (req, res) => { await auth.requireManagerOrOwner(req); res.json({ data: await service.balance(id.parse(req.params.itemId)) }); }));
  router.post('/inventory/receipts', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); const body = movement.parse(req.body); const result = await service.move(req, actor, { ...body, kind: 'receipt' }, key(req)); res.status('replayed' in result ? 200 : 201).json({ data: result }); }));
  router.post('/jobs/:jobId/supply-usage', wrap(async (req, res) => { const actor = await auth.requireUser(req); if (actor.role !== 'cleaner') throw new AppError(403, 'FORBIDDEN', 'Cleaner role is required.'); const body = usage.parse(req.body); const result = await service.move(req, actor, { ...body, jobId: id.parse(req.params.jobId), kind: 'usage' }, key(req)); res.status('replayed' in result ? 200 : 201).json({ data: result }); }));
  router.post('/inventory/adjustments', wrap(async (req, res) => { const actor = await auth.requireOwner(req); const body = adjustment.parse(req.body); const result = await service.move(req, actor, { itemId: body.itemId, quantity: body.quantity, unit: body.unit, kind: 'adjustment', reason: `${body.direction === 'decrease' ? 'decrease:' : 'increase:'}${body.reason}` }, key(req)); res.status(201).json({ data: result }); }));
  router.post('/inventory/reversals', wrap(async (req, res) => { const actor = await auth.requireOwner(req); const body = reversal.parse(req.body); const result = await service.move(req, actor, { itemId: body.itemId, quantity: body.quantity, unit: body.unit, kind: 'reversal', reversesMovementId: body.movementId, reason: body.reason }, key(req)); res.status(201).json({ data: result }); }));
  router.get('/inventory/alerts', wrap(async (req, res) => { await auth.requireManagerOrOwner(req); res.json({ data: await service.alerts() }); }));
  router.get('/inventory/consumption-comparison', wrap(async (req, res) => { await auth.requireManagerOrOwner(req); res.json({ data: await service.comparison() }); }));
  router.post('/equipment', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); const body = z.object({ name: z.string().trim().min(2).max(120), assetTag: z.string().trim().min(2).max(80) }).strict().parse(req.body); res.status(201).json({ data: await service.createEquipment(req, actor, body) }); }));
  router.post('/equipment/:equipmentId/assignments', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); const body = z.object({ cleanerUserId: id, jobId: id.optional() }).strict().parse(req.body); res.status(201).json({ data: await service.assign(req, actor, id.parse(req.params.equipmentId), body) }); }));
  router.post('/equipment/:equipmentId/return', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); res.json({ data: await service.returnEquipment(req, actor, id.parse(req.params.equipmentId)) }); }));
  router.post('/equipment/:equipmentId/issue-reports', wrap(async (req, res) => { const actor = await auth.requireUser(req); if (actor.role !== 'cleaner') throw new AppError(403, 'FORBIDDEN', 'Cleaner role is required.'); const body = z.object({ type: z.enum(['damaged', 'missing']), description: z.string().trim().min(3).max(2000) }).strict().parse(req.body); res.status(201).json({ data: await service.issue(req, actor, id.parse(req.params.equipmentId), body) }); }));
  return router;
}
