import { loadDotenvFiles, loadEnvironment } from '../../src/config/environment.js';
import { createDatabase } from '../../src/database/connection.js';
import { PrivateFileLifecycle } from '../../src/modules/attendance/private-file-lifecycle.js';
import { ReportsOutboxWorker } from '../../src/workers/reports-outbox.worker.js';

loadDotenvFiles();
const environment = loadEnvironment();
if (environment.nodeEnv === 'production') throw new Error('Production retention requires a separately reviewed release gate.');
const database = createDatabase(environment.databaseUrl);
try {
  const result = await new ReportsOutboxWorker(database).enforceRetention();
  const grants = await new PrivateFileLifecycle(database).purgeExpiredGrants();
  process.stdout.write(`Retention batch: ${result.reports} reports, ${result.summaries} weekly summaries, ${grants} expired photo grants\n`);
} finally {
  await database.destroy();
}
