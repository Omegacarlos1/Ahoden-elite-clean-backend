import type { Knex } from 'knex';

export interface FeedbackRow { id: string; job_id: string; customer_user_id: string; kind: 'rating' | 'complaint' | 'reclean'; score: number | null; message: string; submitted_at: Date; eligibility_deadline_at: Date | null }
export interface FeedbackJob { id: string; job_state: string; customer_user_id: string; completed_at: Date | null }

export class FeedbackRepository {
  constructor(private readonly db: Knex) {}
  transaction<T>(callback: (tx: Knex.Transaction) => Promise<T>): Promise<T> { return this.db.transaction(callback); }
  job(tx: Knex.Transaction, id: string, customerId: string): Promise<FeedbackJob | undefined> {
    return tx<FeedbackJob>('jobs as j').join('bookings as b', 'b.id', 'j.booking_id').select('j.id', 'j.job_state', 'j.completed_at', 'b.customer_user_id').where('j.id', id).andWhere('b.customer_user_id', customerId).forUpdate().first();
  }
  feedback(id: string): Promise<FeedbackRow | undefined> { return this.db<FeedbackRow>('job_feedback').where({ id }).first(); }
  ownedFeedback(id: string, customerId: string): Promise<FeedbackRow | undefined> { return this.db<FeedbackRow>('job_feedback').where({ id, customer_user_id: customerId }).first(); }
  async notes(id: string): Promise<unknown[]> { return this.db('job_feedback_notes').select('id', 'kind', 'message', 'actor_user_id as actorUserId', 'created_at as createdAt').where({ feedback_id: id }).orderBy('created_at'); }
  async alerts(ownerId: string): Promise<unknown[]> { return this.db('feedback_alerts as a').join('job_feedback as f', 'f.id', 'a.feedback_id').where('a.owner_user_id', ownerId).select('a.id', 'a.feedback_id as feedbackId', 'a.alert_type as alertType', 'a.status', 'a.attempts', 'a.last_error as lastError', 'f.job_id as jobId', 'f.kind', 'f.score', 'f.message', 'f.submitted_at as submittedAt').orderBy('a.created_at', 'desc'); }
}
