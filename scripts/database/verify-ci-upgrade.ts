import { createDatabase } from '../../src/database/connection.js';

const url = process.env.CI_UPGRADE_DATABASE_URL;
if (process.env.CI !== 'true' || process.env.NODE_ENV !== 'test' || !url) throw new Error('CI-only upgrade drill');
const parsed = new URL(url);
if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/ahoden_elite_clean_upgrade') throw new Error('Unexpected upgrade database target');
const database = createDatabase(url);
try {
  for (let step = 0; step < 11; step++) await database.migrate.up();
  const prior = await database.migrate.list() as [string[], string[]];
  if (prior[0].length !== 11) throw new Error('Expected eleven applied migrations before upgrade');
  const result = await database.migrate.latest() as [number, string[]];
  if (result[1].length !== 2 || !result[1].some((name) => name.includes('202612130012')) || !result[1].some((name) => name.includes('202612150013'))) throw new Error('Expected migrations 012 and 013 upgrade');
  const applied = await database.migrate.list() as [string[], string[]];
  if (applied[0].length !== 13 || !(await database.schema.hasColumn('customer_addresses', 'deleted_at')) || !(await database.schema.hasTable('customer_notifications')) || !(await database.schema.hasTable('contact_submissions')) || !(await database.schema.hasTable('customer_email_outbox'))) throw new Error('Upgrade migration or schema mismatch');
  process.stdout.write('MySQL upgrade path 001-011 to 013 passed.\n');
} finally {
  await database.destroy();
}
