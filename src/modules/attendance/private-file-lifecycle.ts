import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';

export class PrivateFileLifecycle {
  constructor(private readonly db: Knex) {}

  async purgeExpiredGrants(now = new Date(), limit = 100): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Invalid grant batch size');
    return this.db.transaction(async (tx) => {
      const rows = await tx<{ id: string }>('photo_download_grants').select('id').where('expires_at', '<', now).orderBy('expires_at').limit(limit).forUpdate();
      if (rows.length === 0) return 0;
      await tx('photo_download_grants').whereIn('id', rows.map((row) => row.id)).delete();
      await tx('audit_events').insert({ actor_user_id: null, action: 'photo.grants_expired', entity_type: 'retention_batch', entity_id: randomUUID(), before_state: null, after_state: JSON.stringify({ count: rows.length }), reason: 'Expired download grants', request_id: null });
      return rows.length;
    });
  }
}
