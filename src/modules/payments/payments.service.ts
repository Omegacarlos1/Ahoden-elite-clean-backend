import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';

import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';
import { PaystackHttpError, type PaymentProvider } from './payment-provider.js';
import { PaymentsRepository, type AttemptRow } from './payments.repository.js';

function integer(value: number | string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new AppError(500, 'INVALID_AMOUNT', 'Stored amount is invalid.');
  return parsed;
}
function conflict(code: string): never { throw new AppError(409, code, 'The financial operation cannot be completed in its current state.'); }
function safeAttempt(attempt: AttemptRow) {
  return { id: attempt.id, bookingId: attempt.booking_id, method: attempt.method, amountMinor: integer(attempt.amount_minor),
    currency: attempt.currency, state: attempt.state, checkoutUrl: attempt.checkout_url };
}

export class PaymentsService {
  private readonly repo: PaymentsRepository;
  constructor(private readonly db: Knex, private readonly provider: PaymentProvider) { this.repo = new PaymentsRepository(db); }

  async createAttempt(request: Request, actor: AuthenticatedUser, bookingId: string, key: string, method: 'momo' | 'card', returnUrl: string) {
    const reference = `aec_${createHash('sha256').update(`${actor.id}:${bookingId}:${key}`).digest('hex').slice(0, 48)}`;
    const requestHash = createHash('sha256').update(JSON.stringify({ bookingId, method, returnUrl })).digest('hex');
    let attempt: AttemptRow;
    let newAttempt = false;
    try {
      attempt = await this.db.transaction(async (tx) => {
        const booking = await this.repo.booking(tx, bookingId, true);
        if (booking === undefined || booking.customer_user_id !== actor.id) throw new AppError(404, 'NOT_FOUND', 'Booking was not found.');
        if (booking.booking_status !== 'pending_payment' || booking.payment_status === 'paid') conflict('BOOKING_NOT_PAYABLE');
        if (booking.reservation_expires_at === null || new Date(booking.reservation_expires_at) <= new Date()) conflict('BOOKING_HOLD_EXPIRED');
        const existing = await this.repo.attemptByReference(tx, reference);
        if (existing !== undefined) {
          const idempotency = await tx<{ request_hash: string }>('api_idempotency_keys').where('actor_user_id', actor.id).where('operation', 'payment.attempt').where('idempotency_key', key).first();
          if (idempotency?.request_hash !== requestHash) conflict('IDEMPOTENCY_CONFLICT');
          return existing;
        }
        const quote = await this.repo.quoteAmount(tx, booking.current_quote_id);
        if (quote === undefined || quote.currency !== 'GHS') conflict('QUOTE_NOT_PAYABLE');
        const discount = await tx('financial_requests').where({ booking_id: bookingId, kind: 'discount', state: 'completed' }).sum({ total: 'amount_minor' }).first();
        const amount = integer(quote.total_minor) - integer(String(discount?.total ?? 0));
        if (amount <= 0) conflict('INVALID_CHECKOUT_AMOUNT');
        const id = randomUUID();
        await tx('api_idempotency_keys').insert({ id: randomUUID(), actor_user_id: actor.id, operation: 'payment.attempt', idempotency_key: key,
          request_hash: requestHash, resource_type: 'payment_attempt', resource_id: id, response_status: 201 });
        await tx('payment_attempts').insert({ id, booking_id: bookingId, customer_user_id: actor.id, provider: this.provider.name,
          merchant_context: this.provider.merchantContext, reference, method, amount_minor: amount, currency: 'GHS', state: 'initializing' });
        newAttempt = true;
        await this.repo.history(tx, { booking_id: bookingId, attempt_id: id, event: 'attempt.created', amount_minor: amount, currency: 'GHS', reference, actor_user_id: actor.id });
        await appendAuditEvent(tx, request, { action: 'payment.attempt.created', entityType: 'payment_attempt', entityId: id, actorUserId: actor.id,
          after: { bookingId, amountMinor: amount, currency: 'GHS', method } });
        const created = await this.repo.attempt(tx, id);
        if (created === undefined) throw new Error('Attempt insert failed');
        return created;
      });
    } catch (error) {
      if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') throw error;
      newAttempt = false;
      const existing = await this.repo.attemptByReference(this.db, reference);
      const idempotency = await this.db<{ request_hash: string }>('api_idempotency_keys').where('actor_user_id', actor.id).where('operation', 'payment.attempt').where('idempotency_key', key).first();
      if (existing === undefined || idempotency?.request_hash !== requestHash) conflict('IDEMPOTENCY_CONFLICT');
      attempt = existing;
    }
    if (!newAttempt || attempt.state !== 'initializing') return safeAttempt(attempt);
    // A repeated request must not repeat an uncertain provider call.
    const claimed = await this.db('payment_attempts').where({ id: attempt.id, state: 'initializing' }).update({ state: 'unknown', updated_at: this.db.fn.now() });
    if (claimed !== 1) return safeAttempt((await this.repo.attempt(this.db, attempt.id))!);
    try {
      const checkout = await this.provider.initialize({ reference, amountMinor: integer(attempt.amount_minor), currency: 'GHS',
        email: actor.email, method, returnUrl, bookingId });
      await this.db.transaction(async (tx) => {
        await tx('payment_attempts').where({ id: attempt.id, state: 'unknown' }).update({ state: 'pending', checkout_url: checkout.checkoutUrl, updated_at: tx.fn.now() });
        await this.repo.history(tx, { booking_id: bookingId, attempt_id: attempt.id, event: 'checkout.initialized', currency: 'GHS', reference });
      });
    } catch (error) {
      if (this.provider.name === 'paystack') {
        const reason = error instanceof PaystackHttpError ? 'provider_http_error'
          : error instanceof Error && error.name === 'TimeoutError' ? 'timeout'
            : error instanceof TypeError ? 'network_error' : 'invalid_provider_response';
        request.log.warn({ provider: 'paystack', operation: 'checkout_initialize', reason,
          ...(error instanceof PaystackHttpError ? { providerStatus: error.status, providerCategory: error.category } : {}) }, 'Payment checkout initialization is uncertain');
      }
      // The provider may have created a checkout. Reconcile by reference; never blindly initialize again.
    }
    return safeAttempt((await this.repo.attempt(this.db, attempt.id))!);
  }

  async listPayments(actor: AuthenticatedUser, bookingId: string) {
    const booking = await this.repo.booking(this.db, bookingId);
    if (booking === undefined || (actor.role === 'customer' && booking.customer_user_id !== actor.id) || !['customer', 'manager', 'owner'].includes(actor.role)) {
      throw new AppError(404, 'NOT_FOUND', 'Booking was not found.');
    }
    const attempts = await this.db<AttemptRow>('payment_attempts').where({ booking_id: bookingId }).orderBy('created_at', 'desc');
    return { bookingId, paymentStatus: booking.payment_status, attempts: attempts.map(safeAttempt) };
  }

  async receiveWebhook(raw: Buffer, signature: string | undefined, timestampedSignature?: string): Promise<{ duplicate: boolean }> {
    if (!this.provider.verifyWebhook(raw, signature, timestampedSignature)) throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid webhook signature.');
    let reference: string;
    try { reference = this.provider.webhookReference(raw); } catch { throw new AppError(400, 'INVALID_EVENT', 'Invalid webhook event.'); }
    const eventKey = createHash('sha256').update(raw).digest('hex');
    try {
      await this.db('payment_inbox').insert({ id: randomUUID(), provider: this.provider.name, event_key: eventKey,
        reference, payload_hash: eventKey, state: reference === '__ignored__' ? 'processed' : 'pending',
        processed_at: reference === '__ignored__' ? this.db.fn.now() : null });
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') return { duplicate: true };
      throw error;
    }
    if (reference !== '__ignored__') {
      try { await this.reconcile(reference); } catch { /* Durable inbox remains pending for worker retry. */ }
    }
    return { duplicate: false };
  }

  async reconcile(reference: string): Promise<void> {
    const attempt = await this.repo.attemptByReference(this.db, reference);
    if (attempt === undefined || attempt.provider !== this.provider.name) return;
    const verified = await this.provider.verify(reference);
    await this.db.transaction(async (tx) => {
      const booking = await this.repo.booking(tx, attempt.booking_id, true);
      const current = await this.repo.attempt(tx, attempt.id, true);
      if (booking === undefined || current === undefined) return;
      if (current.state === 'succeeded') {
        await tx('payment_inbox').where({ reference, provider: this.provider.name, state: 'pending' }).update({ state: 'processed', processed_at: tx.fn.now() });
        return;
      }
      const match = verified.reference === current.reference && verified.amountMinor === integer(current.amount_minor) &&
        verified.currency === current.currency && verified.merchantContext === current.merchant_context;
      if (!match) {
        await tx('payment_attempts').where({ id: current.id }).update({ state: 'mismatch', updated_at: tx.fn.now() });
        await this.repo.history(tx, { booking_id: current.booking_id, attempt_id: current.id, event: 'verification.mismatch', currency: current.currency, reference });
        await tx('audit_events').insert({ actor_user_id: null, action: 'payment.verification.mismatch', entity_type: 'payment_attempt', entity_id: current.id,
          before_state: JSON.stringify({ state: current.state }), after_state: JSON.stringify({ state: 'mismatch' }), reason: 'Provider fields differ from checkout snapshot', request_id: randomUUID() });
        await tx('payment_inbox').where({ reference, provider: this.provider.name, state: 'pending' }).update({ state: 'rejected', processed_at: tx.fn.now() });
        return;
      }
      if (verified.status === 'pending') return;
      if (verified.status === 'failed') {
        await tx('payment_attempts').where({ id: current.id }).update({ state: 'failed', updated_at: tx.fn.now() });
        await this.repo.history(tx, { booking_id: current.booking_id, attempt_id: current.id, event: 'payment.failed', currency: current.currency, reference });
        const outstanding = await tx<{ id: string }>('payment_attempts').where('booking_id', current.booking_id).whereNot('id', current.id)
          .whereIn('state', ['initializing', 'pending', 'unknown']).first();
        if (outstanding === undefined && booking.booking_status === 'pending_payment' && booking.payment_status !== 'paid') {
          await tx('bookings').where({ id: booking.id }).update({ payment_status: 'failed', updated_at: tx.fn.now() });
        }
      } else {
        const payable = booking.booking_status === 'pending_payment' && booking.payment_status !== 'paid' &&
          booking.reservation_expires_at !== null && new Date(booking.reservation_expires_at) > new Date();
        await tx('payment_attempts').where({ id: current.id }).update({ state: 'succeeded', provider_transaction_id: verified.transactionId ?? null, updated_at: tx.fn.now() });
        await this.repo.history(tx, { booking_id: current.booking_id, attempt_id: current.id, event: payable ? 'payment.settled' : 'payment.exception',
          amount_minor: integer(current.amount_minor), currency: current.currency, reference });
        if (payable) {
          await tx('bookings').where({ id: booking.id }).update({ booking_status: 'confirmed', payment_status: 'paid', reservation_expires_at: null, updated_at: tx.fn.now() });
          await tx('capacity_reservations').where({ booking_id: booking.id, state: 'held' }).update({ state: 'confirmed', expires_at: null, updated_at: tx.fn.now() });
          await tx('jobs').where({ booking_id: booking.id, job_state: 'awaiting_payment' }).update({ job_state: 'unassigned', updated_at: tx.fn.now() });
        }
      }
      await tx('audit_events').insert({ actor_user_id: null, action: verified.status === 'failed' ? 'payment.failed' : 'payment.verified',
        entity_type: 'payment_attempt', entity_id: current.id, before_state: JSON.stringify({ state: current.state }),
        after_state: JSON.stringify({ state: verified.status, bookingStatus: booking.booking_status }), reason: 'Independent provider verification', request_id: randomUUID() });
      await tx('payment_inbox').where({ reference, provider: this.provider.name, state: 'pending' }).update({ state: 'processed', processed_at: tx.fn.now() });
    });
  }

  async reconcilePending(limit = 50): Promise<number> {
    const rows = await this.db<AttemptRow>('payment_attempts').select('reference').whereIn('state', ['pending', 'unknown', 'initializing']).limit(limit);
    const inbox = await this.db('payment_inbox').select('reference').where({ state: 'pending' }).limit(limit);
    const references = new Set<string>([...rows.map((r) => r.reference), ...inbox.map((r: { reference: string }) => r.reference)]);
    for (const reference of references) { try { await this.reconcile(reference); } catch { /* retry next run */ } }
    return references.size;
  }

  async requestAdjustment(request: Request, actor: AuthenticatedUser, kind: 'refund' | 'discount', bookingId: string, attemptId: string | null, amountMinor: number, reason: string, key: string) {
    return this.db.transaction(async (tx) => {
      const booking = await this.repo.booking(tx, bookingId, true);
      if (booking === undefined) throw new AppError(404, 'NOT_FOUND', 'Booking was not found.');
      const operation = `${kind}.request`;
      const requestHash = createHash('sha256').update(JSON.stringify({ bookingId, attemptId, amountMinor, reason })).digest('hex');
      const existingKey = await tx<{ request_hash: string; resource_id: string | null }>('api_idempotency_keys')
        .where('actor_user_id', actor.id).where('operation', operation).where('idempotency_key', key).first();
      if (existingKey !== undefined) {
        if (existingKey.request_hash !== requestHash || existingKey.resource_id === null) conflict('IDEMPOTENCY_CONFLICT');
        const existing = await this.repo.financialRequest(tx, existingKey.resource_id);
        if (existing === undefined) conflict('IDEMPOTENCY_CONFLICT');
        return { id: existing.id, kind, state: existing.state, amountMinor: integer(existing.amount_minor), currency: existing.currency };
      }
      const quote = await this.repo.quoteAmount(tx, booking.current_quote_id);
      if (quote === undefined) conflict('QUOTE_NOT_FOUND');
      let cap = integer(quote.total_minor);
      if (kind === 'refund') {
        const attempt = attemptId === null ? undefined : await this.repo.attempt(tx, attemptId);
        if (attempt === undefined || attempt.booking_id !== bookingId || attempt.state !== 'succeeded' || booking.payment_status !== 'paid') conflict('PAYMENT_NOT_REFUNDABLE');
        cap = integer(attempt.amount_minor);
      } else {
        if (booking.payment_status !== 'pending' || booking.booking_status !== 'pending_payment') conflict('DISCOUNT_NOT_ALLOWED');
        if (await tx('payment_attempts').where({ booking_id: bookingId }).first()) conflict('DISCOUNT_AFTER_CHECKOUT');
      }
      const used = await tx('financial_requests').where({ booking_id: bookingId, kind }).whereIn('state', ['requested', 'approved', 'executing', 'unknown', 'completed']).sum({ total: 'amount_minor' }).first();
      if (integer(String(used?.total ?? 0)) + amountMinor > cap || (kind === 'discount' && integer(String(used?.total ?? 0)) + amountMinor >= cap)) conflict('FINANCIAL_CAP_EXCEEDED');
      const id = randomUUID();
      await tx('api_idempotency_keys').insert({ id: randomUUID(), actor_user_id: actor.id, operation, idempotency_key: key,
        request_hash: requestHash, resource_type: 'financial_request', resource_id: id, response_status: 201 });
      await tx('financial_requests').insert({ id, kind, booking_id: bookingId, attempt_id: attemptId, amount_minor: amountMinor,
        currency: 'GHS', reason, requested_by: actor.id, state: 'requested' });
      await appendAuditEvent(tx, request, { action: `${kind}.requested`, entityType: 'financial_request', entityId: id, actorUserId: actor.id,
        after: { bookingId, amountMinor, currency: 'GHS' }, reason });
      return { id, kind, state: 'requested', amountMinor, currency: 'GHS' };
    });
  }

  async review(request: Request, actor: AuthenticatedUser, id: string, approve: boolean) {
    return this.db.transaction(async (tx) => {
      const row = await this.repo.financialRequest(tx, id, true);
      if (row === undefined) throw new AppError(404, 'NOT_FOUND', 'Request was not found.');
      if (row.state !== 'requested') conflict('ALREADY_REVIEWED');
      if (row.requested_by === actor.id) conflict('SELF_APPROVAL_FORBIDDEN');
      if (approve && row.kind === 'discount' && await tx('payment_attempts').where({ booking_id: row.booking_id }).first()) conflict('DISCOUNT_AFTER_CHECKOUT');
      const state = approve ? (row.kind === 'discount' ? 'completed' : 'approved') : 'rejected';
      await tx('financial_requests').where({ id }).update({ state, reviewed_by: actor.id, updated_at: tx.fn.now() });
      await this.repo.history(tx, { booking_id: row.booking_id, attempt_id: row.attempt_id, event: `${row.kind}.${state}`, amount_minor: integer(row.amount_minor),
        currency: row.currency, actor_user_id: actor.id });
      await appendAuditEvent(tx, request, { action: `${row.kind}.${state}`, entityType: 'financial_request', entityId: id,
        actorUserId: actor.id, before: { state: row.state }, after: { state }, reason: row.reason });
      return { id, kind: row.kind, state };
    });
  }

  async executeRefund(request: Request, actor: AuthenticatedUser, id: string) {
    const claimed = await this.db.transaction(async (tx) => {
      const row = await this.repo.financialRequest(tx, id, true);
      if (row === undefined || row.kind !== 'refund') throw new AppError(404, 'NOT_FOUND', 'Refund was not found.');
      if (row.state !== 'approved') conflict('REFUND_NOT_APPROVED');
      const attempt = await this.repo.attempt(tx, row.attempt_id!);
      if (attempt === undefined) conflict('PAYMENT_NOT_FOUND');
      await tx('financial_requests').where({ id }).update({ state: 'executing', provider_reference: id, updated_at: tx.fn.now() });
      await appendAuditEvent(tx, request, { action: 'refund.executing', entityType: 'financial_request', entityId: id, actorUserId: actor.id,
        after: { state: 'executing' } });
      return { row, attempt };
    });
    let outcome: 'success' | 'pending' | 'failed' | 'unknown' = 'unknown';
    try { outcome = await this.provider.refund({ reference: claimed.attempt.reference, amountMinor: integer(claimed.row.amount_minor), operationId: id }); } catch { /* unknown external outcome; no blind retry */ }
    const state = outcome === 'success' ? 'completed' : outcome === 'failed' ? 'failed' : 'unknown';
    await this.db.transaction(async (tx) => {
      const row = await this.repo.financialRequest(tx, id, true);
      if (row?.state !== 'executing') return;
      await tx('financial_requests').where({ id }).update({ state, updated_at: tx.fn.now() });
      await this.repo.history(tx, { booking_id: row.booking_id, attempt_id: row.attempt_id, event: `refund.${state}`,
        amount_minor: integer(row.amount_minor), currency: row.currency, actor_user_id: actor.id });
      await appendAuditEvent(tx, request, { action: `refund.${state}`, entityType: 'financial_request', entityId: id, actorUserId: actor.id,
        before: { state: 'executing' }, after: { state } });
      if (state === 'completed') {
        const completed = await tx('financial_requests').where({ booking_id: row.booking_id, kind: 'refund', state: 'completed' }).sum({ total: 'amount_minor' }).first();
        if (integer(String(completed?.total ?? 0)) >= integer(claimed.attempt.amount_minor)) await tx('bookings').where({ id: row.booking_id }).update({ payment_status: 'refunded', updated_at: tx.fn.now() });
      }
    });
    return { id, state };
  }

  async reconcileRefunds(limit = 50): Promise<number> {
    const rows = await this.db<{ id: string }>('financial_requests').select('id').where('kind', 'refund').whereIn('state', ['executing', 'unknown']).limit(limit);
    for (const { id } of rows) {
      try {
        const row = await this.repo.financialRequest(this.db, id);
        if (row?.attempt_id === null || row === undefined) continue;
        const attempt = await this.repo.attempt(this.db, row.attempt_id);
        if (attempt === undefined) continue;
        const verified = await this.provider.verifyRefund(id);
        if (verified.status === 'missing' || verified.status === 'pending') continue;
        const transactionMatches = verified.transactionReference === attempt.reference ||
          (attempt.provider_transaction_id !== null && verified.transactionReference === attempt.provider_transaction_id);
        if (verified.amountMinor !== integer(row.amount_minor) || verified.currency !== row.currency || !transactionMatches) continue;
        await this.db.transaction(async (tx) => {
          const current = await this.repo.financialRequest(tx, id, true);
          if (current === undefined || !['executing', 'unknown'].includes(current.state)) return;
          const state = verified.status === 'success' ? 'completed' : 'failed';
          await tx('financial_requests').where({ id }).update({ state, updated_at: tx.fn.now() });
          await this.repo.history(tx, { booking_id: current.booking_id, attempt_id: current.attempt_id, event: `refund.${state}`,
            amount_minor: integer(current.amount_minor), currency: current.currency });
          await tx('audit_events').insert({ actor_user_id: null, action: `refund.${state}`, entity_type: 'financial_request', entity_id: id,
            before_state: JSON.stringify({ state: current.state }), after_state: JSON.stringify({ state }), reason: 'Provider reconciliation', request_id: randomUUID() });
          if (state === 'completed') {
            const completed = await tx('financial_requests').where({ booking_id: current.booking_id, kind: 'refund', state: 'completed' }).sum({ total: 'amount_minor' }).first();
            if (integer(String(completed?.total ?? 0)) >= integer(attempt.amount_minor)) await tx('bookings').where({ id: current.booking_id }).update({ payment_status: 'refunded', updated_at: tx.fn.now() });
          }
        });
      } catch { /* Keep unknown for a later verification attempt. */ }
    }
    return rows.length;
  }
}
