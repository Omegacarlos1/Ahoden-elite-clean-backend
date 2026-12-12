import { expect } from 'chai';
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { createDatabase, createDatabaseProbe } from '../../src/database/connection.js';
import { createLogger } from '../../src/logging/logger.js';
import { createFeedbackRouter } from '../../src/modules/feedback/feedback.routes.js';
import { FeedbackService } from '../../src/modules/feedback/feedback.service.js';
import { signToken } from '../../src/security/auth-crypto.js';

describe('M08 feedback SQL, ownership, deadline and alerts', () => {
  const environment = loadEnvironment();
  const customer = '88000000-0000-4000-8000-000000000001';
  const other = '88000000-0000-4000-8000-000000000002';
  const owner = '88000000-0000-4000-8000-000000000003';
  const manager = '88000000-0000-4000-8000-000000000004';
  const job = '88000000-0000-4000-8000-000000000005';
  const pending = '88000000-0000-4000-8000-000000000006';
  let db: Knex;
  let app: ReturnType<typeof createApp>;
  const token = (id: string, role: 'customer' | 'manager' | 'owner') => `Bearer ${signToken({ sub: id, role, purpose: 'access' }, environment.accessTokenSecret, 3600)}`;
  const completed = new Date('2026-12-12T10:00:00.000Z');
  before(async () => {
    db = createDatabase(environment.databaseUrl);
    app = createApp({ environment, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createFeedbackRouter(db, environment) });
    await db('users').insert([
      { id: customer, email: 'm08-customer@example.test', display_name: 'M08 Customer', password_hash: 'fixture', role: 'customer', status: 'active' },
      { id: other, email: 'm08-other@example.test', display_name: 'M08 Other', password_hash: 'fixture', role: 'customer', status: 'active' },
      { id: owner, email: 'm08-owner@example.test', display_name: 'M08 Owner', password_hash: 'fixture', role: 'owner', status: 'active' },
      { id: manager, email: 'm08-manager@example.test', display_name: 'M08 Manager', password_hash: 'fixture', role: 'manager', status: 'active' }
    ]);
    const source = await db('quotes').first();
    expect(source).not.to.equal(undefined);
    for (const [jobId, state] of [[job, 'completed'], [pending, 'started']] as const) {
      const quoteId = randomUUID();
      const bookingId = randomUUID();
      await db('quotes').insert({ ...source, id: quoteId, customer_user_id: customer });
      await db('bookings').insert({ id: bookingId, customer_user_id: customer, initial_quote_id: quoteId, current_quote_id: quoteId, capacity_slot_id: '40000000-0000-4000-8000-000000000014', booking_status: state === 'completed' ? 'completed' : 'confirmed', payment_status: 'paid', starts_at: source.starts_at });
      await db('jobs').insert({ id: jobId, booking_id: bookingId, job_state: state, starts_at: source.starts_at, ends_at: source.starts_at, completed_at: state === 'completed' ? completed : null });
    }
  });
  after(async () => { await db.destroy(); });

  it('rejects invalid, foreign, incomplete and duplicate ratings; queues one owner alert', async () => {
    const path = `/api/v1/jobs/${job}/ratings`;
    expect((await request(app).post(path).set('Authorization', token(customer, 'customer')).send({ score: 0, comment: 'Bad clean' })).status).to.equal(400);
    expect((await request(app).post(path).set('Authorization', token(other, 'customer')).send({ score: 2, comment: 'Bad clean' })).status).to.equal(404);
    expect((await request(app).post(`/api/v1/jobs/${pending}/ratings`).set('Authorization', token(customer, 'customer')).send({ score: 2, comment: 'Bad clean' })).status).to.equal(409);
    const first = await request(app).post(path).set('Authorization', token(customer, 'customer')).send({ score: 2, comment: 'Please review the kitchen clean.' });
    expect(first.status).to.equal(201);
    expect((await request(app).post(path).set('Authorization', token(customer, 'customer')).send({ score: 2, comment: 'Repeat' })).status).to.equal(409);
    const alerts = await request(app).get('/api/v1/feedback/alerts').set('Authorization', token(owner, 'owner'));
    expect(alerts.status).to.equal(200);
    const alertRows = alerts.body.data as { id: string; feedbackId: string }[];
    expect(alertRows.filter((row) => row.feedbackId === first.body.data.id)).to.have.length(1);
    const alertId = alertRows.find((row) => row.feedbackId === first.body.data.id)!;
    await db('feedback_alerts').where({ id: alertId.id }).update({ status: 'failed', attempts: 1, last_error: 'Local adapter unavailable', last_attempt_at: new Date() });
    const failed = await request(app).get('/api/v1/feedback/alerts').set('Authorization', token(owner, 'owner'));
    const failedRows = failed.body.data as { id: string; status: string }[];
    expect(failedRows.find((row) => row.id === alertId.id)?.status).to.equal('failed');
    expect((await request(app).get('/api/v1/feedback/alerts').set('Authorization', token(manager, 'manager'))).status).to.equal(403);
  });

  it('preserves complaint text after audited manager resolution and forbids mutation', async () => {
    const result = await request(app).post(`/api/v1/jobs/${job}/complaints`).set('Authorization', token(customer, 'customer')).send({ message: 'An area needs attention.' });
    expect(result.status).to.equal(201);
    const id = result.body.data.id as string;
    expect((await request(app).patch(`/api/v1/feedback/${id}`).set('Authorization', token(manager, 'manager')).send({ message: 'Changed' })).status).to.equal(404);
    expect((await request(app).delete(`/api/v1/feedback/${id}`).set('Authorization', token(manager, 'manager'))).status).to.equal(404);
    const note = await request(app).post(`/api/v1/feedback/${id}/notes`).set('Authorization', token(manager, 'manager')).send({ kind: 'resolution', message: 'Scheduled a follow-up.' });
    expect(note.status).to.equal(201);
    const detail = await request(app).get(`/api/v1/feedback/${id}`).set('Authorization', token(customer, 'customer'));
    expect(detail.body.data.message).to.equal('An area needs attention.');
    expect(detail.body.data.notes).to.have.length(1);
    try { await db('job_feedback').where({ id }).update({ message: 'Changed' }); throw new Error('Expected append-only update rejection'); }
    catch (error: unknown) { expect((error as { code?: string }).code).to.equal('ER_SIGNAL_EXCEPTION'); }
    try { await db('job_feedback').where({ id }).delete(); throw new Error('Expected append-only delete rejection'); }
    catch (error: unknown) { expect((error as { code?: string }).code).to.equal('ER_SIGNAL_EXCEPTION'); }
    expect(await db('audit_events').where({ entity_id: note.body.data.id, action: 'feedback.resolution_added' }).first()).not.to.equal(undefined);
    expect((await request(app).get(`/api/v1/feedback/${id}`).set('Authorization', token(other, 'customer'))).status).to.equal(404);
  });

  it('enforces the inclusive local 24-hour boundary', async () => {
    const service = new FeedbackService(db, undefined, { now: () => new Date('2026-12-13T10:00:00.001Z') });
    const actor = { id: customer, email: 'm08-customer@example.test', role: 'customer' as const, status: 'active' as const };
    const fakeRequest = { headers: {}, id: 'm08-test' } as never;
    try { await service.submit(fakeRequest, actor, job, 'reclean', 'Kitchen requires another clean.'); throw new Error('Expected deadline rejection'); }
    catch (error: unknown) { expect((error as { code?: string }).code).to.equal('RECLEAN_WINDOW_CLOSED'); }
    const boundary = new FeedbackService(db, undefined, { now: () => new Date('2026-12-13T10:00:00.000Z') });
    const row = await boundary.submit(fakeRequest, actor, job, 'reclean', 'Kitchen requires another clean.');
    expect(row.kind).to.equal('reclean');
  });
});
