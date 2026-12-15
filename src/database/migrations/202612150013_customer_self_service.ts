import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.alterTable('customer_addresses', (t) => {
    t.dateTime('deleted_at').nullable();
    t.index(['customer_user_id', 'deleted_at']);
  });
  await db.schema.createTable('customer_notifications', (t) => {
    t.uuid('id').primary();
    t.uuid('customer_user_id').notNullable().references('id').inTable('users');
    t.string('event_type', 60).notNullable();
    t.string('title', 120).notNullable();
    t.string('body', 500).notNullable();
    t.uuid('booking_id').nullable().references('id').inTable('bookings');
    t.dateTime('read_at').nullable();
    t.dateTime('created_at').notNullable().defaultTo(db.fn.now());
    t.index(['customer_user_id', 'created_at']);
  });
  await db.schema.createTable('contact_submissions', (t) => {
    t.uuid('id').primary();
    t.uuid('customer_user_id').nullable().references('id').inTable('users');
    t.string('name', 120).notNullable();
    t.string('email', 254).notNullable();
    t.string('subject', 160).notNullable();
    t.text('message').notNullable();
    t.enum('status', ['received', 'delivered', 'delivery_failed']).notNullable().defaultTo('received');
    t.dateTime('created_at').notNullable().defaultTo(db.fn.now());
    t.index(['status', 'created_at']);
  });
  await db.schema.createTable('customer_email_outbox', (t) => {
    t.uuid('id').primary();
    t.enum('kind', ['booking_notice', 'contact_submission']).notNullable();
    t.uuid('customer_user_id').nullable().references('id').inTable('users');
    t.uuid('contact_submission_id').nullable().references('id').inTable('contact_submissions');
    t.enum('status', ['pending', 'delivered', 'dead']).notNullable().defaultTo('pending');
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.dateTime('next_attempt_at').notNullable().defaultTo(db.fn.now());
    t.dateTime('delivered_at').nullable();
    t.dateTime('created_at').notNullable().defaultTo(db.fn.now());
    t.index(['status', 'next_attempt_at']);
  });
}

export async function down(db: Knex): Promise<void> {
  await db.schema.dropTableIfExists('customer_email_outbox');
  await db.schema.dropTableIfExists('contact_submissions');
  await db.schema.dropTableIfExists('customer_notifications');
  await db.schema.alterTable('customer_addresses', (t) => {
    t.dropIndex(['customer_user_id', 'deleted_at']);
    t.dropColumn('deleted_at');
  });
}
