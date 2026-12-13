import type { Knex } from 'knex';

export class AuditRepository {
  constructor(private readonly db: Knex) {}

  async list(page: number, pageSize: number) {
    return this.db('audit_events')
      .select('id', 'actor_user_id', 'action', 'entity_type', 'entity_id', 'request_id', 'created_at')
      .orderBy('id', 'desc').limit(pageSize).offset((page - 1) * pageSize);
  }
}
