import { expect } from 'chai';
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { createDatabase, createDatabaseProbe } from '../../src/database/connection.js';
import { createLogger } from '../../src/logging/logger.js';
import { createCustomerRouter } from '../../src/modules/customer-self-service/customer.routes.js';
import { signToken } from '../../src/security/auth-crypto.js';
import { CustomerEmailWorker, type EmailAdapter } from '../../src/workers/customer-email.worker.js';

describe('M12 customer self service', () => {
  const env = loadEnvironment();
  const owner = randomUUID();
  const other = randomUUID();
  const address = randomUUID();
  let db: Knex;
  let app: ReturnType<typeof createApp>;
  const auth = (userId: string) => `Bearer ${signToken({ sub: userId, role: 'customer', purpose: 'access' }, env.accessTokenSecret, 3600)}`;

  before(async () => {
    db = createDatabase(env.databaseUrl);
    app = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createCustomerRouter(db, env) });
    await db('users').insert([
      { id: owner, email: `m12-${owner}@example.test`, display_name: 'M12 Customer', password_hash: 'fixture', role: 'customer', status: 'active' },
      { id: other, email: `m12-${other}@example.test`, display_name: 'M12 Other', password_hash: 'fixture', role: 'customer', status: 'active' }
    ]);
    await db('customer_addresses').insert({ id: address, customer_user_id: owner, label: 'Home', address_line1: '12 Test Street', locality: 'Oyarifa', locality_normalized: 'oyarifa', region: 'Greater Accra', region_normalized: 'greater accra' });
  });
  after(async () => { await db?.destroy(); });

  it('updates only the owner profile and audits the change', async () => {
    expect((await request(app).patch('/api/v1/auth/me').send({ displayName: 'Changed' })).status).to.equal(401);
    expect((await request(app).patch('/api/v1/auth/me').set('Authorization', auth(owner)).send({ role: 'owner' })).status).to.equal(400);
    const result = await request(app).patch('/api/v1/auth/me').set('Authorization', auth(owner)).send({ displayName: 'Changed Customer' });
    expect(result.status).to.equal(200);
    expect(result.body.user.displayName).to.equal('Changed Customer');
    expect(await db('audit_events').where({ action: 'customer.profile_updated', entity_id: owner }).first()).not.to.equal(undefined);
  });

  it('edits and soft deletes an owned address, concealing foreign addresses', async () => {
    const path = `/api/v1/addresses/${address}`;
    expect((await request(app).patch(path).set('Authorization', auth(other)).send({ label: 'Wrong' })).status).to.equal(404);
    expect((await request(app).delete(path).set('Authorization', auth(other))).status).to.equal(404);
    expect((await request(app).patch(path).set('Authorization', auth(owner)).send({ unknown: 'field' })).status).to.equal(400);
    const changed = await request(app).patch(path).set('Authorization', auth(owner)).send({ label: 'Office', locality: 'Accra' });
    expect(changed.status).to.equal(200);
    expect(changed.body.data.label).to.equal('Office');
    expect((await db('customer_addresses').where({ id: address }).first()).locality_normalized).to.equal('accra');
    expect((await request(app).delete(path).set('Authorization', auth(owner))).status).to.equal(204);
    expect((await request(app).patch(path).set('Authorization', auth(owner)).send({ label: 'Again' })).status).to.equal(404);
    expect((await db('customer_addresses').where({ id: address }).first()).deleted_at).not.to.equal(null);
  });

  it('lists only the customer notifications and validates date ranges', async () => {
    await db('customer_notifications').insert([{ id: randomUUID(), customer_user_id: owner, event_type: 'booking.created', title: 'Booking created', body: 'Awaiting payment.' }, { id: randomUUID(), customer_user_id: other, event_type: 'booking.created', title: 'Other', body: 'Other booking.' }]);
    const result = await request(app).get('/api/v1/notifications').set('Authorization', auth(owner));
    expect(result.status).to.equal(200);
    expect(result.body.data).to.have.length(1);
    expect(result.body.data[0].title).to.equal('Booking created');
    expect((await request(app).get('/api/v1/appointments/availability').set('Authorization', auth(owner)).query({ serviceId: randomUUID(), addressId: address, from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' })).status).to.equal(400);
  });

  it('stores a contact submission without sending external messages', async () => {
    const result = await request(app).post('/api/v1/contact').send({ name: 'Manual Customer', email: 'manual@example.test', subject: 'Service question', message: 'Please tell me about your service.' });
    expect(result.status).to.equal(202);
    expect((await db('contact_submissions').where({ id: result.body.data.id }).first()).status).to.equal('received');
  });

  it('returns only usable capacity for an owned in-zone address', async () => {
    const eligibleAddress = randomUUID();
    await db('customer_addresses').insert({ id: eligibleAddress, customer_user_id: owner, label: 'Oyarifa', address_line1: '12 Test Street', locality: 'Oyarifa', locality_normalized: 'oyarifa', region: 'Greater Accra', region_normalized: 'greater accra' });
    const path = '/api/v1/appointments/availability';
    const query = { serviceId: '40000000-0000-4000-8000-000000000010', addressId: eligibleAddress, from: '2099-01-01T00:00:00.000Z', to: '2099-01-03T00:00:00.000Z' };
    expect((await request(app).get(path).set('Authorization', auth(other)).query(query)).status).to.equal(404);
    const visible = await request(app).get(path).set('Authorization', auth(owner)).query(query);
    expect(visible.status).to.equal(200);
    expect(visible.body.data).to.have.length(1);
    expect(visible.body.data[0].capacityRemaining).to.equal(2);
    await db('capacity_slots').where({ id: '40000000-0000-4000-8000-000000000014' }).update({ capacity_reserved: 2 });
    const full = await request(app).get(path).set('Authorization', auth(owner)).query(query);
    expect(full.status).to.equal(200);
    expect(full.body.data).to.have.length(0);
    await db('capacity_slots').where({ id: '40000000-0000-4000-8000-000000000014' }).update({ capacity_reserved: 0 });
  });

  it('retries queued email through a fake adapter and marks delivery', async () => {
    const contactId = randomUUID();
    const emailId = randomUUID();
    await db('contact_submissions').insert({ id: contactId, name: 'Fixture', email: 'fixture@example.test', subject: 'Question', message: 'Please contact me about a booking.' });
    await db('customer_email_outbox').insert({ id: emailId, kind: 'contact_submission', contact_submission_id: contactId });
    const sent: { id: string; to: string; subject: string; text: string }[] = [];
    let fail = true;
    const adapter: EmailAdapter = { async send(input) { if (fail) throw new Error('Dependency unavailable'); sent.push(input); } };
    const worker = new CustomerEmailWorker(db, adapter, 'support@example.test');
    expect(await worker.process()).to.be.greaterThan(0);
    expect((await db('customer_email_outbox').where({ id: emailId }).first()).status).to.equal('pending');
    fail = false;
    await db('customer_email_outbox').where({ id: emailId }).update({ next_attempt_at: new Date(0) });
    expect(await worker.process()).to.be.greaterThan(0);
    expect(sent).to.have.length(1);
    expect(sent[0]?.to).to.equal('support@example.test');
    expect((await db('contact_submissions').where({ id: contactId }).first()).status).to.equal('delivered');
  });
});
