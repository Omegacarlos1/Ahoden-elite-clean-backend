import { Router, raw, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';

import type { Environment } from '../../config/environment.js';
import { createAuthenticator } from '../../security/authentication.js';
import { AppError } from '../../http/errors.js';
import { AttendanceService } from './attendance.service.js';
import { EvidenceService } from './evidence.service.js';

const id = z.string().uuid();
const coordinate = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracyMeters: z.number().positive().max(10_000), capturedAt: z.string().datetime({ offset: true }).optional() }).strict();
const fence = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radiusMeters: z.number().int().min(10).max(1000), source: z.string().trim().min(3).max(100) }).strict();
const review = z.object({ decision: z.enum(['approved', 'rejected']), reason: z.string().trim().min(3).max(255) }).strict();
const consent = z.object({ granted: z.boolean() }).strict();
const intent = z.object({ kind: z.enum(['before', 'after']), contentType: z.enum(['image/jpeg', 'image/png']), sizeBytes: z.number().int().min(100).max(5_000_000), consentId: id }).strict();
const complete = z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const checklistVersion = z.object({ items: z.array(z.string().trim().min(2).max(120)).min(1).max(50).refine((items) => new Set(items).size === items.length) }).strict();
const checklistSubmission = z.object({ completedItems: z.array(z.string().min(2).max(120)).min(1).max(50) }).strict();
const exception = z.object({ reason: z.string().trim().min(10).max(255) }).strict();
function wrap(handler: RequestHandler): RequestHandler { return (req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); }; }

export function createAttendanceRouter(database: Knex, environment: Environment): Router {
  const router = Router();
  if (environment.nodeEnv === 'production') {
    router.use((_req, _res, next) => next(new AppError(503, 'M06_PRODUCTION_DISABLED', 'Attendance and photo evidence are not configured for production.')));
  }
  const auth = createAuthenticator(database, environment);
  const service = new AttendanceService(database);
  const evidence = new EvidenceService(database, environment.nodeEnv === 'production');
  router.get('/cleaner/jobs', wrap(async (req, res) => { const actor = await auth.requireUser(req); res.json({ data: await service.listAssigned(actor) }); }));
  router.post('/jobs/:jobId/geofence', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); res.status(201).json({ data: await service.setFence(req, actor, id.parse(req.params.jobId), fence.parse(req.body)) }); }));
  router.post('/jobs/:jobId/attendance/check-in', wrap(async (req, res) => { const actor = await auth.requireUser(req); const body = coordinate.parse(req.body); res.status(201).json({ data: await service.record(req, actor, id.parse(req.params.jobId), 'check_in', { latitude: body.latitude, longitude: body.longitude, accuracyMeters: body.accuracyMeters, ...(body.capturedAt ? { capturedAt: new Date(body.capturedAt) } : {}) }) }); }));
  router.post('/jobs/:jobId/attendance/check-out', wrap(async (req, res) => { const actor = await auth.requireUser(req); const body = coordinate.parse(req.body); res.status(201).json({ data: await service.record(req, actor, id.parse(req.params.jobId), 'check_out', { latitude: body.latitude, longitude: body.longitude, accuracyMeters: body.accuracyMeters, ...(body.capturedAt ? { capturedAt: new Date(body.capturedAt) } : {}) }) }); }));
  router.post('/attendance/:eventId/review', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); res.status(201).json({ data: await service.review(req, actor, id.parse(req.params.eventId), review.parse(req.body)) }); }));
  router.post('/jobs/:jobId/photo-consents', wrap(async (req, res) => { const actor = await auth.requireCustomer(req); res.status(201).json({ data: await evidence.consent(req, actor, id.parse(req.params.jobId), consent.parse(req.body).granted) }); }));
  router.post('/jobs/:jobId/photos/upload-intents', wrap(async (req, res) => { const actor = await auth.requireUser(req); res.status(201).json({ data: await evidence.intent(req, actor, id.parse(req.params.jobId), intent.parse(req.body)) }); }));
  router.put('/jobs/:jobId/photos/:photoId/content', raw({ type: ['image/jpeg', 'image/png'], limit: '5mb' }), wrap(async (req, res) => { const actor = await auth.requireUser(req); if (!Buffer.isBuffer(req.body)) throw new AppError(400, 'PHOTO_CONTENT_INVALID', 'Photo content is required.'); res.status(201).json({ data: await evidence.upload(req, actor, id.parse(req.params.jobId), id.parse(req.params.photoId), req.body) }); }));
  router.post('/jobs/:jobId/photos/:photoId/complete', wrap(async (req, res) => { const actor = await auth.requireUser(req); res.json({ data: await evidence.complete(req, actor, id.parse(req.params.jobId), id.parse(req.params.photoId), complete.parse(req.body).sha256) }); }));
  router.post('/services/:serviceId/checklist-versions', wrap(async (req, res) => { const actor = await auth.requireOwner(req); res.status(201).json({ data: await evidence.createChecklistVersion(req, actor, id.parse(req.params.serviceId), checklistVersion.parse(req.body).items) }); }));
  router.post('/jobs/:jobId/checklists', wrap(async (req, res) => { const actor = await auth.requireUser(req); res.status(201).json({ data: await evidence.submitChecklist(req, actor, id.parse(req.params.jobId), checklistSubmission.parse(req.body).completedItems) }); }));
  router.post('/photos/:photoId/download-grants', wrap(async (req, res) => { const actor = await auth.requireUser(req); res.status(201).json({ data: await evidence.grantDownload(actor, id.parse(req.params.photoId)) }); }));
  router.get('/photos/:photoId/downloads/:grantId', wrap(async (req, res) => { const actor = await auth.requireUser(req); const file = await evidence.download(actor, id.parse(req.params.photoId), id.parse(req.params.grantId)); res.set('Content-Type', file.contentType).set('Cache-Control', 'private, no-store').send(file.content); }));
  router.post('/jobs/:jobId/evidence-exceptions', wrap(async (req, res) => { const actor = await auth.requireManagerOrOwner(req); res.status(201).json({ data: await evidence.exception(req, actor, id.parse(req.params.jobId), exception.parse(req.body).reason) }); }));
  return router;
}
