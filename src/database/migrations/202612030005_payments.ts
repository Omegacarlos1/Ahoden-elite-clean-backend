import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.createTable('payment_attempts', (t) => {
    t.uuid('id').primary();
    t.uuid('booking_id').notNullable().references('id').inTable('bookings');
    t.uuid('customer_user_id').notNullable().references('id').inTable('users');
    t.string('provider', 24).notNullable();
    t.string('merchant_context', 100).notNullable();
    t.string('reference', 100).notNullable().unique();
    t.enum('method', ['momo', 'card']).notNullable();
    t.bigInteger('amount_minor').unsigned().notNullable();
    t.string('currency', 3).notNullable();
    t.enum('state', ['initializing', 'pending', 'unknown', 'succeeded', 'failed', 'mismatch']).notNullable();
    t.string('checkout_url', 2048).nullable();
    t.string('provider_transaction_id', 100).nullable();
    t.timestamp('created_at').notNullable().defaultTo(db.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(db.fn.now());
    t.index(['booking_id', 'created_at']);
    t.index(['state', 'updated_at']);
  });
  await db.schema.createTable('payment_inbox', (t) => {
    t.uuid('id').primary();
    t.string('provider', 24).notNullable();
    t.string('event_key', 128).notNullable();
    t.string('reference', 100).notNullable();
    t.string('payload_hash', 64).notNullable();
    t.enum('state', ['pending', 'processed', 'rejected']).notNullable();
    t.timestamp('received_at').notNullable().defaultTo(db.fn.now());
    t.timestamp('processed_at').nullable();
    t.unique(['provider', 'event_key']);
    t.index(['state', 'received_at']);
  });
  await db.schema.createTable('payment_history', (t) => {
    t.uuid('id').primary();
    t.uuid('attempt_id').nullable().references('id').inTable('payment_attempts');
    t.uuid('booking_id').notNullable().references('id').inTable('bookings');
    t.string('event', 60).notNullable();
    t.bigInteger('amount_minor').unsigned().nullable();
    t.string('currency', 3).notNullable();
    t.string('reference', 100).nullable();
    t.uuid('actor_user_id').nullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(db.fn.now());
    t.index(['booking_id', 'created_at']);
  });
  await db.schema.createTable('financial_requests', (t) => {
    t.uuid('id').primary();
    t.enum('kind', ['refund', 'discount']).notNullable();
    t.uuid('booking_id').notNullable().references('id').inTable('bookings');
    t.uuid('attempt_id').nullable().references('id').inTable('payment_attempts');
    t.bigInteger('amount_minor').unsigned().notNullable();
    t.string('currency', 3).notNullable();
    t.string('reason', 255).notNullable();
    t.uuid('requested_by').notNullable().references('id').inTable('users');
    t.uuid('reviewed_by').nullable().references('id').inTable('users');
    t.enum('state', ['requested', 'approved', 'rejected', 'executing', 'unknown', 'completed', 'failed']).notNullable();
    t.string('provider_reference', 100).nullable().unique();
    t.timestamp('created_at').notNullable().defaultTo(db.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(db.fn.now());
    t.index(['booking_id', 'kind', 'state']);
  });
  for (const table of ['payment_attempts', 'payment_inbox', 'payment_history', 'financial_requests']) {
    await db.raw(`CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} records cannot be deleted'`);
  }
  await db.raw("CREATE TRIGGER payment_history_no_update BEFORE UPDATE ON payment_history FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'payment history cannot be changed'");
}

export async function down(db: Knex): Promise<void> {
  await db.raw('DROP TRIGGER IF EXISTS payment_history_no_update');
  for (const table of ['financial_requests', 'payment_history', 'payment_inbox', 'payment_attempts']) {
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_delete`);
    await db.schema.dropTableIfExists(table);
  }
}
