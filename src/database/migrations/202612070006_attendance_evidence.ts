import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.createTable('job_geofences', (t) => {
    t.uuid('job_id').primary().references('id').inTable('jobs');
    t.decimal('latitude', 10, 7).notNullable();
    t.decimal('longitude', 10, 7).notNullable();
    t.integer('radius_meters').unsigned().notNullable();
    t.uuid('set_by').notNullable().references('id').inTable('users');
    t.string('source', 100).notNullable();
    t.dateTime('created_at').notNullable();
  });
  await db.schema.createTable('attendance_events', (t) => {
    t.uuid('id').primary();
    t.uuid('job_id').notNullable().references('id').inTable('jobs');
    t.uuid('cleaner_user_id').notNullable().references('id').inTable('users');
    t.enum('kind', ['check_in', 'check_out']).notNullable();
    t.smallint('sequence').unsigned().notNullable();
    t.enum('review_state', ['approved', 'pending', 'rejected']).notNullable();
    t.decimal('latitude', 10, 7).notNullable();
    t.decimal('longitude', 10, 7).notNullable();
    t.decimal('accuracy_meters', 8, 2).notNullable();
    t.decimal('distance_meters', 10, 2).nullable();
    t.dateTime('captured_at').nullable();
    t.dateTime('received_at').notNullable();
    t.string('review_reason', 255).nullable();
    t.index(['job_id', 'cleaner_user_id', 'received_at'], 'attendance_job_cleaner_time_idx');
    t.unique(['job_id', 'cleaner_user_id', 'sequence'], 'attendance_job_cleaner_sequence_uq');
  });
  await db.schema.createTable('attendance_reviews', (t) => {
    t.uuid('id').primary();
    t.uuid('attendance_event_id').notNullable().unique().references('id').inTable('attendance_events');
    t.uuid('reviewer_user_id').notNullable().references('id').inTable('users');
    t.enum('decision', ['approved', 'rejected']).notNullable();
    t.string('reason', 255).notNullable();
    t.dateTime('created_at').notNullable();
    t.index(['attendance_event_id', 'created_at']);
  });
  await db.schema.createTable('photo_consents', (t) => {
    t.uuid('id').primary();
    t.uuid('job_id').notNullable().references('id').inTable('jobs');
    t.uuid('customer_user_id').notNullable().references('id').inTable('users');
    t.boolean('granted').notNullable();
    t.integer('sequence').unsigned().notNullable();
    t.string('scope', 100).notNullable();
    t.dateTime('created_at').notNullable();
    t.index(['job_id', 'created_at']);
    t.unique(['job_id', 'sequence']);
  });
  await db.schema.createTable('job_photos', (t) => {
    t.uuid('id').primary();
    t.uuid('job_id').notNullable().references('id').inTable('jobs');
    t.uuid('cleaner_user_id').notNullable().references('id').inTable('users');
    t.uuid('consent_id').notNullable().references('id').inTable('photo_consents');
    t.enum('kind', ['before', 'after']).notNullable();
    t.string('object_key', 255).notNullable().unique();
    t.string('content_type', 80).notNullable();
    t.integer('size_bytes').unsigned().notNullable();
    t.string('sha256', 64).nullable();
    t.enum('state', ['pending', 'verified', 'rejected']).notNullable();
    t.dateTime('intent_expires_at').notNullable();
    t.dateTime('verified_at').nullable();
    t.dateTime('created_at').notNullable();
    t.index(['job_id', 'state', 'kind']);
  });
  await db.schema.createTable('local_photo_objects', (t) => {
    t.uuid('photo_id').primary().references('id').inTable('job_photos');
    t.specificType('content', 'LONGBLOB').notNullable();
    t.string('sha256', 64).notNullable();
    t.integer('size_bytes').unsigned().notNullable();
    t.dateTime('created_at').notNullable();
  });
  await db.schema.createTable('photo_download_grants', (t) => {
    t.uuid('id').primary();
    t.uuid('photo_id').notNullable().references('id').inTable('job_photos');
    t.uuid('user_id').notNullable().references('id').inTable('users');
    t.dateTime('expires_at').notNullable();
    t.dateTime('created_at').notNullable();
    t.index(['photo_id', 'user_id', 'expires_at']);
  });
  await db.schema.createTable('checklist_versions', (t) => {
    t.uuid('id').primary();
    t.uuid('service_id').notNullable().references('id').inTable('services');
    t.integer('version').unsigned().notNullable();
    t.json('items').notNullable();
    t.dateTime('created_at').notNullable();
    t.unique(['service_id', 'version']);
  });
  await db.schema.createTable('job_checklist_snapshots', (t) => {
    t.uuid('job_id').primary().references('id').inTable('jobs');
    t.uuid('checklist_version_id').notNullable().references('id').inTable('checklist_versions');
    t.dateTime('created_at').notNullable();
  });
  await db.schema.createTable('job_checklists', (t) => {
    t.uuid('id').primary();
    t.uuid('job_id').notNullable().references('id').inTable('jobs');
    t.uuid('cleaner_user_id').notNullable().references('id').inTable('users');
    t.uuid('checklist_version_id').notNullable().references('id').inTable('checklist_versions');
    t.json('completed_items').notNullable();
    t.dateTime('created_at').notNullable();
  });
  await db.schema.createTable('job_evidence_exceptions', (t) => {
    t.uuid('id').primary();
    t.uuid('job_id').notNullable().references('id').inTable('jobs');
    t.uuid('approved_by').notNullable().references('id').inTable('users');
    t.string('reason', 255).notNullable();
    t.dateTime('created_at').notNullable();
  });
  for (const table of ['job_geofences', 'attendance_events', 'attendance_reviews', 'photo_consents', 'job_checklists', 'job_checklist_snapshots', 'job_evidence_exceptions', 'checklist_versions', 'local_photo_objects', 'photo_download_grants'] as const) {
    await db.raw(`CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
    await db.raw(`CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
  }
}

export async function down(db: Knex): Promise<void> {
  for (const table of ['photo_download_grants', 'local_photo_objects', 'job_checklists', 'job_checklist_snapshots', 'checklist_versions', 'job_evidence_exceptions', 'photo_consents', 'attendance_reviews', 'attendance_events', 'job_geofences'] as const) {
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_update`);
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_delete`);
  }
  for (const table of ['job_evidence_exceptions', 'job_checklists', 'job_checklist_snapshots', 'checklist_versions', 'photo_download_grants', 'local_photo_objects', 'job_photos', 'photo_consents', 'attendance_reviews', 'attendance_events', 'job_geofences'] as const) {
    await db.schema.dropTableIfExists(table);
  }
}
