import { createHmac, randomUUID } from 'node:crypto';
import { expect } from 'chai';
import type { Knex } from 'knex';
import request from 'supertest';

import { createApp } from '../../src/app.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { createDatabase, createDatabaseProbe } from '../../src/database/connection.js';
import { M03_POSTMAN_SERVICE_ID } from '../../src/database/fixtures/m03-postman-fixtures.js';
import { createLogger } from '../../src/logging/logger.js';
import { FakePaymentProvider, PaystackProvider } from '../../src/modules/payments/payment-provider.js';
import { createPaymentsRouter } from '../../src/modules/payments/payments.routes.js';
import { PaymentsService } from '../../src/modules/payments/payments.service.js';
import { signToken } from '../../src/security/auth-crypto.js';

describe('M05 payment and approval integration', () => {
  const env = loadEnvironment();
  const customerId = '75000000-0000-4000-8000-000000000001';
  const managerId = '75000000-0000-4000-8000-000000000002';
  const ownerId = '75000000-0000-4000-8000-000000000006';
  const bookingId = '75000000-0000-4000-8000-000000000003';
  const quoteId = '75000000-0000-4000-8000-000000000004';
  const slotId = '75000000-0000-4000-8000-000000000005';
  let db: Knex;
  let app: ReturnType<typeof createApp>;
  let provider: FakePaymentProvider;
  let attemptId: string;
  let reference: string;
  const token = (id: string, role: 'customer' | 'manager' | 'owner') => `Bearer ${signToken({ sub: id, role, purpose: 'access' }, env.accessTokenSecret, 3600)}`;
  const customerToken = token(customerId, 'customer');
  const managerToken = token(managerId, 'manager');
  const ownerToken = token(ownerId, 'owner');
  const webhook = (body: object, signatureValid = true) => {
    const raw = JSON.stringify(body);
    const signature = createHmac('sha512', signatureValid ? env.accessTokenSecret : 'bad-secret').update(raw).digest('hex');
    return request(app).post('/api/v1/payments/webhooks/fake').set('Content-Type', 'application/json').set('x-fake-signature', signature).serialize((value) => String(value)).send(raw);
  };
  async function clonePendingBooking(day: string): Promise<string> {
    const nextSlot = randomUUID();
    const nextQuote = randomUUID();
    const nextBooking = randomUUID();
    const slot = await db('capacity_slots').where({ id: slotId }).first();
    const quote = await db('quotes').where({ id: quoteId }).first();
    await db('capacity_slots').insert({ ...slot, id: nextSlot, starts_at: new Date(`${day}T09:00:00Z`), ends_at: new Date(`${day}T11:00:00Z`) });
    await db('quotes').insert({ ...quote, id: nextQuote, starts_at: new Date(`${day}T09:00:00Z`), expires_at: new Date(`${day}T08:00:00Z`) });
    await db('bookings').insert({ id: nextBooking, customer_user_id: customerId, initial_quote_id: nextQuote, current_quote_id: nextQuote,
      capacity_slot_id: nextSlot, booking_status: 'pending_payment', payment_status: 'pending', reservation_expires_at: new Date(`${day}T08:00:00Z`), starts_at: new Date(`${day}T09:00:00Z`) });
    await db('capacity_reservations').insert({ id: randomUUID(), booking_id: nextBooking, capacity_slot_id: nextSlot, state: 'held', expires_at: new Date(`${day}T08:00:00Z`) });
    await db('jobs').insert({ id: randomUUID(), booking_id: nextBooking, job_state: 'awaiting_payment', starts_at: new Date(`${day}T09:00:00Z`), ends_at: new Date(`${day}T11:00:00Z`) });
    return nextBooking;
  }

  before(async () => {
    db = createDatabase(env.databaseUrl);
    await db('users').insert([
      { id: customerId, email: 'm05-customer@example.test', display_name: 'M05 Customer', password_hash: 'unused', role: 'customer', status: 'active' },
      { id: managerId, email: 'm05-manager@example.test', display_name: 'M05 Manager', password_hash: 'unused', role: 'manager', status: 'active' },
      { id: ownerId, email: 'm05-owner@example.test', display_name: 'M05 Owner', password_hash: 'unused', role: 'owner', status: 'active' }
    ]);
    const addressId = randomUUID();
    await db('customer_addresses').insert({ id: addressId, customer_user_id: customerId, label: 'M05 Test', address_line1: '1 Test Road', locality: 'Oyarifa', locality_normalized: 'oyarifa', region: 'Greater Accra', region_normalized: 'greater accra' });
    await db('capacity_slots').insert({ id: slotId, service_id: M03_POSTMAN_SERVICE_ID, starts_at: new Date('2101-03-01T09:00:00Z'), ends_at: new Date('2101-03-01T11:00:00Z'), capacity_total: 1, capacity_reserved: 1, status: 'active', development_only: true, created_by: ownerId });
    await db('quotes').insert({ id: quoteId, customer_user_id: customerId, service_id: M03_POSTMAN_SERVICE_ID, address_id: addressId,
      price_version_id: '40000000-0000-4000-8000-000000000011', starts_at: new Date('2101-03-01T09:00:00Z'), expires_at: new Date('2101-03-01T08:00:00Z'),
      currency: 'GHS', subtotal_minor: 55000, tax_basis_points: 0, tax_minor: 0, total_minor: 55000,
      inputs_snapshot: '{}', service_snapshot: '{}', address_snapshot: '{}', pricing_snapshot: '{}', policy_snapshot: '{}' });
    await db('bookings').insert({ id: bookingId, customer_user_id: customerId, initial_quote_id: quoteId, current_quote_id: quoteId,
      capacity_slot_id: slotId, booking_status: 'pending_payment', payment_status: 'pending', reservation_expires_at: new Date('2101-03-01T08:00:00Z'), starts_at: new Date('2101-03-01T09:00:00Z') });
    await db('capacity_reservations').insert({ id: randomUUID(), booking_id: bookingId, capacity_slot_id: slotId, state: 'held', expires_at: new Date('2101-03-01T08:00:00Z') });
    await db('jobs').insert({ id: randomUUID(), booking_id: bookingId, job_state: 'awaiting_payment', starts_at: new Date('2101-03-01T09:00:00Z'), ends_at: new Date('2101-03-01T11:00:00Z') });
    provider = new FakePaymentProvider(env.accessTokenSecret);
    app = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createPaymentsRouter(db, env, { provider }) });
  });
  after(async () => db.destroy());

  it('requires ownership and idempotency; redirect never settles payment', async () => {
    const productionEnvironment = { ...env, nodeEnv: 'production' as const, corsOrigins: ['https://approved.example'], paymentsProductionEnabled: true };
    const productionApp = createApp({ environment: productionEnvironment, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db),
      apiRouter: createPaymentsRouter(db, productionEnvironment, { provider }) });
    const unapprovedReturn = await request(productionApp).post(`/api/v1/bookings/${bookingId}/payment-attempts`).set('Authorization', customerToken)
      .set('Idempotency-Key', 'm05-return-origin-001').send({ method: 'momo', returnUrl: 'https://other.example/return' });
    expect(unapprovedReturn.status).to.equal(400);
    const missing = await request(app).post(`/api/v1/bookings/${bookingId}/payment-attempts`).set('Authorization', customerToken).send({ method: 'momo', returnUrl: 'https://example.test/return' });
    expect(missing.status).to.equal(400);
    const created = await request(app).post(`/api/v1/bookings/${bookingId}/payment-attempts`).set('Authorization', customerToken).set('Idempotency-Key', 'm05-attempt-0001').send({ method: 'momo', returnUrl: 'https://example.test/return' });
    expect(created.status).to.equal(201);
    attemptId = created.body.data.id;
    expect(created.body.data.checkoutUrl).to.include('example.test/checkout');
    const row = await db<{ reference: string }>('payment_attempts').where('id', attemptId).first();
    reference = row!.reference;
    const replay = await request(app).post(`/api/v1/bookings/${bookingId}/payment-attempts`).set('Authorization', customerToken).set('Idempotency-Key', 'm05-attempt-0001').send({ method: 'momo', returnUrl: 'https://example.test/return' });
    expect(replay.body.data.id).to.equal(attemptId);
    const booking = await db<{ payment_status: string }>('bookings').where('id', bookingId).first();
    expect(booking!.payment_status).to.equal('pending');
  });

  it('accepts a configured local frontend return URL without loosening other HTTP origins', async () => {
    const localBookingId = await clonePendingBooking('2101-03-06');
    const path = `/api/v1/bookings/${localBookingId}/payment-attempts`;
    const rejected = await request(app).post(path).set('Authorization', customerToken)
      .set('Idempotency-Key', 'm05-local-return-rejected').send({ method: 'momo', returnUrl: 'http://localhost:5174/booking/return' });
    expect(rejected.status).to.equal(400);
    expect(rejected.body.error.code).to.equal('RETURN_URL_NOT_ALLOWED');
    const accepted = await request(app).post(path).set('Authorization', customerToken)
      .set('Idempotency-Key', 'm05-local-return-accepted').send({ method: 'momo', returnUrl: 'http://localhost:5173/booking/return' });
    expect(accepted.status).to.equal(201);
    expect(accepted.body.data.bookingId).to.equal(localBookingId);
    expect((await db('payment_attempts').where('booking_id', localBookingId)).length).to.equal(1);
  });

  it('rejects bad signatures and mismatched verification, then settles once from independent provider state', async () => {
    const bad = await webhook({ reference }, false);
    expect(bad.status).to.equal(401);
    const wrong = { reference, amountMinor: 1, currency: 'GHS' as const, merchantContext: provider.merchantContext, status: 'success' as const };
    provider.setVerified(wrong);
    const mismatch = await webhook({ reference, event: 'success' });
    expect(mismatch.status).to.equal(200);
    expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('pending');
    for (const changed of [
      { ...wrong, amountMinor: 55000, currency: 'USD' },
      { ...wrong, amountMinor: 55000, merchantContext: 'other-merchant' },
      { ...wrong, amountMinor: 55000, reference: 'other-reference' }
    ]) {
      provider.setVerifiedAt(reference, changed);
      await webhook({ reference, event: 'success', variant: changed.currency + changed.merchantContext + changed.reference });
      expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('pending');
    }
    provider.setVerified({ ...wrong, amountMinor: 55000 });
    const verified = await webhook({ reference, event: 'success', sequence: 2 });
    expect(verified.status).to.equal(200);
    expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('paid');
    const duplicate = await webhook({ reference, event: 'success', sequence: 2 });
    expect(duplicate.body.data.duplicate).to.equal(true);
    provider.setVerified({ reference, amountMinor: 55000, currency: 'GHS', merchantContext: provider.merchantContext, status: 'failed' });
    await webhook({ reference, event: 'late-failure' });
    expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('paid');
    const settlements = await db('payment_history').where({ booking_id: bookingId, event: 'payment.settled' }).count<{ count: number }[]>({ count: '*' });
    expect(Number(settlements[0]?.count)).to.equal(1);
  });

  it('enforces owner approval, no self approval, and concurrent refund cap', async () => {
    const body = { amountMinor: 30000, reason: 'Test cancellation' };
    const [first, second] = await Promise.all([
      request(app).post(`/api/v1/payments/${attemptId}/refund-requests`).set('Authorization', managerToken).set('Idempotency-Key', 'm05-refund-cap-001').send(body),
      request(app).post(`/api/v1/payments/${attemptId}/refund-requests`).set('Authorization', managerToken).set('Idempotency-Key', 'm05-refund-cap-002').send(body)
    ]);
    expect([first.status, second.status].sort()).to.deep.equal([201, 409]);
    const requestId = (first.status === 201 ? first : second).body.data.id;
    const replay = await request(app).post(`/api/v1/payments/${attemptId}/refund-requests`).set('Authorization', managerToken)
      .set('Idempotency-Key', first.status === 201 ? 'm05-refund-cap-001' : 'm05-refund-cap-002').send(body);
    expect(replay.status).to.equal(201);
    expect(replay.body.data.id).to.equal(requestId);
    const denied = await request(app).post(`/api/v1/financial-requests/${requestId}/review`).set('Authorization', managerToken).send({ approve: true });
    expect(denied.status).to.equal(403);
    const approved = await request(app).post(`/api/v1/financial-requests/${requestId}/review`).set('Authorization', ownerToken).send({ approve: true });
    expect(approved.status).to.equal(200);
    const reviewReplay = await request(app).post(`/api/v1/financial-requests/${requestId}/review`).set('Authorization', ownerToken).send({ approve: true });
    expect(reviewReplay.status).to.equal(409);
    const executed = await request(app).post(`/api/v1/refund-requests/${requestId}/execute`).set('Authorization', ownerToken).send({});
    expect(executed.body.data.state).to.equal('completed');
    expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('paid');
    const twice = await request(app).post(`/api/v1/refund-requests/${requestId}/execute`).set('Authorization', ownerToken).send({});
    expect(twice.status).to.equal(409);
  });

  it('records refund failure and reserves unknown outcomes against the remaining cap', async () => {
    class FailedRefund extends FakePaymentProvider {
      override refund(): Promise<'failed'> { return Promise.resolve('failed'); }
    }
    const failingApp = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createPaymentsRouter(db, env, { provider: new FailedRefund(env.accessTokenSecret) }) });
    const create = (target: ReturnType<typeof createApp>, amount: number) => request(target).post(`/api/v1/payments/${attemptId}/refund-requests`).set('Authorization', managerToken).set('Idempotency-Key', `m05-refund-${randomUUID()}`).send({ amountMinor: amount, reason: 'Provider outcome test' });
    const failedRequest = await create(failingApp, 20000);
    expect(failedRequest.status).to.equal(201);
    const failedId = String(failedRequest.body.data.id);
    expect((await request(failingApp).post(`/api/v1/financial-requests/${failedId}/review`).set('Authorization', ownerToken).send({ approve: true })).status).to.equal(200);
    const failed = await request(failingApp).post(`/api/v1/refund-requests/${failedId}/execute`).set('Authorization', ownerToken).send({});
    expect(failed.body.data.state).to.equal('failed');
    class UnknownRefund extends FakePaymentProvider {
      override refund(): Promise<'success'> { return Promise.reject(new Error('provider timeout')); }
    }
    const unknownApp = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createPaymentsRouter(db, env, { provider: new UnknownRefund(env.accessTokenSecret) }) });
    const unknownRequest = await create(unknownApp, 20000);
    expect(unknownRequest.status).to.equal(201);
    const unknownId = String(unknownRequest.body.data.id);
    expect((await request(unknownApp).post(`/api/v1/financial-requests/${unknownId}/review`).set('Authorization', ownerToken).send({ approve: true })).status).to.equal(200);
    const unknown = await request(unknownApp).post(`/api/v1/refund-requests/${unknownId}/execute`).set('Authorization', ownerToken).send({});
    expect(unknown.body.data.state).to.equal('unknown');
    const overCap = await create(unknownApp, 10000);
    expect(overCap.status).to.equal(409);
    expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('paid');

    // Paystack's refund lookup can identify the original payment by its reference
    // even when payment verification stored a numeric provider transaction ID.
    await db('payment_attempts').where({ id: attemptId }).update({ provider_transaction_id: '6837534669' });
    class RecoveredRefund extends FakePaymentProvider {
      constructor(secret: string, private readonly transactionReference: string) { super(secret); }
      override verifyRefund(): Promise<{ status: 'success'; amountMinor: number; currency: string; transactionReference: string }> {
        return Promise.resolve({ status: 'success', amountMinor: 20000, currency: 'GHS', transactionReference: this.transactionReference });
      }
    }
    const reconcileWith = (transactionReference: string) => createApp({ environment: env, logger: createLogger('silent'),
      databaseProbe: createDatabaseProbe(db), apiRouter: createPaymentsRouter(db, env,
        { provider: new RecoveredRefund(env.accessTokenSecret, transactionReference) }) });
    const wrongReference = await request(reconcileWith('other-payment')).post('/api/v1/payments/reconcile').set('Authorization', ownerToken).send({});
    expect(wrongReference.status).to.equal(200);
    expect((await db<{ state: string }>('financial_requests').where('id', unknownId).first())!.state).to.equal('unknown');
    const recovered = await request(reconcileWith(reference)).post('/api/v1/payments/reconcile').set('Authorization', ownerToken).send({});
    expect(recovered.status).to.equal(200);
    expect((await db<{ state: string }>('financial_requests').where('id', unknownId).first())!.state).to.equal('completed');
    expect((await db<{ payment_status: string }>('bookings').where('id', bookingId).first())!.payment_status).to.equal('paid');
    const settlementEvents = await db('payment_history').where({ attempt_id: attemptId, event: 'refund.completed', amount_minor: 20000 });
    expect(settlementEvents.length).to.equal(1);
    await request(reconcileWith(reference)).post('/api/v1/payments/reconcile').set('Authorization', ownerToken).send({});
    expect((await db('payment_history').where({ attempt_id: attemptId, event: 'refund.completed', amount_minor: 20000 })).length).to.equal(1);
  });

  it('reconciliation retries pending provider outcomes', async () => {
    const service = new PaymentsService(db, provider);
    expect(await service.reconcilePending()).to.be.a('number');
  });

  it('requires owner review for discounts and snapshots the approved amount at checkout', async () => {
    const discountedBooking = await clonePendingBooking('2101-03-04');
    const discountPath = `/api/v1/bookings/${discountedBooking}/discount-requests`;
    const requested = await request(app).post(discountPath).set('Authorization', managerToken).set('Idempotency-Key', 'm05-discount-0001').send({ amountMinor: 5000, reason: 'Development discount' });
    expect(requested.status).to.equal(201);
    const id = String(requested.body.data.id);
    expect((await request(app).post(`/api/v1/financial-requests/${id}/review`).set('Authorization', managerToken).send({ approve: true })).status).to.equal(403);
    expect((await request(app).post(`/api/v1/financial-requests/${id}/review`).set('Authorization', ownerToken).send({ approve: true })).status).to.equal(200);
    expect((await request(app).post(`/api/v1/financial-requests/${id}/review`).set('Authorization', ownerToken).send({ approve: true })).status).to.equal(409);
    const attempt = await request(app).post(`/api/v1/bookings/${discountedBooking}/payment-attempts`).set('Authorization', customerToken)
      .set('Idempotency-Key', 'm05-discount-checkout-0001').send({ method: 'card', returnUrl: 'https://example.test/return' });
    expect(attempt.body.data.amountMinor).to.equal(50000);
    const lateDiscount = await request(app).post(discountPath).set('Authorization', managerToken).set('Idempotency-Key', 'm05-discount-0002').send({ amountMinor: 1000, reason: 'Late discount' });
    expect(lateDiscount.status).to.equal(409);
  });

  it('recovers an uncertain checkout after provider success without another initialize call', async () => {
    const nextBooking = await clonePendingBooking('2101-03-03');
    let calls = 0;
    class TimeoutAfterSuccess extends FakePaymentProvider {
      override async initialize(input: Parameters<FakePaymentProvider['initialize']>[0]): Promise<{ checkoutUrl: string }> {
        calls++;
        await super.initialize(input);
        throw new Error('Simulated lost provider response');
      }
    }
    const uncertainProvider = new TimeoutAfterSuccess(env.accessTokenSecret);
    const uncertainApp = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db), apiRouter: createPaymentsRouter(db, env, { provider: uncertainProvider }) });
    const path = `/api/v1/bookings/${nextBooking}/payment-attempts`;
    const created = await request(uncertainApp).post(path).set('Authorization', customerToken).set('Idempotency-Key', 'm05-uncertain-0001').send({ method: 'card', returnUrl: 'https://example.test/return' });
    expect(created.body.data.state).to.equal('unknown');
    const replay = await request(uncertainApp).post(path).set('Authorization', customerToken).set('Idempotency-Key', 'm05-uncertain-0001').send({ method: 'card', returnUrl: 'https://example.test/return' });
    expect(replay.body.data.id).to.equal(created.body.data.id);
    expect(calls).to.equal(1);
    const stored = await db<{ reference: string }>('payment_attempts').where('id', String(created.body.data.id)).first();
    uncertainProvider.setVerified({ reference: stored!.reference, amountMinor: 55000, currency: 'GHS', merchantContext: uncertainProvider.merchantContext, status: 'success' });
    await new PaymentsService(db, uncertainProvider).reconcilePending();
    expect((await db<{ payment_status: string }>('bookings').where('id', nextBooking).first())!.payment_status).to.equal('paid');
    const refund = await request(uncertainApp).post(`/api/v1/payments/${String(created.body.data.id)}/refund-requests`).set('Authorization', managerToken)
      .set('Idempotency-Key', 'm05-full-refund-0001').send({ amountMinor: 55000, reason: 'Full refund test' });
    expect(refund.status).to.equal(201);
    const refundId = String(refund.body.data.id);
    expect((await request(uncertainApp).post(`/api/v1/financial-requests/${refundId}/review`).set('Authorization', ownerToken).send({ approve: true })).status).to.equal(200);
    expect((await request(uncertainApp).post(`/api/v1/refund-requests/${refundId}/execute`).set('Authorization', ownerToken).send({})).status).to.equal(200);
    expect((await db<{ payment_status: string }>('bookings').where('id', nextBooking).first())!.payment_status).to.equal('refunded');
  });

  it('shows a failed booking payment when no other attempt is active', async () => {
    const nextBooking = await clonePendingBooking('2101-03-05');
    const created = await request(app).post(`/api/v1/bookings/${nextBooking}/payment-attempts`).set('Authorization', customerToken)
      .set('Idempotency-Key', 'm05-failed-attempt-0001').send({ method: 'momo', returnUrl: 'https://example.test/return' });
    expect(created.status).to.equal(201);
    const attempt = await db<{ reference: string }>('payment_attempts').where('id', String(created.body.data.id)).first();
    provider.setVerified({ reference: attempt!.reference, amountMinor: 55000, currency: 'GHS', merchantContext: provider.merchantContext, status: 'failed' });
    await new PaymentsService(db, provider).reconcile(attempt!.reference);
    const payments = await request(app).get(`/api/v1/bookings/${nextBooking}/payments`).set('Authorization', customerToken);
    expect(payments.body.data.paymentStatus).to.equal('failed');
    expect(payments.body.data.attempts[0].state).to.equal('failed');
  });

  it('accepts current Paystack webhook signatures through the raw HTTP route', async () => {
    const signingSecret = 'whsec_test-integration-signing-secret';
    const paystack = new PaystackProvider('local-test-merchant', 'test-only-api-secret', signingSecret);
    const paystackApp = createApp({ environment: env, logger: createLogger('silent'), databaseProbe: createDatabaseProbe(db),
      apiRouter: createPaymentsRouter(db, env, { provider: paystack }) });
    const raw = '{"event":"ping","data":{}}';
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha512', signingSecret).update(`${timestamp}.`).update(raw).digest('hex');
    const send = (header: string) => request(paystackApp).post('/api/v1/payments/webhooks/paystack')
      .set('Content-Type', 'application/json').set('Paystack-Signature', header).serialize((value) => String(value)).send(raw);
    const accepted = await send(`t=${timestamp},v1=whk_test:${signature}`);
    expect(accepted.status).to.equal(200);
    const duplicate = await send(`t=${timestamp},v1=whk_test:${signature}`);
    expect(duplicate.body.data.duplicate).to.equal(true);
    expect((await send(`t=${timestamp - 301},v1=whk_test:${signature}`)).status).to.equal(401);
  });
});
