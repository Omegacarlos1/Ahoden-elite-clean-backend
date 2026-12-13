import { Router, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Environment } from '../../config/environment.js';
import { parsePagination } from '../../config/pagination.js';
import { AppError } from '../../http/errors.js';
import { createAuthenticator } from '../../security/authentication.js';
import { ReportsService, accraPeriod } from './reports.service.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodQuery = z.object({ from: date, to: date, page: z.coerce.number().int().positive().optional(), pageSize: z.coerce.number().int().positive().max(100).optional(), paymentStatus: z.enum(['pending', 'paid', 'failed', 'refunded']).optional(), serviceId: z.string().uuid().optional(), cleanerId: z.string().uuid().optional() }).strict();
function period(from: string, to: string) { try { return accraPeriod(from, to); } catch { throw new AppError(400, 'INVALID_PERIOD', 'A valid date period is required.'); } }
function wrap(handler: RequestHandler): RequestHandler { return (req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); }; }

export function createReportsRouter(db: Knex, environment: Environment): Router {
  const router = Router(); const auth = createAuthenticator(db, environment); const reports = new ReportsService(db);
  if (environment.nodeEnv === 'production') router.use((_req, _res, next) => next(new AppError(503, 'M10_PRODUCTION_DISABLED', 'Report policy is not approved for production.')));
  router.get('/owner/dashboard', wrap(async (req, res) => { await auth.requireOwner(req); const q = periodQuery.parse(req.query); res.json({ data: await reports.ownerDashboard(period(q.from, q.to)) }); }));
  router.get('/manager/operations', wrap(async (req, res) => { await auth.requireManagerOrOwner(req); const q = periodQuery.parse(req.query); res.json({ data: await reports.managerOperations(period(q.from, q.to)) }); }));
  router.get('/owner/exports/bookings', wrap(async (req, res) => { await auth.requireOwner(req); const q = periodQuery.parse(req.query); const p = parsePagination(q); res.json(await reports.exportPage(period(q.from, q.to), p.page, p.pageSize, { ...(q.paymentStatus ? { paymentStatus: q.paymentStatus } : {}), ...(q.serviceId ? { serviceId: q.serviceId } : {}), ...(q.cleanerId ? { cleanerId: q.cleanerId } : {}) })); }));
  router.post('/owner/reports', wrap(async (req, res) => { const actor = await auth.requireOwner(req); const body = z.object({ periodStart: date, periodEnd: date, format: z.literal('pdf') }).strict().parse(req.body); res.status(202).json({ data: await reports.requestPdf(req, actor, period(body.periodStart, body.periodEnd)) }); }));
  router.get('/owner/reports/:id', wrap(async (req, res) => { const actor = await auth.requireOwner(req); const id = z.string().uuid().parse(req.params.id); const row: unknown = await db('report_requests').select('id', 'status', 'created_at', 'completed_at').where('id', id).andWhere('owner_user_id', actor.id).first(); if (!row) throw new AppError(404, 'NOT_FOUND', 'Report was not found.'); res.json({ data: row }); }));
  router.get('/owner/reports/:id/document', wrap(async (req, res) => { const actor = await auth.requireOwner(req); const id = z.string().uuid().parse(req.params.id); const row = await db<{ status: string; document_bytes: Buffer | null }>('report_requests').select('status', 'document_bytes').where('id', id).andWhere('owner_user_id', actor.id).first(); if (!row || row.status !== 'completed' || !row.document_bytes) throw new AppError(404, 'NOT_FOUND', 'Report was not found.'); res.type('pdf').set('Cache-Control', 'private, no-store').send(row.document_bytes); }));
  router.get('/owner/outbox', wrap(async (req, res) => { await auth.requireOwner(req); const p = parsePagination(req.query); const rows = await db('delivery_outbox').select('id', 'event_type', 'status', 'attempts', 'next_attempt_at', 'last_error_code').orderBy('created_at', 'desc').limit(p.pageSize).offset(p.offset); res.json({ data: rows, meta: { page: p.page, pageSize: p.pageSize } }); }));
  router.get('/owner/weekly-summaries', wrap(async (req, res) => {
    const actor = await auth.requireOwner(req); const p = parsePagination(req.query);
    const rows = await db<{ id: string; payload_json: string; created_at: Date }>('delivery_outbox')
      .select('id', 'payload_json', 'created_at').where('event_type', 'weekly.summary').andWhere('recipient_user_id', actor.id)
      .orderBy('created_at', 'desc').limit(p.pageSize).offset(p.offset);
    res.json({ data: rows.map((row) => ({ id: row.id, createdAt: row.created_at, ...JSON.parse(row.payload_json) as Record<string, unknown> })), meta: { page: p.page, pageSize: p.pageSize } });
  }));
  return router;
}
