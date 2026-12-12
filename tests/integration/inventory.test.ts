import { expect } from 'chai';
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { createDatabase, createDatabaseProbe } from '../../src/database/connection.js';
import { createLogger } from '../../src/logging/logger.js';
import { createInventoryRouter } from '../../src/modules/inventory/inventory.routes.js';
import { signToken } from '../../src/security/auth-crypto.js';

describe('M09 inventory and equipment on SQL', () => {
  const env = loadEnvironment(); let db: Knex; let app: ReturnType<typeof createApp>;
  const owner = randomUUID(), manager = randomUUID(), cleaner = randomUUID(), other = randomUUID();
  const token = (id: string, role: 'owner' | 'manager' | 'cleaner') => `Bearer ${signToken({ sub: id, role, purpose: 'access' }, env.accessTokenSecret, 3600)}`;
  const call = (role: 'owner' | 'manager' | 'cleaner', id: string) => ({ post: (path: string) => request(app).post(path).set('Authorization', token(id, role)), get: (path: string) => request(app).get(path).set('Authorization', token(id, role)) });
  let itemId: string; let equipmentId: string; let jobId: string;
  before(async () => {
    db = createDatabase(env.databaseUrl); app = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createInventoryRouter(db, env) });
    await db('users').insert([
      { id: owner, email: 'm09-owner@example.test', display_name: 'Owner', password_hash: 'fixture', role: 'owner', status: 'active' },
      { id: manager, email: 'm09-manager@example.test', display_name: 'Manager', password_hash: 'fixture', role: 'manager', status: 'active' },
      { id: cleaner, email: 'm09-cleaner@example.test', display_name: 'Cleaner', password_hash: 'fixture', role: 'cleaner', status: 'active' },
      { id: other, email: 'm09-other@example.test', display_name: 'Other', password_hash: 'fixture', role: 'cleaner', status: 'active' }
    ]);
    const source = await db('quotes').first(); expect(source).not.to.equal(undefined);
    const customer = await db('users').where({ role: 'customer' }).first(); expect(customer).not.to.equal(undefined);
    const quoteId = randomUUID(), bookingId = randomUUID(); jobId = randomUUID();
    await db('quotes').insert({ ...source, id: quoteId, customer_user_id: customer.id });
    await db('bookings').insert({ id: bookingId, customer_user_id: customer.id, initial_quote_id: quoteId, current_quote_id: quoteId, capacity_slot_id: '40000000-0000-4000-8000-000000000014', booking_status: 'confirmed', payment_status: 'paid', starts_at: source.starts_at });
    await db('jobs').insert({ id: jobId, booking_id: bookingId, job_state: 'started', starts_at: source.starts_at, ends_at: source.starts_at });
    await db('job_assignments').insert({ id: randomUUID(), job_id: jobId, cleaner_user_id: cleaner, assigned_by: manager, assigned_at: new Date() });
  });
  after(async () => { await db.destroy(); });
  it('creates a unit-specific item and rejects invalid quantity, unit and adjustment role', async () => {
    const item = await call('manager', manager).post('/api/v1/inventory/items').send({ name: 'Floor soap', unit: 'litre', lowStockThreshold: '0.50', unusualUseThreshold: '0.75' });
    expect(item.status).to.equal(201); itemId = item.body.data.id as string;
    expect((await call('manager', manager).post('/api/v1/inventory/adjustments').set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '1.00', unit: 'litre', direction: 'increase', reason: 'Counted stock' })).status).to.equal(403);
    expect((await call('manager', manager).post('/api/v1/inventory/receipts').set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '-1', unit: 'litre', reason: 'Restock' })).status).to.equal(400);
    expect((await call('manager', manager).post('/api/v1/inventory/receipts').set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '1.00', unit: 'piece', reason: 'Restock' })).status).to.equal(400);
  });
  it('serializes concurrent use, deduplicates keys, rolls back failures and resolves low stock', async () => {
    const receiptKey = randomUUID(); const receipt = { itemId, quantity: '1.00', unit: 'litre', reason: 'Initial stock' };
    expect((await call('manager', manager).post('/api/v1/inventory/receipts').set('Idempotency-Key', receiptKey).send(receipt)).status).to.equal(201);
    expect((await call('manager', manager).post('/api/v1/inventory/receipts').set('Idempotency-Key', receiptKey).send(receipt)).status).to.equal(200);
    const usage = { itemId, quantity: '0.75', unit: 'litre' };
    const results = await Promise.all([randomUUID(), randomUUID()].map(key => call('cleaner', cleaner).post(`/api/v1/jobs/${jobId}/supply-usage`).set('Idempotency-Key', key).send(usage)));
    expect(results.map(result => result.status).sort()).to.deep.equal([201, 409]);
    expect((await call('manager', manager).get(`/api/v1/inventory/items/${itemId}/balance`)).body.data.quantity).to.equal('0.250');
    expect(await db('stock_alerts').where({ item_id: itemId, kind: 'low_stock' }).whereNull('resolved_at')).to.have.length(1);
    expect((await call('cleaner', other).post(`/api/v1/jobs/${jobId}/supply-usage`).set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '0.1', unit: 'litre' })).status).to.equal(404);
    const auditBefore = await db('audit_events').where({ action: 'inventory.usage' }).count({ count: '*' }).first();
    expect((await call('cleaner', cleaner).post(`/api/v1/jobs/${jobId}/supply-usage`).set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '1.00', unit: 'litre' })).status).to.equal(409);
    const auditAfter = await db('audit_events').where({ action: 'inventory.usage' }).count({ count: '*' }).first(); expect(auditAfter?.count).to.equal(auditBefore?.count);
    expect((await call('manager', manager).post('/api/v1/inventory/receipts').set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '1.00', unit: 'litre', reason: 'Replenished' })).status).to.equal(201);
    expect(await db('stock_alerts').where({ item_id: itemId, kind: 'low_stock' }).whereNotNull('resolved_at')).to.have.length(1);
    const compare = await call('manager', manager).get('/api/v1/inventory/consumption-comparison'); expect(compare.status).to.equal(200);
    const row = (compare.body.data as { itemId: string; unit: string; totalQuantity: string; bedroomCount: string; jobCount: number }[]).find(value => value.itemId === itemId);
    expect(row).to.include({ unit: 'litre', totalQuantity: '0.750', jobCount: 1 });
    expect(row?.bedroomCount).to.equal('2');
  });
  it('permits only owner corrections and reverses without rewriting original movements', async () => {
    const correction = await call('owner', owner).post('/api/v1/inventory/adjustments').set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '0.10', unit: 'litre', direction: 'decrease', reason: 'Physical count' });
    expect(correction.status).to.equal(201);
    const reversal = await call('owner', owner).post('/api/v1/inventory/reversals').set('Idempotency-Key', randomUUID()).send({ itemId, movementId: correction.body.data.id, quantity: '0.10', unit: 'litre', reason: 'Count corrected' });
    expect(reversal.status).to.equal(201);
    expect((await call('owner', owner).post('/api/v1/inventory/reversals').set('Idempotency-Key', randomUUID()).send({ itemId, movementId: correction.body.data.id, quantity: '0.10', unit: 'litre', reason: 'Repeat' })).status).to.equal(409);
    const original = await db('stock_movements').where({ id: correction.body.data.id }).first(); expect(original.quantity_delta).to.equal('-0.100');
    expect((await call('manager', manager).get(`/api/v1/inventory/items/${itemId}/balance`)).body.data.quantity).to.equal('1.250');
    try { await db('stock_movements').where({ id: correction.body.data.id }).update({ reason: 'Tampered' }); throw new Error('Expected append-only update rejection'); }
    catch (error: unknown) { expect((error as { code?: string }).code).to.equal('ER_SIGNAL_EXCEPTION'); }
  });
  it('deduplicates unusual-use alerts for the same job and item', async () => {
    const use = { itemId, quantity: '0.80', unit: 'litre' };
    expect((await call('cleaner', cleaner).post(`/api/v1/jobs/${jobId}/supply-usage`).set('Idempotency-Key', randomUUID()).send(use)).status).to.equal(201);
    expect(await db('stock_alerts').where({ item_id: itemId, kind: 'unusual_use', job_id: jobId })).to.have.length(1);
    expect((await call('manager', manager).post('/api/v1/inventory/receipts').set('Idempotency-Key', randomUUID()).send({ itemId, quantity: '1.00', unit: 'litre', reason: 'Restocked' })).status).to.equal(201);
    expect((await call('cleaner', cleaner).post(`/api/v1/jobs/${jobId}/supply-usage`).set('Idempotency-Key', randomUUID()).send(use)).status).to.equal(201);
    expect(await db('stock_alerts').where({ item_id: itemId, kind: 'unusual_use', job_id: jobId })).to.have.length(1);
  });
  it('prevents conflicting assignment and restricts issue reports to the assigned cleaner', async () => {
    const equipment = await call('manager', manager).post('/api/v1/equipment').send({ name: 'Vacuum', assetTag: `M09-${randomUUID()}` }); expect(equipment.status).to.equal(201); equipmentId = equipment.body.data.id as string;
    const path = `/api/v1/equipment/${equipmentId}`;
    expect((await call('manager', manager).post(`${path}/assignments`).send({ cleanerUserId: cleaner, jobId })).status).to.equal(201);
    expect((await call('manager', manager).post(`${path}/assignments`).send({ cleanerUserId: other })).status).to.equal(409);
    expect((await call('cleaner', other).post(`${path}/issue-reports`).send({ type: 'damaged', description: 'Handle needs repair.' })).status).to.equal(404);
    expect((await call('cleaner', cleaner).post(`${path}/issue-reports`).send({ type: 'damaged', description: 'Handle needs repair.' })).status).to.equal(201);
    expect((await call('manager', manager).post(`${path}/return`).send({})).status).to.equal(200);
    const concurrent = await Promise.all([cleaner, other].map(cleanerUserId => call('manager', manager).post(`${path}/assignments`).send({ cleanerUserId })));
    expect(concurrent.map(result => result.status).sort()).to.deep.equal([201, 409]);
  });
});
