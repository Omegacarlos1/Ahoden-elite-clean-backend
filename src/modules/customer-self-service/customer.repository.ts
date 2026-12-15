import type { Knex } from 'knex';

export class CustomerRepository {
  constructor(private readonly db: Knex) {}

  transaction<T>(work: (tx: Knex.Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  address(tx: Knex.Transaction, id: string, customerId: string) {
    return tx<Record<string, unknown>>('customer_addresses').where({ id, customer_user_id: customerId }).whereNull('deleted_at').forUpdate().first();
  }

  user(tx: Knex.Transaction, id: string) {
    return tx<{ display_name: string }>('users').where('id', id).where('role', 'customer').where('status', 'active').forUpdate().first();
  }

  notifications(customerId: string, limit: number, offset: number) {
    return this.db('customer_notifications').select('id', 'event_type as eventType', 'title', 'body', 'booking_id as bookingId', 'read_at as readAt', 'created_at as createdAt')
      .where({ customer_user_id: customerId }).orderBy('created_at', 'desc').orderBy('id', 'desc').limit(limit).offset(offset);
  }
}
