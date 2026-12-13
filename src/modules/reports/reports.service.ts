import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';
import { appendAuditEvent } from '../../database/audit.js';
import type { AuthenticatedUser } from '../../security/authentication.js';

export interface Period { from: Date; toExclusive: Date }
export interface ReportFilters { paymentStatus?: string; serviceId?: string; cleanerId?: string }
export function accraPeriod(from: string, to: string): Period {
  // Ghana currently has a fixed UTC offset of zero; parse dates explicitly to avoid host timezone.
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(start.valueOf()) || !Number.isFinite(end.valueOf()) || start.toISOString().slice(0, 10) !== from || end.toISOString().slice(0, 10) !== to || end < start) throw new Error('INVALID_PERIOD');
  return { from: start, toExclusive: new Date(end.valueOf() + 86_400_000) };
}

export class ReportsService {
  constructor(private readonly db: Knex) {}

  async ownerDashboard(period: Period) {
    const events = await this.db<{ event: string; amount_minor: number | string; currency: string }>('payment_history')
      .select('event', 'amount_minor', 'currency').where('created_at', '>=', period.from).andWhere('created_at', '<', period.toExclusive)
      .whereIn('event', ['payment.settled', 'refund.completed', 'discount.completed']);
    const amount = (event: string) => events.filter((row) => row.event === event && row.currency === 'GHS').reduce((sum, row) => sum + Number(row.amount_minor), 0);
    const grossReceiptsMinor = amount('payment.settled');
    const refundsMinor = amount('refund.completed');
    const discountsMinor = amount('discount.completed');
    const [bookings, completedJobs, unpaidCompletedJobs, complaints, attendance] = await Promise.all([
      this.db('bookings').where('created_at', '>=', period.from).andWhere('created_at', '<', period.toExclusive).count({ count: 'id' }).first(),
      this.db('jobs').where('completed_at', '>=', period.from).andWhere('completed_at', '<', period.toExclusive).count({ count: 'id' }).first(),
      this.db('jobs as j').join('bookings as b', 'b.id', 'j.booking_id').where('j.completed_at', '>=', period.from).andWhere('j.completed_at', '<', period.toExclusive).whereNot('b.payment_status', 'paid').count({ count: 'j.id' }).first(),
      this.db('job_feedback').where({ kind: 'complaint' }).where('submitted_at', '>=', period.from).andWhere('submitted_at', '<', period.toExclusive).count({ count: 'id' }).first(),
      this.db('attendance_events').where('received_at', '>=', period.from).andWhere('received_at', '<', period.toExclusive).count({ count: 'id' }).first()
    ]);
    return { currency: 'GHS', grossReceiptsMinor, refundsMinor, discountsMinor, netRevenueMinor: grossReceiptsMinor - refundsMinor,
      bookings: Number(bookings?.count ?? 0), completedJobs: Number(completedJobs?.count ?? 0), unpaidCompletedJobs: Number(unpaidCompletedJobs?.count ?? 0), complaints: Number(complaints?.count ?? 0), attendanceEvents: Number(attendance?.count ?? 0) };
  }

  async managerOperations(period: Period) {
    const rows = await this.db<{ booking_status: string; payment_status: string; count: number | string }>('bookings').where('starts_at', '>=', period.from).andWhere('starts_at', '<', period.toExclusive)
      .select('booking_status', 'payment_status').count({ count: 'id' }).groupBy('booking_status', 'payment_status');
    return { bookingsByStatus: rows.map((row) => ({ bookingStatus: row.booking_status, paymentStatus: row.payment_status, count: Number(row.count) })) };
  }

  async exportPage(period: Period, page: number, pageSize: number, filters: ReportFilters = {}) {
    const base = this.db('bookings as b').join('quotes as q', 'q.id', 'b.initial_quote_id').where('b.created_at', '>=', period.from).andWhere('b.created_at', '<', period.toExclusive);
    if (filters.paymentStatus) base.andWhere('b.payment_status', filters.paymentStatus);
    if (filters.serviceId) base.andWhere('q.service_id', filters.serviceId);
    if (filters.cleanerId) base.whereExists(this.db('jobs as j2').join('job_assignments as a', 'a.job_id', 'j2.id').select(this.db.raw('1')).whereRaw('j2.booking_id = b.id').andWhere('a.cleaner_user_id', filters.cleanerId).whereNull('a.revoked_at'));
    const count = await base.clone().count({ count: 'b.id' }).first();
    const rows = await base.clone().leftJoin('jobs as j', 'j.booking_id', 'b.id')
      .select('b.id', 'b.booking_status', 'b.payment_status', 'b.starts_at', 'b.created_at', 'j.job_state', 'q.service_id')
      .orderBy('b.created_at', 'asc').orderBy('b.id', 'asc').limit(pageSize).offset((page - 1) * pageSize);
    return { data: rows, meta: { page, pageSize, total: Number(count?.count ?? 0) } };
  }

  async requestPdf(request: Request, actor: AuthenticatedUser, period: Period) {
    const id = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx('report_requests').insert({ id, owner_user_id: actor.id, period_start: period.from, period_end: period.toExclusive, format: 'pdf', status: 'queued' });
      await appendAuditEvent(tx, request, { action: 'report.requested', entityType: 'report_request', entityId: id, actorUserId: actor.id, after: { periodStart: period.from, periodEndExclusive: period.toExclusive, format: 'pdf' } });
    });
    return { id, status: 'queued' };
  }
}
