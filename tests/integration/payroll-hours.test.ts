import { expect } from 'chai';
import request from 'supertest';
import type { Knex } from 'knex';
import { createApp } from '../../src/app.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { createDatabase, createDatabaseProbe } from '../../src/database/connection.js';
import { createLogger } from '../../src/logging/logger.js';
import { createHoursRouter } from '../../src/modules/payroll/hours.routes.js';
import { signToken } from '../../src/security/auth-crypto.js';

describe('M07 payroll export SQL and permissions', () => {
  const environment = loadEnvironment(); const managerId = '77000000-0000-4000-8000-000000000001'; const customerId = '77000000-0000-4000-8000-000000000002'; const cleanerId = '77000000-0000-4000-8000-000000000003';
  let db: Knex;
  const token = (id: string, role: 'manager' | 'customer') => signToken({ sub: id, role, purpose: 'access' }, environment.accessTokenSecret, 3600);
  before(async () => {
    db = createDatabase(environment.databaseUrl);
    await db('users').insert([{ id: managerId, email: 'm07-manager@example.test', display_name: 'M07 Manager', password_hash: 'fixture', role: 'manager', status: 'active' }, { id: customerId, email: 'm07-customer@example.test', display_name: 'M07 Customer', password_hash: 'fixture', role: 'customer', status: 'active' }, { id: cleanerId, email: 'm07-cleaner@example.test', display_name: 'M07 Cleaner', password_hash: 'fixture', role: 'cleaner', status: 'active' }]);
  });
  after(async () => { await db.destroy(); });
  it('denies customer review and export, validates period, and audits a CSV export', async () => {
    const app = createApp({ environment, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createHoursRouter(db, environment) });
    const path = '/api/v1/payroll/hours/export?from=2026-12-09&to=2026-12-10&format=csv';
    expect((await request(app).get(path).set('Authorization', `Bearer ${token(customerId, 'customer')}`)).status).to.equal(403);
    expect((await request(app).get('/api/v1/attendance/reviews?from=2026-12-09&to=2026-12-10').set('Authorization', `Bearer ${token(customerId, 'customer')}`)).status).to.equal(403);
    expect((await request(app).get('/api/v1/attendance/reviews?from=2026-12-10&to=2026-12-09').set('Authorization', `Bearer ${token(managerId, 'manager')}`)).status).to.equal(400);
    const unknownCleanerPath = `${path}&cleanerId=00000000-0000-4000-8000-000000000000`;
    const unknownCleaner = await request(app).get(unknownCleanerPath).set('Authorization', `Bearer ${token(managerId, 'manager')}`);
    expect(unknownCleaner.status).to.equal(404);
    expect(unknownCleaner.body.error.code).to.equal('CLEANER_NOT_FOUND');
    const filtered = await request(app).get(`${path}&cleanerId=${cleanerId}`).set('Authorization', `Bearer ${token(managerId, 'manager')}`);
    expect(filtered.status).to.equal(200);
    expect(filtered.headers['x-export-id']).to.be.a('string');
    const response = await request(app).get(path).set('Authorization', `Bearer ${token(managerId, 'manager')}`);
    expect(response.status).to.equal(200); expect(response.headers['content-type']).to.include('text/csv');
    const exportId = response.headers['x-export-id'] as string;
    expect(await db('payroll_exports').where({ id: exportId, actor_user_id: managerId }).first()).not.to.equal(undefined);
    expect(await db('audit_events').where({ entity_id: exportId, action: 'payroll.hours_exported' }).first()).not.to.equal(undefined);
    const xlsx = await request(app).get(path.replace('format=csv', 'format=xlsx')).set('Authorization', `Bearer ${token(managerId, 'manager')}`);
    expect(xlsx.status).to.equal(200); expect(xlsx.headers['content-type']).to.include('spreadsheetml.sheet');
  });
  it('appends a manager correction and audit while preserving the original event', async () => {
    const original = await db<{ id: string; received_at: Date }>('attendance_events').first();
    expect(original).not.to.equal(undefined);
    const app = createApp({ environment, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createHoursRouter(db, environment) });
    const path = `/api/v1/attendance/${original!.id}/hour-corrections`;
    const body = { correctedAt: '2026-12-10T09:30:00.000Z', reason: 'Fixture corrected from supervisor timesheet' };
    expect((await request(app).post(path).set('Authorization', `Bearer ${token(customerId, 'customer')}`).send(body)).status).to.equal(403);
    const response = await request(app).post(path).set('Authorization', `Bearer ${token(managerId, 'manager')}`).send(body);
    expect(response.status).to.equal(201);
    expect((await request(app).post(path).set('Authorization', `Bearer ${token(managerId, 'manager')}`).send(body)).status).to.equal(409);
    const persisted = await db<{ received_at: Date }>('attendance_events').where('id', original!.id).first();
    expect(new Date(persisted!.received_at).getTime()).to.equal(new Date(original!.received_at).getTime());
    expect(await db('audit_events').where({ entity_id: response.body.data.id, action: 'attendance.hours_corrected' }).first()).not.to.equal(undefined);
  });
});
