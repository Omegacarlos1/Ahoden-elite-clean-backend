import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';

import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';

interface Coordinates { latitude: number; longitude: number; accuracyMeters: number; capturedAt?: Date }
interface JobRow { id: string; job_state: string; booking_id: string }
interface FenceRow { job_id: string; latitude: string; longitude: string; radius_meters: number }
interface EventRow { id: string; job_id: string; cleaner_user_id: string; sequence: number; kind: 'check_in' | 'check_out'; review_state: string; received_at: Date }
interface AssignmentRow { id: string; job_id: string; cleaner_user_id: string }

function publicSnapshot(value: unknown, fields: string[]): Record<string, unknown> {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) as unknown : value;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const record = parsed as Record<string, unknown>;
  return Object.fromEntries(fields.filter((field) => typeof record[field] === 'string').map((field) => [field, record[field]]));
}

function distanceMeters(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const radians = Math.PI / 180;
  const dLat = (bLat - aLat) * radians;
  const dLon = (bLon - aLon) * radians;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * radians) * Math.cos(bLat * radians) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export class AttendanceService {
  constructor(private readonly database: Knex) {}

  async listAssigned(actor: AuthenticatedUser) {
    if (actor.role !== 'cleaner') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    const rows = await this.database('jobs as j')
      .join('job_assignments as a', 'a.job_id', 'j.id')
      .join('bookings as b', 'b.id', 'j.booking_id')
      .join('quotes as q', 'q.id', 'b.current_quote_id')
      .where('a.cleaner_user_id', actor.id)
      .whereNull('a.revoked_at')
      .select('j.id', 'j.job_state as state', 'j.starts_at as startsAt', 'j.ends_at as endsAt', 'q.address_snapshot as addressSnapshot', 'q.service_snapshot as serviceSnapshot')
      .orderBy('j.starts_at', 'asc').limit(100) as Array<{ id: string; state: string; startsAt: Date; endsAt: Date; addressSnapshot: unknown; serviceSnapshot: unknown }>;
    return rows.map((row) => ({ id: row.id, state: row.state, startsAt: new Date(row.startsAt).toISOString(), endsAt: new Date(row.endsAt).toISOString(), address: publicSnapshot(row.addressSnapshot, ['label', 'addressLine1', 'locality', 'region']), service: publicSnapshot(row.serviceSnapshot, ['name']) }));
  }

  async setFence(request: Request, actor: AuthenticatedUser, jobId: string, input: { latitude: number; longitude: number; radiusMeters: number; source: string }) {
    if (actor.role !== 'manager' && actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    return this.database.transaction(async (trx) => {
      const job = await trx<JobRow>('jobs').where({ id: jobId }).forUpdate().first();
      if (!job) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
      if (await trx('job_geofences').where({ job_id: jobId }).first()) throw new AppError(409, 'FENCE_EXISTS', 'Job location is already set.');
      await trx('job_geofences').insert({ job_id: jobId, latitude: input.latitude, longitude: input.longitude, radius_meters: input.radiusMeters, source: input.source, set_by: actor.id, created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'job.geofence_set', entityType: 'job', entityId: jobId, actorUserId: actor.id, after: { source: input.source, radiusMeters: input.radiusMeters } });
      return { jobId, radiusMeters: input.radiusMeters };
    });
  }

  async record(request: Request, actor: AuthenticatedUser, jobId: string, kind: 'check_in' | 'check_out', input: Coordinates) {
    if (actor.role !== 'cleaner') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    return this.database.transaction(async (trx) => {
      const job = await trx<JobRow>('jobs').where({ id: jobId }).forUpdate().first();
      if (!job) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
      const assignment = await trx<AssignmentRow>('job_assignments').where({ job_id: jobId, cleaner_user_id: actor.id }).whereNull('revoked_at').first();
      if (!assignment) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
      if (!['assigned', 'en_route', 'started'].includes(job.job_state)) throw new AppError(409, 'JOB_STATE_INVALID', 'Job cannot accept attendance.');
      const last = await trx<EventRow>('attendance_events').where({ job_id: jobId, cleaner_user_id: actor.id }).orderBy('sequence', 'desc').first();
      if ((kind === 'check_in' && last) || (kind === 'check_out' && last?.kind !== 'check_in')) throw new AppError(409, 'ATTENDANCE_SEQUENCE_INVALID', 'Attendance sequence is invalid.');
      const fence = await trx<FenceRow>('job_geofences').where({ job_id: jobId }).first();
      if (!fence) throw new AppError(409, 'GEOFENCE_MISSING', 'Job location is not configured.');
      const distance = distanceMeters(input.latitude, input.longitude, Number(fence.latitude), Number(fence.longitude));
      if (input.accuracyMeters > 50) throw new AppError(409, 'LOCATION_ACCURACY_LOW', 'Location accuracy is insufficient.');
      if (distance > fence.radius_meters + input.accuracyMeters) throw new AppError(409, 'OUTSIDE_GEOFENCE', 'Location is outside the job area.');
      const now = new Date();
      const offline = input.capturedAt !== undefined;
      if (offline && (input.capturedAt!.getTime() > now.getTime() + 60_000 || input.capturedAt!.getTime() < now.getTime() - 24 * 60 * 60_000)) throw new AppError(409, 'CAPTURE_TIME_INVALID', 'Capture time requires review outside the supported window.');
      if (kind === 'check_out' && last && input.capturedAt && new Date(last.received_at).getTime() > input.capturedAt.getTime()) throw new AppError(409, 'ATTENDANCE_ORDER_INVALID', 'Capture time precedes check-in receipt.');
      const id = randomUUID();
      await trx('attendance_events').insert({ id, job_id: jobId, cleaner_user_id: actor.id, kind, sequence: kind === 'check_in' ? 1 : 2, review_state: offline ? 'pending' : 'approved', latitude: input.latitude, longitude: input.longitude, accuracy_meters: input.accuracyMeters, distance_meters: Math.round(distance * 100) / 100, captured_at: input.capturedAt ?? null, received_at: now, review_reason: offline ? 'offline_capture' : null });
      await appendAuditEvent(trx, request, { action: `attendance.${kind}`, entityType: 'attendance_event', entityId: id, actorUserId: actor.id, after: { jobId, reviewState: offline ? 'pending' : 'approved' } });
      return { id, jobId, kind, reviewState: offline ? 'pending' : 'approved', receivedAt: now.toISOString(), capturedAt: input.capturedAt?.toISOString() ?? null };
    });
  }

  async review(request: Request, actor: AuthenticatedUser, eventId: string, input: { decision: 'approved' | 'rejected'; reason: string }) {
    if (actor.role !== 'manager' && actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    return this.database.transaction(async (trx) => {
      const event = await trx<EventRow>('attendance_events').where({ id: eventId }).first();
      if (!event) throw new AppError(404, 'NOT_FOUND', 'Attendance event was not found.');
      if (event.review_state !== 'pending') throw new AppError(409, 'REVIEW_NOT_PENDING', 'Attendance is not pending review.');
      if (await trx('attendance_reviews').where({ attendance_event_id: eventId }).first()) throw new AppError(409, 'ALREADY_REVIEWED', 'Attendance was already reviewed.');
      const id = randomUUID();
      await trx('attendance_reviews').insert({ id, attendance_event_id: eventId, reviewer_user_id: actor.id, decision: input.decision, reason: input.reason, created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'attendance.reviewed', entityType: 'attendance_review', entityId: id, actorUserId: actor.id, after: { eventId, decision: input.decision }, reason: input.reason });
      return { id, eventId, decision: input.decision };
    });
  }
}
