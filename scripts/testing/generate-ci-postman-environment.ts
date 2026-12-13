import { readFile, writeFile } from 'node:fs/promises';
import { createDatabase } from '../../src/database/connection.js';
import { loadEnvironment } from '../../src/config/environment.js';
import { signToken } from '../../src/security/auth-crypto.js';

if (process.env.CI !== 'true' || process.env.NODE_ENV !== 'test') throw new Error('CI test-only token fixture');
const environment = loadEnvironment();
if (new URL(environment.databaseUrl).pathname !== '/ahoden_elite_clean_test') throw new Error('Unexpected CI database');
const db = createDatabase(environment.databaseUrl);
try {
  const owner = await db<{ id: string }>('users').select('id').where('role', 'owner').andWhere('status', 'active').first();
  const manager = await db<{ id: string }>('users').select('id').where('role', 'manager').andWhere('status', 'active').first();
  if (!owner || !manager) throw new Error('Missing CI role fixtures');
  const template = JSON.parse(await readFile('postman/Ahoden_Local.environment.json', 'utf8')) as { values: { key: string; value: string }[] };
  for (const item of template.values) {
    if (item.key === 'ownerAccessToken') item.value = signToken({ sub: owner.id, role: 'owner', purpose: 'access' }, environment.accessTokenSecret, 3600);
    if (item.key === 'managerAccessToken') item.value = signToken({ sub: manager.id, role: 'manager', purpose: 'access' }, environment.accessTokenSecret, 3600);
  }
  await writeFile('/tmp/ahoden-m11-postman.environment.json', JSON.stringify(template), { mode: 0o600 });
} finally {
  await db.destroy();
}
