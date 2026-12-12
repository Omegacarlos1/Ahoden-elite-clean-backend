import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';
import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';

export const BUSINESS_TIMEZONE = 'Africa/Accra';
export interface EventRow { id: string; job_id: string; cleaner_user_id: string; kind: 'check_in' | 'check_out'; sequence: number; review_state: string; received_at: Date; captured_at: Date | null; decision: string | null; corrected_at: Date | null; correction_id: string | null }
export interface HoursRow { jobId: string; cleanerId: string; checkInId: string; checkOutId: string | null; startAt: string; endAt: string | null; minutes: number; status: string; provenance: { eventIds: string[]; correctionIds: string[] } }

export function calculateHours(events: EventRow[]): HoursRow[] {
  const grouped = new Map<string, EventRow[]>();
  for (const event of events) {
    const key = `${event.cleaner_user_id}:${event.job_id}`;
    grouped.set(key, [...(grouped.get(key) ?? []), event]);
  }
  const rows: HoursRow[] = [];
  for (const pair of grouped.values()) {
    const start = pair.find((event) => event.kind === 'check_in');
    if (!start) continue;
    const end = pair.find((event) => event.kind === 'check_out');
    const effective = (event: EventRow) => new Date(event.corrected_at ?? event.captured_at ?? event.received_at).getTime();
    const state = (event: EventRow) => event.review_state === 'pending' ? (event.decision ?? 'pending') : event.review_state;
    const startMs = effective(start);
    const endMs = end ? effective(end) : null;
    let status = !end ? 'missing_checkout' : state(start) !== 'approved' || state(end) !== 'approved' ? 'unresolved_or_rejected' : endMs === null || endMs <= startMs || endMs - startMs > 24 * 3600_000 ? 'anomalous_duration' : 'approved';
    if ((start.correction_id || end?.correction_id) && status === 'approved') status = 'approved_corrected';
    rows.push({ jobId: start.job_id, cleanerId: start.cleaner_user_id, checkInId: start.id, checkOutId: end?.id ?? null, startAt: new Date(startMs).toISOString(), endAt: endMs === null ? null : new Date(endMs).toISOString(), minutes: status.startsWith('approved') && endMs !== null ? Math.floor((endMs - startMs) / 60_000) : 0, status, provenance: { eventIds: [start.id, ...(end ? [end.id] : [])], correctionIds: [start.correction_id, end?.correction_id].filter((id): id is string => !!id) } });
  }
  rows.sort((a, b) => a.cleanerId.localeCompare(b.cleanerId) || a.startAt.localeCompare(b.startAt) || a.jobId.localeCompare(b.jobId));
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length && rows[j]!.cleanerId === rows[i]!.cleanerId; j++) {
      const a = rows[i]!; const b = rows[j]!;
      if (a.endAt && b.endAt && a.startAt < b.endAt && b.startAt < a.endAt) {
        a.status = 'overlap'; b.status = 'overlap'; a.minutes = 0; b.minutes = 0;
      }
    }
  }
  return rows;
}

export class HoursService {
  constructor(private readonly db: Knex) {}
  async rows(from: string, to: string, cleanerId?: string): Promise<{ rows: HoursRow[]; inputHash: string }> {
    if (cleanerId && !(await this.db('users').where({ id: cleanerId }).first())) {
      throw new AppError(404, 'CLEANER_NOT_FOUND', 'Cleaner was not found.');
    }
    const start = new Date(`${from}T00:00:00.000Z`);
    const exclusiveEnd = new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86_400_000);
    const query = this.db('attendance_events as e').leftJoin('attendance_reviews as r', 'r.attendance_event_id', 'e.id').leftJoin('attendance_hour_corrections as c', 'c.attendance_event_id', 'e.id')
      .where('e.received_at', '<', exclusiveEnd).where('e.received_at', '>=', new Date(start.getTime() - 24 * 3600_000))
      .select('e.id', 'e.job_id', 'e.cleaner_user_id', 'e.kind', 'e.sequence', 'e.review_state', 'e.received_at', 'e.captured_at', 'r.decision', 'c.corrected_at', 'c.id as correction_id')
      .orderBy('e.cleaner_user_id').orderBy('e.job_id').orderBy('e.sequence');
    if (cleanerId) query.where('e.cleaner_user_id', cleanerId);
    const events = await query as EventRow[];
    const rows = calculateHours(events).filter((row) => row.startAt >= start.toISOString() && row.startAt < exclusiveEnd.toISOString());
    const inputHash = createHash('sha256').update(JSON.stringify(events.map((event) => [event.id, event.job_id, event.cleaner_user_id, event.kind, event.review_state, event.decision, event.correction_id, event.corrected_at, event.received_at, event.captured_at]))).digest('hex');
    return { rows, inputHash };
  }
  async correct(request: Request, actor: AuthenticatedUser, eventId: string, correctedAt: Date, reason: string) {
    return this.db.transaction(async (trx) => {
      const event = await trx<EventRow>('attendance_events').where({ id: eventId }).forUpdate().first();
      if (!event) throw new AppError(404, 'NOT_FOUND', 'Attendance event was not found.');
      if (await trx('attendance_hour_corrections').where({ attendance_event_id: eventId }).first()) throw new AppError(409, 'CORRECTION_EXISTS', 'Attendance already has a correction.');
      const id = randomUUID();
      await trx('attendance_hour_corrections').insert({ id, attendance_event_id: eventId, reviewer_user_id: actor.id, corrected_at: correctedAt, reason, created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'attendance.hours_corrected', entityType: 'attendance_hour_correction', entityId: id, actorUserId: actor.id, after: { eventId, correctedAt: correctedAt.toISOString() }, reason });
      return { id, eventId, correctedAt: correctedAt.toISOString() };
    });
  }
  async recordExport(request: Request, actor: AuthenticatedUser, filters: { from: string; to: string; cleanerId?: string; format: string }, inputHash: string) {
    const id = randomUUID(); const generatedAt = new Date();
    await this.db.transaction(async (trx) => {
      await trx('payroll_exports').insert({ id, actor_user_id: actor.id, from_date: filters.from, to_date: filters.to, cleaner_user_id: filters.cleanerId ?? null, format: filters.format, input_hash: inputHash, generated_at: generatedAt });
      await appendAuditEvent(trx, request, { action: 'payroll.hours_exported', entityType: 'payroll_export', entityId: id, actorUserId: actor.id, after: { ...filters, inputHash, generatedAt: generatedAt.toISOString() } });
    });
    return id;
  }
}
