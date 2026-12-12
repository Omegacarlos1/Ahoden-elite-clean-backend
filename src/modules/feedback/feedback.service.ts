import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';
import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';
import { FeedbackRepository, type FeedbackRow } from './feedback.repository.js';

export type FeedbackKind = 'rating' | 'complaint' | 'reclean';
export interface FeedbackClock { now(): Date }
const clock: FeedbackClock = { now: () => new Date() };
export const LOCAL_RECLEAN_WINDOW_HOURS = 24;

export class FeedbackService {
  constructor(db: Knex, private readonly repository = new FeedbackRepository(db), private readonly time: FeedbackClock = clock) {}

  async submit(request: Request, actor: AuthenticatedUser, jobId: string, kind: FeedbackKind, message: string, score?: number): Promise<FeedbackRow> {
    try {
      return await this.repository.transaction(async (tx) => {
        const job = await this.repository.job(tx, jobId, actor.id);
        if (!job) throw new AppError(404, 'NOT_FOUND', 'Job was not found.');
        if (job.job_state !== 'completed') throw new AppError(409, 'JOB_NOT_COMPLETED', 'The job is not completed.');
        const now = this.time.now();
        const completedAt = job.completed_at === null ? null : new Date(job.completed_at);
        if (!completedAt || Number.isNaN(completedAt.getTime())) throw new AppError(409, 'COMPLETION_TIME_MISSING', 'The completion time is unavailable.');
        const deadline = new Date(completedAt.getTime() + LOCAL_RECLEAN_WINDOW_HOURS * 3600000);
        if (kind === 'reclean' && now > deadline) throw new AppError(409, 'RECLEAN_WINDOW_CLOSED', 'The local re-clean request window has closed.');
        const id = randomUUID();
        await tx('job_feedback').insert({ id, job_id: jobId, customer_user_id: actor.id, kind, score: score ?? null, message, submitted_at: now, eligibility_deadline_at: kind === 'reclean' ? deadline : null });
        await appendAuditEvent(tx, request, { action: `feedback.${kind}_submitted`, entityType: 'job_feedback', entityId: id, actorUserId: actor.id, after: { jobId, kind, score: score ?? null, eligibilityDeadlineAt: kind === 'reclean' ? deadline : null } });
        if (kind === 'complaint' || kind === 'reclean' || (kind === 'rating' && score !== undefined && score <= 2)) {
          const owners = await tx<{ id: string }>('users').select('id').where('role', 'owner').andWhere('status', 'active');
          for (const owner of owners) await tx('feedback_alerts').insert({ id: randomUUID(), feedback_id: id, owner_user_id: owner.id, alert_type: kind === 'rating' ? 'low_rating' : kind, status: 'queued', created_at: now });
        }
        return (await tx<FeedbackRow>('job_feedback').where({ id }).first())!;
      });
    } catch (error: unknown) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new AppError(409, 'FEEDBACK_ALREADY_SUBMITTED', 'This feedback was already submitted for the job.');
      throw error;
    }
  }

  async get(actor: AuthenticatedUser, id: string) {
    const row = actor.role === 'customer' ? await this.repository.ownedFeedback(id, actor.id) : actor.role === 'manager' || actor.role === 'owner' ? await this.repository.feedback(id) : undefined;
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Feedback was not found.');
    return { ...row, notes: await this.repository.notes(id) };
  }

  async note(request: Request, actor: AuthenticatedUser, id: string, kind: 'response' | 'resolution', message: string) {
    return this.repository.transaction(async (tx) => {
      const feedback = await tx<FeedbackRow>('job_feedback').where({ id }).forUpdate().first();
      if (!feedback) throw new AppError(404, 'NOT_FOUND', 'Feedback was not found.');
      const noteId = randomUUID();
      const createdAt = this.time.now();
      await tx('job_feedback_notes').insert({ id: noteId, feedback_id: id, actor_user_id: actor.id, kind, message, created_at: createdAt });
      await appendAuditEvent(tx, request, { action: `feedback.${kind}_added`, entityType: 'job_feedback_note', entityId: noteId, actorUserId: actor.id, after: { feedbackId: id, kind }, reason: message });
      return { id: noteId, feedbackId: id, kind, message, createdAt };
    });
  }

  alerts(actor: AuthenticatedUser) { return this.repository.alerts(actor.id); }
}
