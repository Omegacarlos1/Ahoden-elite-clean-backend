import express, { Router, type RequestHandler } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';

import type { Environment } from '../../config/environment.js';
import { AppError } from '../../http/errors.js';
import { createAuthenticator, type Authenticator } from '../../security/authentication.js';
import { FakePaymentProvider, PaystackProvider, type PaymentProvider } from './payment-provider.js';
import { PaymentsService } from './payments.service.js';

const uuid = z.string().uuid();
const reason = z.string().trim().min(3).max(255);
const amountMinor = z.number().int().positive().safe();
const attemptBody = z.object({ method: z.enum(['momo', 'card']), returnUrl: z.url() }).strict();
export function paymentReturnUrlAllowed(value: string, environment: Pick<Environment, 'nodeEnv' | 'corsOrigins'>): boolean {
  const url = new URL(value);
  if (url.username || url.password || url.hash) return false;
  const configuredOrigin = environment.corsOrigins.includes(url.origin);
  if (environment.nodeEnv === 'production') return url.protocol === 'https:' && configuredOrigin;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && configuredOrigin;
}
const adjustmentBody = z.object({ amountMinor, reason }).strict();
const reviewBody = z.object({ approve: z.boolean() }).strict();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => { Promise.resolve(handler(request, response, next)).catch(next); };

export function resolvePaymentProvider(environment: Environment): PaymentProvider | undefined {
  return environment.nodeEnv === 'production' && environment.paymentsProductionEnabled
    ? environment.paymentProvider === 'paystack' && environment.paystackSecretKey && environment.paymentMerchantContext
      ? new PaystackProvider(environment.paymentMerchantContext, environment.paystackSecretKey, environment.paystackWebhookSecret)
      : undefined
    : environment.nodeEnv === 'production' ? undefined : environment.paymentProvider === 'paystack' && environment.paystackSecretKey && environment.paymentMerchantContext
      ? new PaystackProvider(environment.paymentMerchantContext, environment.paystackSecretKey, environment.paystackWebhookSecret)
      : new FakePaymentProvider(environment.accessTokenSecret);
}

export function createPaymentsRouter(database: Knex, environment: Environment, options: { provider?: PaymentProvider; authenticator?: Authenticator } = {}): Router {
  const router = Router();
  const provider = options.provider ?? resolvePaymentProvider(environment);
  if (provider === undefined) return router;
  const auth = options.authenticator ?? createAuthenticator(database, environment);
  const service = new PaymentsService(database, provider);
  const requireManager = async (req: Parameters<Authenticator['requireUser']>[0]) => {
    const actor = await auth.requireUser(req);
    if (actor.role !== 'manager') throw new AppError(403, 'FORBIDDEN', 'Manager role is required.');
    return actor;
  };
  const idempotencyKey = (req: Parameters<Authenticator['requireUser']>[0]): string => {
    const key = req.header('idempotency-key');
    if (key === undefined || !/^[A-Za-z0-9._:-]{8,200}$/.test(key)) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required.');
    return key;
  };

  router.post('/payments/webhooks/' + provider.name, express.raw({ type: 'application/json', limit: '100kb' }), asyncRoute(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new AppError(400, 'INVALID_EVENT', 'A raw JSON webhook body is required.');
    const result = await service.receiveWebhook(req.body, req.header(provider.name === 'paystack' ? 'x-paystack-signature' : 'x-fake-signature'), req.header('paystack-signature'));
    res.status(200).json({ data: result });
  }));
  router.post('/bookings/:bookingId/payment-attempts', asyncRoute(async (req, res) => {
    const actor = await auth.requireCustomer(req);
    const key = idempotencyKey(req);
    const body = attemptBody.parse(req.body);
    if (!paymentReturnUrlAllowed(body.returnUrl, environment)) {
      throw new AppError(400, 'RETURN_URL_NOT_ALLOWED', 'The payment return URL is not allowed.');
    }
    res.status(201).json({ data: await service.createAttempt(req, actor, uuid.parse(req.params.bookingId), key, body.method, body.returnUrl) });
  }));
  router.get('/bookings/:bookingId/payments', asyncRoute(async (req, res) => {
    const actor = await auth.requireUser(req);
    res.json({ data: await service.listPayments(actor, uuid.parse(req.params.bookingId)) });
  }));
  router.post('/payments/:paymentId/refund-requests', asyncRoute(async (req, res) => {
    const actor = await requireManager(req);
    const body = adjustmentBody.parse(req.body);
    const attemptId = uuid.parse(req.params.paymentId);
    const attempt = await database<{ booking_id: string }>('payment_attempts').select('booking_id').where('id', attemptId).first();
    if (attempt === undefined) throw new AppError(404, 'NOT_FOUND', 'Payment was not found.');
    res.status(201).json({ data: await service.requestAdjustment(req, actor, 'refund', attempt.booking_id, attemptId, body.amountMinor, body.reason, idempotencyKey(req)) });
  }));
  router.post('/bookings/:bookingId/discount-requests', asyncRoute(async (req, res) => {
    const actor = await requireManager(req);
    const body = adjustmentBody.parse(req.body);
    res.status(201).json({ data: await service.requestAdjustment(req, actor, 'discount', uuid.parse(req.params.bookingId), null, body.amountMinor, body.reason, idempotencyKey(req)) });
  }));
  router.post('/financial-requests/:requestId/review', asyncRoute(async (req, res) => {
    const actor = await auth.requireOwner(req);
    const body = reviewBody.parse(req.body);
    res.json({ data: await service.review(req, actor, uuid.parse(req.params.requestId), body.approve) });
  }));
  router.post('/refund-requests/:requestId/execute', asyncRoute(async (req, res) => {
    const actor = await auth.requireOwner(req);
    res.json({ data: await service.executeRefund(req, actor, uuid.parse(req.params.requestId)) });
  }));
  router.post('/payments/reconcile', asyncRoute(async (req, res) => {
    await auth.requireOwner(req);
    res.json({ data: { paymentsAttempted: await service.reconcilePending(), refundsAttempted: await service.reconcileRefunds() } });
  }));
  return router;
}
