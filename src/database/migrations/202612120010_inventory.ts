import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.createTable('supply_items', t => {
    t.uuid('id').primary(); t.string('name', 120).notNullable(); t.enum('unit', ['litre', 'kilogram', 'piece']).notNullable();
    t.decimal('low_stock_threshold', 18, 3).notNullable().defaultTo(0); t.decimal('unusual_use_threshold', 18, 3).nullable();
    t.boolean('active').notNullable().defaultTo(true); t.uuid('created_by').notNullable().references('id').inTable('users');
    t.dateTime('created_at').notNullable();
  });
  await db.schema.createTable('stock_movements', t => {
    t.uuid('id').primary(); t.uuid('item_id').notNullable().references('id').inTable('supply_items');
    t.uuid('job_id').nullable().references('id').inTable('jobs'); t.uuid('actor_user_id').notNullable().references('id').inTable('users');
    t.enum('kind', ['receipt', 'usage', 'adjustment', 'reversal']).notNullable();
    t.decimal('quantity_delta', 18, 3).notNullable(); t.string('unit', 16).notNullable();
    t.uuid('reverses_movement_id').nullable().references('id').inTable('stock_movements').unique();
    t.string('reason', 255).nullable(); t.string('idempotency_key', 200).notNullable(); t.string('request_hash', 64).notNullable();
    t.dateTime('created_at').notNullable(); t.unique(['actor_user_id', 'idempotency_key']); t.index(['item_id', 'created_at']); t.index(['job_id', 'item_id']);
  });
  await db.schema.createTable('stock_alerts', t => {
    t.uuid('id').primary(); t.uuid('item_id').notNullable().references('id').inTable('supply_items');
    t.enum('kind', ['low_stock', 'unusual_use']).notNullable(); t.uuid('job_id').nullable().references('id').inTable('jobs');
    t.dateTime('opened_at').notNullable(); t.dateTime('resolved_at').nullable();
    t.string('open_key', 100).nullable().unique(); t.index(['item_id', 'kind', 'resolved_at']);
  });
  await db.schema.createTable('equipment', t => {
    t.uuid('id').primary(); t.string('name', 120).notNullable(); t.string('asset_tag', 80).notNullable().unique();
    t.uuid('created_by').notNullable().references('id').inTable('users'); t.dateTime('created_at').notNullable();
  });
  await db.schema.createTable('equipment_assignments', t => {
    t.uuid('id').primary(); t.uuid('equipment_id').notNullable().references('id').inTable('equipment');
    t.uuid('cleaner_user_id').notNullable().references('id').inTable('users'); t.uuid('job_id').nullable().references('id').inTable('jobs');
    t.uuid('assigned_by').notNullable().references('id').inTable('users'); t.dateTime('assigned_at').notNullable();
    t.dateTime('returned_at').nullable(); t.uuid('returned_by').nullable().references('id').inTable('users');
    t.string('open_key', 100).nullable().unique();
  });
  await db.schema.createTable('equipment_issue_reports', t => {
    t.uuid('id').primary(); t.uuid('equipment_id').notNullable().references('id').inTable('equipment');
    t.uuid('assignment_id').notNullable().references('id').inTable('equipment_assignments');
    t.uuid('reported_by').notNullable().references('id').inTable('users'); t.enum('type', ['damaged', 'missing']).notNullable();
    t.string('description', 2000).notNullable(); t.dateTime('created_at').notNullable();
  });
  for (const table of ['stock_movements', 'equipment_issue_reports']) {
    await db.raw(`CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
    await db.raw(`CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${table} is append-only'`);
  }
}

export async function down(db: Knex): Promise<void> {
  for (const table of ['stock_movements', 'equipment_issue_reports']) {
    await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_update`); await db.raw(`DROP TRIGGER IF EXISTS ${table}_no_delete`);
  }
  for (const table of ['equipment_issue_reports', 'equipment_assignments', 'equipment', 'stock_alerts', 'stock_movements', 'supply_items']) await db.schema.dropTableIfExists(table);
}
