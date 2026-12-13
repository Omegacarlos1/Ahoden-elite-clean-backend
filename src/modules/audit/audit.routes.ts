import { Router } from 'express';
import type { Knex } from 'knex';
import type { Environment } from '../../config/environment.js';
import { parsePagination } from '../../config/pagination.js';
import { createAuthenticator } from '../../security/authentication.js';
import { AuditRepository } from './audit.repository.js';

export function createAuditRouter(db: Knex, environment: Environment): Router {
  const router = Router();
  const auth = createAuthenticator(db, environment);
  const repository = new AuditRepository(db);
  router.get('/owner/audit-events', (request, response, next) => {
    void (async () => {
      await auth.requireOwner(request);
      const page = parsePagination(request.query);
      response.set('Cache-Control', 'private, no-store').json({ data: await repository.list(page.page, page.pageSize), meta: { page: page.page, pageSize: page.pageSize } });
    })().catch(next);
  });
  return router;
}
