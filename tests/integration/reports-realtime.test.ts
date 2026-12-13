import { expect } from 'chai';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { Knex } from 'knex';
import request from 'supertest';
import { io as clientIo } from 'socket.io-client';
import { createApp } from '../../src/app.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { createDatabase, createDatabaseProbe } from '../../src/database/connection.js';
import { createLogger } from '../../src/logging/logger.js';
import { createReportsRouter } from '../../src/modules/reports/reports.routes.js';
import { accraPeriod, ReportsService } from '../../src/modules/reports/reports.service.js';
import { attachSocketServer } from '../../src/realtime/socket-server.js';
import { signToken } from '../../src/security/auth-crypto.js';
import { ReportsOutboxWorker } from '../../src/workers/reports-outbox.worker.js';

describe('M10 reports, outbox and realtime', () => {
  const env = loadEnvironment(); let db: Knex; const owner = randomUUID(), manager = randomUUID(), cleaner = randomUUID(), customer = randomUUID(); let bookingId: string;
  const token = (id: string, role: 'owner' | 'manager' | 'cleaner') => signToken({ sub: id, role, purpose: 'access' }, env.accessTokenSecret, 3600);
  before(async () => {
    db = createDatabase(env.databaseUrl);
    await db('users').insert([
      { id: owner, email: 'm10-owner@example.test', display_name: 'Owner', password_hash: 'fixture', role: 'owner', status: 'active' },
      { id: manager, email: 'm10-manager@example.test', display_name: 'Manager', password_hash: 'fixture', role: 'manager', status: 'active' },
      { id: cleaner, email: 'm10-cleaner@example.test', display_name: 'Cleaner', password_hash: 'fixture', role: 'cleaner', status: 'active' },
      { id: customer, email: 'm10-customer@example.test', display_name: 'Customer', password_hash: 'fixture', role: 'customer', status: 'active' }
    ]);
    const addressId = randomUUID(), quoteId = randomUUID(); bookingId = randomUUID();
    await db('customer_addresses').insert({ id: addressId, customer_user_id: customer, label: 'Fixture', address_line1: 'Test only', locality: 'Oyarifa', locality_normalized: 'oyarifa', region: 'Greater Accra', region_normalized: 'greater accra' });
    await db('quotes').insert({ id: quoteId, customer_user_id: customer, service_id: '40000000-0000-4000-8000-000000000010', address_id: addressId,
      price_version_id: '40000000-0000-4000-8000-000000000011', starts_at: new Date('2026-12-01T10:00:00Z'), expires_at: new Date('2026-12-01T11:00:00Z'),
      currency: 'GHS', subtotal_minor: 1000, tax_basis_points: 0, tax_minor: 0, total_minor: 1000,
      inputs_snapshot: '{}', service_snapshot: '{}', address_snapshot: '{}', pricing_snapshot: '{}', policy_snapshot: '{}' });
    await db('bookings').insert({ id: bookingId, customer_user_id: customer, initial_quote_id: quoteId, current_quote_id: quoteId,
      capacity_slot_id: '40000000-0000-4000-8000-000000000014', booking_status: 'confirmed', payment_status: 'paid', starts_at: new Date('2026-12-01T10:00:00Z') });
  });
  after(async () => { await db.destroy(); });
  it('uses Accra day boundaries and ledger events for net revenue', async () => {
    expect(accraPeriod('2026-12-01', '2026-12-01').toExclusive.toISOString()).to.equal('2026-12-02T00:00:00.000Z');
    const service = new ReportsService(db); const period = accraPeriod('2026-12-01', '2026-12-01');
    const before = await service.ownerDashboard(period);
    await db('payment_history').insert([
      { id: randomUUID(), booking_id: bookingId, event: 'payment.settled', amount_minor: 1000, currency: 'GHS', created_at: new Date('2026-12-01T00:00:00.000Z') },
      { id: randomUUID(), booking_id: bookingId, event: 'refund.completed', amount_minor: 250, currency: 'GHS', created_at: new Date('2026-12-01T23:59:59.000Z') },
      { id: randomUUID(), booking_id: bookingId, event: 'payment.settled', amount_minor: 9000, currency: 'GHS', created_at: new Date('2026-12-02T00:00:00.000Z') }
    ]);
    const result = await service.ownerDashboard(period);
    expect(result.grossReceiptsMinor - before.grossReceiptsMinor).to.equal(1000);
    expect(result.refundsMinor - before.refundsMinor).to.equal(250);
    expect(result.netRevenueMinor - before.netRevenueMinor).to.equal(750);
  });
  it('restricts financial API fields and queues a PDF for the owner', async () => {
    const app = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createReportsRouter(db, env) });
    const url = '/api/v1/owner/dashboard?from=2026-12-01&to=2026-12-01';
    expect((await request(app).get(url).set('Authorization', `Bearer ${token(manager, 'manager')}`)).status).to.equal(403);
    expect((await request(app).get(url).set('Authorization', `Bearer ${token(cleaner, 'cleaner')}`)).status).to.equal(403);
    const operations = await request(app).get('/api/v1/manager/operations?from=2026-12-01&to=2026-12-01').set('Authorization', `Bearer ${token(manager, 'manager')}`);
    expect(operations.status).to.equal(200); expect(JSON.stringify(operations.body)).not.to.include('grossReceiptsMinor');
    const report = await request(app).post('/api/v1/owner/reports').set('Authorization', `Bearer ${token(owner, 'owner')}`).send({ periodStart: '2026-12-01', periodEnd: '2026-12-01', format: 'pdf' });
    expect(report.status).to.equal(202);
    expect(await db('report_requests').where('id', report.body.data.id as string)).to.have.length(1);
    expect(await new ReportsOutboxWorker(db).processReports()).to.be.greaterThan(0);
    const document = await request(app).get(`/api/v1/owner/reports/${report.body.data.id as string}/document`).set('Authorization', `Bearer ${token(owner, 'owner')}`);
    expect(document.status).to.equal(200); expect(document.headers['content-type']).to.include('application/pdf');
    expect((await request(app).get('/api/v1/owner/exports/bookings?from=2026-12-01&to=2026-12-01&pageSize=1').set('Authorization', `Bearer ${token(owner, 'owner')}`)).status).to.equal(200);
  });
  it('retries failed outbox delivery and suppresses duplicate weekly summaries', async () => {
    let calls = 0;
    const worker = new ReportsOutboxWorker(db, { async deliver(input) { if (input.recipientUserId === owner && input.event === 'weekly.summary') { calls++; if (calls === 1) throw new Error('offline'); } } });
    expect(await worker.queueWeeklySummary(new Date('2026-12-07T12:00:00Z'))).to.be.greaterThan(0);
    expect(await worker.queueWeeklySummary(new Date('2026-12-07T12:00:00Z'))).to.equal(0);
    const app = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createReportsRouter(db, env) });
    const weekly = await request(app).get('/api/v1/owner/weekly-summaries').set('Authorization', `Bearer ${token(owner, 'owner')}`);
    expect(weekly.status).to.equal(200); expect(weekly.body.data[0].summary).to.have.property('netRevenueMinor');
    expect((await request(app).get('/api/v1/owner/weekly-summaries').set('Authorization', `Bearer ${token(manager, 'manager')}`)).status).to.equal(403);
    await worker.processOutbox(1000);
    const pending = await db('delivery_outbox').where({ recipient_user_id: owner, event_type: 'weekly.summary' }).first();
    expect(pending.status).to.equal('pending'); expect(pending.attempts as number).to.equal(1);
    expect((await db('bookings').where('id', bookingId).first()).booking_status).to.equal('confirmed');
    await db('delivery_outbox').where('id', pending.id as string).update({ next_attempt_at: new Date(0) });
    await worker.processOutbox(1000);
    expect((await db('delivery_outbox').where('id', pending.id as string).first()).status).to.equal('delivered');
  });
  it('purges only expired report artifacts and records one audit event', async () => {
    const old = new Date('2025-01-01T00:00:00Z');
    const recent = new Date('2026-12-01T00:00:00Z');
    const oldReport = randomUUID(), recentReport = randomUUID(), oldSummary = randomUUID(), recentSummary = randomUUID();
    await db('report_requests').insert([oldReport, recentReport].map((id, i) => ({ id, owner_user_id: owner, period_start: old, period_end: recent, format: 'pdf', status: 'completed', created_at: i === 0 ? old : recent })));
    await db('delivery_outbox').insert([oldSummary, recentSummary].map((id, i) => ({ id, event_type: 'weekly.summary', aggregate_type: 'user', aggregate_id: owner, recipient_user_id: owner, dedupe_key: `retention:${id}`, payload_json: '{}', created_at: i === 0 ? old : recent })));
    const before = await db('audit_events').where({ action: 'retention.purged' }).count<{ count: number | string }[]>({ count: '*' }).first();
    const worker = new ReportsOutboxWorker(db);
    expect(await worker.enforceRetention(new Date('2026-12-13T00:00:00Z'))).to.deep.equal({ reports: 1, summaries: 1 });
    expect(await db('report_requests').whereIn('id', [oldReport, recentReport]).pluck('id')).to.deep.equal([recentReport]);
    expect(await db('delivery_outbox').whereIn('id', [oldSummary, recentSummary]).pluck('id')).to.deep.equal([recentSummary]);
    expect(await worker.enforceRetention(new Date('2026-12-13T00:00:00Z'))).to.deep.equal({ reports: 0, summaries: 0 });
    const after = await db('audit_events').where({ action: 'retention.purged' }).count<{ count: number | string }[]>({ count: '*' }).first();
    expect(Number(after?.count ?? 0) - Number(before?.count ?? 0)).to.equal(1);
  });
  it('authenticates Socket.IO and disconnects revoked owner before event delivery', async () => {
    const http = createServer(); const realtime = attachSocketServer(http, db, env);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const address = http.address(); if (!address || typeof address === 'string') throw new Error('No port');
    const url = `http://127.0.0.1:${address.port}`;
    const connect = (authToken: string) => clientIo(url, { transports: ['websocket'], auth: { token: authToken }, reconnection: false });
    const managerSocket = connect(token(manager, 'manager'));
    await new Promise<void>((resolve, reject) => { managerSocket.once('connect', resolve); managerSocket.once('connect_error', reject); });
    const ownerSocket = connect(token(owner, 'owner'));
    await new Promise<void>((resolve, reject) => { ownerSocket.once('connect', resolve); ownerSocket.once('connect_error', reject); });
    let managerEvents = 0; let ownerEvents = 0;
    managerSocket.on('notification', () => managerEvents++); ownerSocket.on('notification', () => ownerEvents++);
    await realtime.publish(owner, 'payment.settled', { bookingId: randomUUID() });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(ownerEvents).to.equal(1); expect(managerEvents).to.equal(0);
    await db('users').where('id', owner).update({ status: 'disabled' });
    await realtime.publish(owner, 'payment.settled', { bookingId: randomUUID() });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(ownerEvents).to.equal(1);
    const expired = connect(signToken({ sub: owner, role: 'owner', purpose: 'access' }, env.accessTokenSecret, -1));
    await new Promise<void>((resolve) => { expired.once('connect_error', () => resolve()); });
    expect(expired.connected).to.equal(false); expired.disconnect();
    await db('users').where('id', owner).update({ status: 'active', role: 'manager' });
    const stale = connect(token(owner, 'owner'));
    await new Promise<void>((resolve) => { stale.once('connect_error', () => resolve()); });
    expect(stale.connected).to.equal(false); stale.disconnect();
    const reconnected = connect(token(owner, 'manager'));
    await new Promise<void>((resolve, reject) => { reconnected.once('connect', resolve); reconnected.once('connect_error', reject); });
    let reconnectEvents = 0; reconnected.on('notification', () => reconnectEvents++);
    await realtime.publish(owner, 'payment.settled', { bookingId: randomUUID() });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reconnectEvents).to.equal(0); reconnected.disconnect();
    managerSocket.disconnect(); ownerSocket.disconnect(); await realtime.close();
  });
});
