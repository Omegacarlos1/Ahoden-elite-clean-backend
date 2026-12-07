import type { Knex } from 'knex';

export interface AttemptRow {
  id: string; booking_id: string; customer_user_id: string; provider: string; merchant_context: string;
  reference: string; method: 'momo' | 'card'; amount_minor: number | string; currency: string;
  state: 'initializing' | 'pending' | 'unknown' | 'succeeded' | 'failed' | 'mismatch';
  checkout_url: string | null; provider_transaction_id: string | null;
}
export interface BookingPaymentRow {
  id: string; customer_user_id: string; current_quote_id: string; booking_status: string; payment_status: string;
  reservation_expires_at: Date | null; capacity_slot_id: string;
}
export interface FinancialRequestRow {
  id: string; kind: 'refund' | 'discount'; booking_id: string; attempt_id: string | null;
  amount_minor: number | string; currency: string; reason: string; requested_by: string;
  reviewed_by: string | null; state: string; provider_reference: string | null;
}

export class PaymentsRepository {
  constructor(readonly db: Knex) {}
  booking(tx: Knex | Knex.Transaction, id: string, lock = false) {
    let query = tx<BookingPaymentRow>('bookings').where({ id });
    if (lock) query = query.forUpdate();
    return query.first();
  }
  attempt(tx: Knex | Knex.Transaction, id: string, lock = false) {
    let query = tx<AttemptRow>('payment_attempts').where({ id });
    if (lock) query = query.forUpdate();
    return query.first();
  }
  attemptByReference(tx: Knex | Knex.Transaction, reference: string, lock = false) {
    let query = tx<AttemptRow>('payment_attempts').where({ reference });
    if (lock) query = query.forUpdate();
    return query.first();
  }
  financialRequest(tx: Knex | Knex.Transaction, id: string, lock = false) {
    let query = tx<FinancialRequestRow>('financial_requests').where({ id });
    if (lock) query = query.forUpdate();
    return query.first();
  }
  async quoteAmount(tx: Knex | Knex.Transaction, id: string): Promise<{ total_minor: number | string; currency: string } | undefined> {
    return tx<{ total_minor: number | string; currency: string }>('quotes').select('total_minor', 'currency').where('id', id).first();
  }
  async history(tx: Knex.Transaction, row: { booking_id: string; attempt_id?: string | null; event: string; amount_minor?: number | null; currency: string; reference?: string | null; actor_user_id?: string | null }): Promise<void> {
    const { randomUUID } = await import('node:crypto');
    await tx('payment_history').insert({ id: randomUUID(), attempt_id: row.attempt_id ?? null,
      booking_id: row.booking_id, event: row.event, amount_minor: row.amount_minor ?? null,
      currency: row.currency, reference: row.reference ?? null, actor_user_id: row.actor_user_id ?? null });
  }
}
