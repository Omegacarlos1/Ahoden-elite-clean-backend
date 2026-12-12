import { Router, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Environment } from '../../config/environment.js';
import { AppError } from '../../http/errors.js';
import { createAuthenticator } from '../../security/authentication.js';
import { FeedbackService } from './feedback.service.js';

const id = z.string().uuid();
const text = z.string().trim().min(3).max(2000);
const rating = z.object({ score: z.number().int().min(1).max(5), comment: text }).strict();
const complaint = z.object({ message: text }).strict();
const reclean = z.object({ reason: text }).strict();
const note = z.object({ kind: z.enum(['response', 'resolution']), message: text }).strict();
function wrap(handler: RequestHandler): RequestHandler { return (req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); }; }

export function createFeedbackRouter(db: Knex, environment: Environment): Router {
  const router = Router();
  if (environment.nodeEnv === 'production') router.use((_req, _res, next) => next(new AppError(503, 'M08_PRODUCTION_DISABLED', 'Feedback policy and notifications are not approved for production.')));
  const auth = createAuthenticator(db, environment);
  const service = new FeedbackService(db);
  router.post('/jobs/:jobId/ratings', wrap(async (req, res) => { const actor = await auth.requireCustomer(req); const body = rating.parse(req.body); res.status(201).json({ data: await service.submit(req, actor, id.parse(req.params.jobId), 'rating', body.comment, body.score) }); }));
  router.post('/jobs/:jobId/complaints', wrap(async (req, res) => { const actor = await auth.requireCustomer(req); const body = complaint.parse(req.body); res.status(201).json({ data: await service.submit(req, actor, id.parse(req.params.jobId), 'complaint', body.message) }); }));
  router.post('/jobs/:jobId/reclean-requests', wrap(async (req, res) => { const actor = await auth.requireCustomer(req); const body = reclean.parse(req.body); res.status(201).json({ data: await service.submit(req, actor, id.parse(req.params.jobId), 'reclean', body.reason) }); }));
  router.get('/feedback/alerts', wrap(async (req, res) => { const actor = await auth.requireOwner(req); res.json({ data: await service.alerts(actor) }); }));
  router.get('/feedback/:feedbackId', wrap(async (req, res) => { const actor = await auth.requireUser(req); res.json({ data: await service.get(actor, id.parse(req.params.feedbackId)) }); }));
  router.post('/feedback/:feedbackId/notes', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); const body = note.parse(req.body); res.status(201).json({ data: await service.note(req, actor, id.parse(req.params.feedbackId), body.kind, body.message) }); }));
  return router;
}
