import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.alterTable('jobs', (t) => t.dateTime('completed_at').nullable());
  await db.schema.createTable('job_feedback', (t) => {
    t.uuid('id').primary();
    t.uuid('job_id').notNullable().references('id').inTable('jobs');
    t.uuid('customer_user_id').notNullable().references('id').inTable('users');
    t.enum('kind', ['rating', 'complaint', 'reclean']).notNullable();
    t.tinyint('score').unsigned().nullable();
    t.text('message').notNullable();
    t.dateTime('submitted_at').notNullable();
    t.dateTime('eligibility_deadline_at').nullable();
    t.unique(['job_id', 'kind']);
    t.index(['kind', 'submitted_at']);
  });
  await db.schema.createTable('job_feedback_notes', (t) => {
    t.uuid('id').primary();
    t.uuid('feedback_id').notNullable().references('id').inTable('job_feedback');
    t.uuid('actor_user_id').notNullable().references('id').inTable('users');
    t.enum('kind', ['response', 'resolution']).notNullable();
    t.text('message').notNullable();
    t.dateTime('created_at').notNullable();
    t.index(['feedback_id', 'created_at']);
  });
  await db.schema.createTable('feedback_alerts', (t) => {
    t.uuid('id').primary();
    t.uuid('feedback_id').notNullable().references('id').inTable('job_feedback');
    t.uuid('owner_user_id').notNullable().references('id').inTable('users');
    t.string('alert_type', 40).notNullable();
    t.enum('status', ['queued', 'delivered', 'failed']).notNullable().defaultTo('queued');
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.string('last_error', 120).nullable();
    t.dateTime('created_at').notNullable();
    t.dateTime('last_attempt_at').nullable();
    t.unique(['feedback_id', 'owner_user_id', 'alert_type'], 'feedback_alert_once');
    t.index(['status', 'created_at']);
  });
  for (const table of ['job_feedback', 'job_feedback_notes']) {
    await db.raw(`CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
    await db.raw(`CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
  }
}

export async function down(db: Knex): Promise<void> {
  for (const table of ['job_feedback_notes', 'job_feedback']) {
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_update`);
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_delete`);
  }
  for (const table of ['feedback_alerts', 'job_feedback_notes', 'job_feedback']) await db.schema.dropTableIfExists(table);
  await db.schema.alterTable('jobs', (t) => t.dropColumn('completed_at'));
}
