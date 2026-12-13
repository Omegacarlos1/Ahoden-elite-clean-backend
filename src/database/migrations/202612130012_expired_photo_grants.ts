import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  await db.schema.alterTable('photo_download_grants', (table) => table.index('expires_at', 'photo_grants_expiry_idx'));
  await db.raw('DROP TRIGGER IF EXISTS photo_download_grants_no_delete');
  await db.raw("CREATE TRIGGER photo_download_grants_no_delete BEFORE DELETE ON photo_download_grants FOR EACH ROW BEGIN IF OLD.expires_at >= UTC_TIMESTAMP() THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'active photo grants cannot be deleted'; END IF; END");
}

export async function down(db: Knex): Promise<void> {
  await db.raw('DROP TRIGGER IF EXISTS photo_download_grants_no_delete');
  await db.raw("CREATE TRIGGER photo_download_grants_no_delete BEFORE DELETE ON photo_download_grants FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'photo_download_grants is append-only'");
  await db.schema.alterTable('photo_download_grants', (table) => table.dropIndex('expires_at', 'photo_grants_expiry_idx'));
}
