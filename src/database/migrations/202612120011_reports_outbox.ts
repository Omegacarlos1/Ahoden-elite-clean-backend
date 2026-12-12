import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.createTable('report_requests', (t) => {
    t.uuid('id').primary();
    t.uuid('owner_user_id').notNullable().references('id').inTable('users');
    t.dateTime('period_start').notNullable();
    t.dateTime('period_end').notNullable();
    t.enum('format', ['pdf']).notNullable();
    t.enum('status', ['queued', 'completed', 'failed']).notNullable().defaultTo('queued');
    t.specificType('document_bytes', 'MEDIUMBLOB').nullable();
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.dateTime('next_attempt_at').notNullable().defaultTo(db.fn.now());
    t.dateTime('created_at').notNullable().defaultTo(db.fn.now());
    t.dateTime('completed_at').nullable();
    t.index(['owner_user_id', 'created_at']);
  });
  await db.schema.createTable('delivery_outbox', (t) => {
    t.uuid('id').primary();
    t.string('event_type', 60).notNullable();
    t.string('aggregate_type', 40).notNullable();
    t.uuid('aggregate_id').notNullable();
    t.uuid('recipient_user_id').notNullable().references('id').inTable('users');
    t.string('dedupe_key', 180).notNullable().unique();
    t.text('payload_json').notNullable();
    t.enum('status', ['pending', 'delivered', 'dead']).notNullable().defaultTo('pending');
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.dateTime('next_attempt_at').notNullable().defaultTo(db.fn.now());
    t.dateTime('delivered_at').nullable();
    t.string('last_error_code', 60).nullable();
    t.dateTime('created_at').notNullable().defaultTo(db.fn.now());
    t.index(['status', 'next_attempt_at']);
  });
}

export async function down(db: Knex): Promise<void> {
  await db.schema.dropTableIfExists('delivery_outbox');
  await db.schema.dropTableIfExists('report_requests');
}
