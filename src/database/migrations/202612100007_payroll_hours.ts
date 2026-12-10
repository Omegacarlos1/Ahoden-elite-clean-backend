import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.createTable('attendance_hour_corrections', (t) => {
    t.uuid('id').primary();
    t.uuid('attendance_event_id').notNullable().references('id').inTable('attendance_events');
    t.uuid('reviewer_user_id').notNullable().references('id').inTable('users');
    t.dateTime('corrected_at').notNullable();
    t.string('reason', 255).notNullable();
    t.dateTime('created_at').notNullable();
    t.unique('attendance_event_id');
  });
  await db.schema.createTable('payroll_exports', (t) => {
    t.uuid('id').primary();
    t.uuid('actor_user_id').notNullable().references('id').inTable('users');
    t.date('from_date').notNullable();
    t.date('to_date').notNullable();
    t.uuid('cleaner_user_id').nullable().references('id').inTable('users');
    t.string('format', 8).notNullable();
    t.string('input_hash', 64).notNullable();
    t.dateTime('generated_at').notNullable();
    t.index(['from_date', 'to_date', 'cleaner_user_id']);
  });
  for (const table of ['attendance_hour_corrections', 'payroll_exports']) {
    await db.raw(`CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
    await db.raw(`CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
  }
}

export async function down(db: Knex): Promise<void> {
  for (const table of ['payroll_exports', 'attendance_hour_corrections']) {
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_update`);
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_delete`);
    await db.schema.dropTableIfExists(table);
  }
}
