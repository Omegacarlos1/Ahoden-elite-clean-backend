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
  if (result[1].length !== 1 || !result[1][0]?.includes('202612130012')) throw new Error('Expected migration 012 upgrade');
  const applied = await database.migrate.list() as [string[], string[]];
  if (applied[0].length !== 12) throw new Error('Upgrade migration count mismatch');
  process.stdout.write('MySQL upgrade path 001-011 to 012 passed.\n');
} finally {
  await database.destroy();
}
