import { Router, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Environment } from '../../config/environment.js';
import { AppError } from '../../http/errors.js';
import { createRateLimit } from '../../http/rate-limit.js';
import { createAuthenticator } from '../../security/authentication.js';
import { CustomerService } from './customer.service.js';

const id = z.string().uuid();
const address = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  addressLine1: z.string().trim().min(5).max(255).optional(),
  addressLine2: z.string().trim().min(1).max(255).nullable().optional(),
  locality: z.string().trim().min(2).max(120).optional(),
  region: z.string().trim().min(2).max(120).optional(),
  postalCode: z.string().trim().min(2).max(30).nullable().optional()
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one address field is required.');
const profile = z.object({ displayName: z.string().trim().min(2).max(120) }).strict();
const contact = z.object({ name: z.string().trim().min(2).max(120), email: z.string().email().max(254), subject: z.string().trim().min(3).max(160), message: z.string().trim().min(10).max(4000) }).strict();
const pagination = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) }).strict();
const availability = z.object({ serviceId: id, addressId: id, from: z.string().datetime({ offset: true }).transform((value) => new Date(value)), to: z.string().datetime({ offset: true }).transform((value) => new Date(value)) }).strict();
function wrap(handler: RequestHandler): RequestHandler { return (req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); }; }

export function createCustomerRouter(db: Knex, env: Environment): Router {
  const router = Router();
  const auth = createAuthenticator(db, env);
  const service = new CustomerService(db);

  router.patch('/auth/me', wrap(async (req, res) => {
    const actor = await auth.requireCustomer(req);
    res.json({ user: await service.updateProfile(req, actor, profile.parse(req.body).displayName) });
  }));
  router.patch('/addresses/:addressId', wrap(async (req, res) => {
    const actor = await auth.requireCustomer(req);
    res.json({ data: await service.updateAddress(req, actor, id.parse(req.params.addressId), address.parse(req.body)) });
  }));
  router.delete('/addresses/:addressId', wrap(async (req, res) => {
    const actor = await auth.requireCustomer(req);
    await service.deleteAddress(req, actor, id.parse(req.params.addressId));
    res.status(204).send();
  }));
  router.get('/notifications', wrap(async (req, res) => {
    const actor = await auth.requireCustomer(req);
    const page = pagination.parse(req.query);
    res.json({ data: await service.listNotifications(actor, page.limit, page.offset), meta: page });
  }));
  router.get('/appointments/availability', wrap(async (req, res) => {
    const actor = await auth.requireCustomer(req);
    const query = availability.parse(req.query);
    res.json({ data: await service.listAvailableAppointments(actor, query.serviceId, query.addressId, query.from, query.to, env) });
  }));
  router.post('/contact', createRateLimit(5, 15 * 60_000), wrap(async (req, res) => {
    if (env.nodeEnv === 'production') throw new AppError(503, 'CONTACT_DELIVERY_DISABLED', 'Contact delivery is not configured.');
    res.status(202).json({ data: await service.submitContact(req, contact.parse(req.body)) });
  }));
  return router;
}
