import type { Knex } from 'knex';

export async function up(db: Knex): Promise<void> {
  // Legacy rows have no recorded completion instant. The last job update is a
  // conservative, documented proxy; production use remains disabled.
  await db('jobs').where('job_state', 'completed').whereNull('completed_at').update({ completed_at: db.ref('updated_at') });
}

export async function down(): Promise<void> {
  // Preserve completion evidence once written; reversing it would erase history.
}
