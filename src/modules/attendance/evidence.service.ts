import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';

import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';
import { validImage } from './image-validation.js';
import { LocalDatabasePhotoStorage, type PhotoStorage } from './photo-storage.js';

interface Job { id: string; booking_id: string; job_state: string }
interface Booking { id: string; customer_user_id: string; current_quote_id: string }
interface Quote { id: string; service_id: string }
interface Consent { id: string; granted: number | boolean; customer_user_id: string; job_id: string; sequence: number }
interface Photo { id: string; job_id: string; cleaner_user_id: string; consent_id: string; kind: 'before' | 'after'; state: string; content_type: string; size_bytes: number; intent_expires_at: Date; sha256: string | null }
interface ChecklistVersion { id: string; service_id: string; version: number; items: unknown }
interface ChecklistSnapshot { job_id: string; checklist_version_id: string }

function parseItems(value: unknown): string[] {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) as unknown : value;
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) throw new AppError(500, 'CHECKLIST_INVALID', 'Checklist configuration is invalid.');
  return parsed;
}

export class EvidenceService {
  constructor(private readonly db: Knex, private readonly production: boolean, private readonly storage: PhotoStorage = new LocalDatabasePhotoStorage()) {}

  private async jobAndBooking(trx: Knex.Transaction, jobId: string) {
    const job = await trx<Job>('jobs').where({ id: jobId }).forUpdate().first();
    if (!job) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
    const booking = await trx<Booking>('bookings').where({ id: job.booking_id }).first();
    if (!booking) throw new AppError(500, 'BOOKING_STATE_INCOMPLETE', 'Job booking is unavailable.');
    return { job, booking };
  }

  private async requireCleaner(trx: Knex.Transaction, jobId: string, actor: AuthenticatedUser) {
    if (actor.role !== 'cleaner') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    const assignment: unknown = await trx('job_assignments').where({ job_id: jobId, cleaner_user_id: actor.id }).whereNull('revoked_at').first();
    if (!assignment) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
  }

  private async requireCurrentConsent(trx: Knex.Transaction, jobId: string, consentId: string) {
    const latest = await trx<Consent>('photo_consents').where({ job_id: jobId }).orderBy('sequence', 'desc').first();
    if (!latest || latest.id !== consentId || !latest.granted) throw new AppError(409, 'PHOTO_CONSENT_REQUIRED', 'Current customer consent is required.');
  }

  async consent(request: Request, actor: AuthenticatedUser, jobId: string, granted: boolean) {
    if (actor.role !== 'customer') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    return this.db.transaction(async (trx) => {
      const { booking } = await this.jobAndBooking(trx, jobId);
      if (booking.customer_user_id !== actor.id) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
      const id = randomUUID();
      const prior = await trx<Consent>('photo_consents').where({ job_id: jobId }).orderBy('sequence', 'desc').first();
      await trx('photo_consents').insert({ id, job_id: jobId, customer_user_id: actor.id, granted, sequence: (prior?.sequence ?? 0) + 1, scope: 'rooms_and_surfaces', created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'photo.consent_recorded', entityType: 'photo_consent', entityId: id, actorUserId: actor.id, after: { jobId, granted } });
      return { id, jobId, granted, scope: 'rooms_and_surfaces' };
    });
  }

  async intent(request: Request, actor: AuthenticatedUser, jobId: string, input: { kind: 'before' | 'after'; contentType: 'image/jpeg' | 'image/png'; sizeBytes: number; consentId: string }) {
    if (this.production) throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Photo storage is not configured.');
    return this.db.transaction(async (trx) => {
      const { job, booking } = await this.jobAndBooking(trx, jobId);
      await this.requireCleaner(trx, jobId, actor);
      if (!['assigned', 'en_route', 'started'].includes(job.job_state)) throw new AppError(409, 'JOB_STATE_INVALID', 'Job cannot accept photos.');
      const consent = await trx<Consent>('photo_consents').where({ id: input.consentId, job_id: jobId }).first();
      const latest = await trx<Consent>('photo_consents').where({ job_id: jobId }).orderBy('sequence', 'desc').first();
      if (!consent || !latest || latest.id !== consent.id || !consent.granted || consent.customer_user_id !== booking.customer_user_id) throw new AppError(409, 'PHOTO_CONSENT_REQUIRED', 'Current customer consent is required.');
      const countRow = await trx('job_photos').where({ job_id: jobId }).count<{ count: number | string }[]>({ count: '*' }).first();
      if (Number(countRow?.count ?? 0) >= 20) throw new AppError(409, 'PHOTO_QUOTA_EXCEEDED', 'Job photo quota is exceeded.');
      const id = randomUUID();
      const expires = new Date(Date.now() + 15 * 60_000);
      await trx('job_photos').insert({ id, job_id: jobId, cleaner_user_id: actor.id, consent_id: consent.id, kind: input.kind, object_key: `private/jobs/${jobId}/${id}`, content_type: input.contentType, size_bytes: input.sizeBytes, state: 'pending', intent_expires_at: expires, created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'photo.intent_created', entityType: 'job_photo', entityId: id, actorUserId: actor.id, after: { jobId, kind: input.kind } });
      return { id, jobId, kind: input.kind, uploadPath: `/api/v1/jobs/${jobId}/photos/${id}/content`, expiresAt: expires.toISOString() };
    });
  }

  async upload(request: Request, actor: AuthenticatedUser, jobId: string, photoId: string, bytes: Buffer) {
    if (this.production) throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Photo storage is not configured.');
    return this.db.transaction(async (trx) => {
      await this.jobAndBooking(trx, jobId);
      await this.requireCleaner(trx, jobId, actor);
      const photo = await trx<Photo>('job_photos').where({ id: photoId, job_id: jobId, cleaner_user_id: actor.id }).forUpdate().first();
      if (!photo) throw new AppError(404, 'NOT_FOUND', 'Photo intent was not found.');
      await this.requireCurrentConsent(trx, jobId, photo.consent_id);
      if (photo.state !== 'pending' || new Date(photo.intent_expires_at).getTime() <= Date.now()) throw new AppError(409, 'PHOTO_INTENT_EXPIRED', 'Photo intent is unavailable.');
      if (bytes.length !== photo.size_bytes || !validImage(bytes, photo.content_type)) throw new AppError(400, 'PHOTO_CONTENT_INVALID', 'Photo content does not match the intent.');
      if (await this.storage.find(trx, photoId)) throw new AppError(409, 'PHOTO_ALREADY_UPLOADED', 'Photo content was already uploaded.');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      await this.storage.put(trx, photoId, bytes, sha256);
      await appendAuditEvent(trx, request, { action: 'photo.content_received', entityType: 'job_photo', entityId: photoId, actorUserId: actor.id, after: { sha256, sizeBytes: bytes.length } });
      return { id: photoId, sha256 };
    });
  }

  async complete(request: Request, actor: AuthenticatedUser, jobId: string, photoId: string, sha256: string) {
    if (this.production) throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Photo storage is not configured.');
    return this.db.transaction(async (trx) => {
      const { job } = await this.jobAndBooking(trx, jobId);
      await this.requireCleaner(trx, jobId, actor);
      if (!['assigned', 'en_route', 'started'].includes(job.job_state)) throw new AppError(409, 'JOB_STATE_INVALID', 'Job cannot accept photos.');
      const photo = await trx<Photo>('job_photos').where({ id: photoId, job_id: jobId, cleaner_user_id: actor.id }).forUpdate().first();
      if (!photo) throw new AppError(404, 'NOT_FOUND', 'Photo intent was not found.');
      await this.requireCurrentConsent(trx, jobId, photo.consent_id);
      if (photo.state !== 'pending' || new Date(photo.intent_expires_at).getTime() <= Date.now()) throw new AppError(409, 'PHOTO_INTENT_EXPIRED', 'Photo intent is unavailable.');
      const stored = await this.storage.find(trx, photoId);
      if (!stored || stored.sha256 !== sha256 || stored.size_bytes !== photo.size_bytes || !validImage(stored.content, photo.content_type)) throw new AppError(409, 'PHOTO_NOT_VERIFIED', 'Uploaded photo could not be verified.');
      await trx('job_photos').where({ id: photoId, state: 'pending' }).update({ state: 'verified', sha256, verified_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'photo.verified', entityType: 'job_photo', entityId: photoId, actorUserId: actor.id, after: { sha256 } });
      return { id: photoId, state: 'verified', sha256 };
    });
  }

  async createChecklistVersion(request: Request, actor: AuthenticatedUser, serviceId: string, items: string[]) {
    if (actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    return this.db.transaction(async (trx) => {
      if (!await trx('services').where({ id: serviceId }).first()) throw new AppError(404, 'NOT_FOUND', 'Service was not found.');
      const latest = await trx<ChecklistVersion>('checklist_versions').where({ service_id: serviceId }).orderBy('version', 'desc').first();
      const id = randomUUID();
      const version = (latest?.version ?? 0) + 1;
      await trx('checklist_versions').insert({ id, service_id: serviceId, version, items: JSON.stringify(items), created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'checklist.version_created', entityType: 'checklist_version', entityId: id, actorUserId: actor.id, after: { serviceId, version, items } });
      return { id, serviceId, version, items };
    });
  }

  async submitChecklist(request: Request, actor: AuthenticatedUser, jobId: string, completedItems: string[]) {
    return this.db.transaction(async (trx) => {
      const { job, booking } = await this.jobAndBooking(trx, jobId);
      await this.requireCleaner(trx, jobId, actor);
      if (!['assigned', 'en_route', 'started'].includes(job.job_state)) throw new AppError(409, 'JOB_STATE_INVALID', 'Job cannot accept checklists.');
      const quote = await trx<Quote>('quotes').where({ id: booking.current_quote_id }).first();
      if (!quote) throw new AppError(500, 'BOOKING_STATE_INCOMPLETE', 'Job quote is unavailable.');
      const snapshot = await trx<ChecklistSnapshot>('job_checklist_snapshots').where({ job_id: jobId }).first();
      const version = snapshot
        ? await trx<ChecklistVersion>('checklist_versions').where({ id: snapshot.checklist_version_id }).first()
        : await trx<ChecklistVersion>('checklist_versions').where({ service_id: quote.service_id }).orderBy('version', 'desc').first();
      if (!version) throw new AppError(409, 'CHECKLIST_MISSING', 'Service checklist is not configured.');
      const required = parseItems(version.items);
      if (completedItems.length !== required.length || !required.every((item) => completedItems.includes(item))) throw new AppError(400, 'CHECKLIST_INCOMPLETE', 'All checklist items must be completed.');
      if (!snapshot) await trx('job_checklist_snapshots').insert({ job_id: jobId, checklist_version_id: version.id, created_at: new Date() });
      const id = randomUUID();
      await trx('job_checklists').insert({ id, job_id: jobId, cleaner_user_id: actor.id, checklist_version_id: version.id, completed_items: JSON.stringify(completedItems), created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'checklist.submitted', entityType: 'job_checklist', entityId: id, actorUserId: actor.id, after: { jobId, versionId: version.id } });
      return { id, jobId, checklistVersionId: version.id, completedItems };
    });
  }

  async grantDownload(actor: AuthenticatedUser, photoId: string) {
    return this.db.transaction(async (trx) => {
      const photo = await trx<Photo>('job_photos').where({ id: photoId, state: 'verified' }).first();
      if (!photo) throw new AppError(404, 'NOT_FOUND', 'Photo was not found.');
      const { booking } = await this.jobAndBooking(trx, photo.job_id);
      const cleanerAssigned = actor.role === 'cleaner' && !!await trx('job_assignments').where({ job_id: photo.job_id, cleaner_user_id: actor.id }).whereNull('revoked_at').first();
      if (actor.id !== booking.customer_user_id && !cleanerAssigned && actor.role !== 'manager' && actor.role !== 'owner') throw new AppError(404, 'NOT_FOUND', 'Photo was not found.');
      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 60_000);
      await trx('photo_download_grants').insert({ id, photo_id: photoId, user_id: actor.id, expires_at: expiresAt, created_at: new Date() });
      return { url: `/api/v1/photos/${photoId}/downloads/${id}`, expiresAt: expiresAt.toISOString() };
    });
  }

  async download(actor: AuthenticatedUser, photoId: string, grantId: string) {
    const grant: unknown = await this.db('photo_download_grants').where({ id: grantId, photo_id: photoId, user_id: actor.id }).where('expires_at', '>', new Date()).first();
    if (!grant) throw new AppError(404, 'NOT_FOUND', 'Photo download was not found.');
    const photo = await this.db<Photo>('job_photos').where({ id: photoId, state: 'verified' }).first();
    if (!photo) throw new AppError(404, 'NOT_FOUND', 'Photo was not found.');
    const booking = await this.db('jobs as j').join('bookings as b', 'b.id', 'j.booking_id').where('j.id', photo.job_id).select('b.customer_user_id').first() as { customer_user_id: string } | undefined;
    const activeCleaner: unknown = actor.role === 'cleaner' ? await this.db('job_assignments').where({ job_id: photo.job_id, cleaner_user_id: actor.id }).whereNull('revoked_at').first() : undefined;
    if (!booking || (actor.id !== booking.customer_user_id && !activeCleaner && actor.role !== 'manager' && actor.role !== 'owner')) throw new AppError(404, 'NOT_FOUND', 'Photo was not found.');
    const stored = await this.storage.find(this.db, photoId);
    if (!stored) throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Photo content is unavailable.');
    return { content: stored.content, contentType: photo.content_type };
  }

  async exception(request: Request, actor: AuthenticatedUser, jobId: string, reason: string) {
    if (actor.role !== 'owner' && actor.role !== 'manager') throw new AppError(403, 'FORBIDDEN', 'This action is not permitted.');
    return this.db.transaction(async (trx) => {
      await this.jobAndBooking(trx, jobId);
      const id = randomUUID();
      await trx('job_evidence_exceptions').insert({ id, job_id: jobId, approved_by: actor.id, reason, created_at: new Date() });
      await appendAuditEvent(trx, request, { action: 'job.evidence_exception', entityType: 'job_evidence_exception', entityId: id, actorUserId: actor.id, reason, after: { jobId } });
      return { id, jobId, reason };
    });
  }
}
