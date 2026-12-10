import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Environment } from '../../config/environment.js';
import { AppError } from '../../http/errors.js';
import { createAuthenticator } from '../../security/authentication.js';
import { BUSINESS_TIMEZONE, HoursService } from './hours.service.js';
import { hoursXlsx } from './xlsx.js';

const date = z.iso.date();
const filters = z.object({ from: date, to: date, cleanerId: z.uuid().optional() }).strict();
const correction = z.object({ correctedAt: z.iso.datetime({ offset: true }), reason: z.string().trim().min(10).max(255) }).strict();
const csvCell = (value: string | number): string => {
  const raw = String(value);
  const safe = /^[\s]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
};
export function hoursCsv(rows: Awaited<ReturnType<HoursService['rows']>>['rows']): string {
  const columns = ['cleanerId', 'jobId', 'status', 'startAtUtc', 'endAtUtc', 'approvedMinutes', 'eventIds', 'correctionIds'];
  return [columns.map(csvCell).join(','), ...rows.map((row) => [row.cleanerId, row.jobId, row.status, row.startAt, row.endAt ?? '', row.minutes, row.provenance.eventIds.join(';'), row.provenance.correctionIds.join(';')].map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export function createHoursRouter(db: Knex, environment: Environment): Router {
  const router = Router(); const auth = createAuthenticator(db, environment); const service = new HoursService(db);
  router.use((_req, _res, next) => environment.nodeEnv === 'production' ? next(new AppError(503, 'M07_PRODUCTION_DISABLED', 'Payroll hours are not configured for production.')) : next());
  const parse = (query: unknown) => {
    const input = filters.parse(query);
    if (input.from > input.to || (new Date(`${input.to}T00:00:00Z`).getTime() - new Date(`${input.from}T00:00:00Z`).getTime()) > 31 * 86_400_000) throw new AppError(400, 'PERIOD_INVALID', 'Period must be at most 31 days.');
    return input;
  };
  router.get('/attendance/reviews', async (req, res, next) => { try { await auth.requireManagerOrOwner(req); const input = parse(req.query); const result = await service.rows(input.from, input.to, input.cleanerId); res.json({ data: result.rows, meta: { timezone: BUSINESS_TIMEZONE, inputHash: result.inputHash, rounding: 'floor each approved interval to whole minutes' } }); } catch (error) { next(error); } });
  router.post('/attendance/:eventId/hour-corrections', async (req, res, next) => { try { const actor = await auth.requireManagerOrOwner(req); const eventId = z.uuid().parse(req.params.eventId); const body = correction.parse(req.body); res.status(201).json({ data: await service.correct(req, actor, eventId, new Date(body.correctedAt), body.reason) }); } catch (error) { next(error); } });
  router.get('/payroll/hours/export', async (req, res, next) => { try {
    const actor = await auth.requireManagerOrOwner(req);
    const { format, ...input } = filters.extend({ format: z.enum(['csv', 'xlsx']) }).parse(req.query);
    const checked = parse(input);
    const result = await service.rows(checked.from, checked.to, checked.cleanerId);
    const exportId = await service.recordExport(req, actor, { from: checked.from, to: checked.to, ...(checked.cleanerId ? { cleanerId: checked.cleanerId } : {}), format }, result.inputHash);
    res.set('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('Content-Disposition', `attachment; filename="hours-${checked.from}-${checked.to}.${format}"`).set('Cache-Control', 'private, no-store').set('X-Export-Id', exportId)
      .send(format === 'csv' ? hoursCsv(result.rows) : hoursXlsx(result.rows));
  } catch (error) { next(error); } });
  return router;
}
