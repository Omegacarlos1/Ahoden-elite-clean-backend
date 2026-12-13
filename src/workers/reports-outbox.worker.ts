import { randomUUID } from 'node:crypto';
import PDFDocument from 'pdfkit';
import type { Knex } from 'knex';
import { ReportsService } from '../modules/reports/reports.service.js';

export interface NotificationAdapter { deliver(input: { id: string; recipientUserId: string; event: string; payload: unknown }): Promise<void> }
export const localNotificationAdapter: NotificationAdapter = { async deliver() {} };

export class ReportsOutboxWorker {
  constructor(private readonly db: Knex, private readonly adapter: NotificationAdapter = localNotificationAdapter,
    private readonly publish?: (recipientUserId: string, event: string, payload: unknown) => Promise<void>) {}

  async enforceRetention(now = new Date(), limit = 100): Promise<{ reports: number; summaries: number }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Invalid retention batch size');
    const cutoff = new Date(now);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 8);
    return this.db.transaction(async (tx) => {
      const reports = await tx<{ id: string }>('report_requests').select('id').where('created_at', '<', cutoff).orderBy('created_at').limit(limit).forUpdate();
      const summaries = await tx<{ id: string }>('delivery_outbox').select('id').where('event_type', 'weekly.summary').andWhere('created_at', '<', cutoff).orderBy('created_at').limit(limit).forUpdate();
      if (reports.length) await tx('report_requests').whereIn('id', reports.map((row) => row.id)).delete();
      if (summaries.length) await tx('delivery_outbox').whereIn('id', summaries.map((row) => row.id)).delete();
      if (reports.length || summaries.length) await tx('audit_events').insert({ actor_user_id: null, action: 'retention.purged', entity_type: 'retention_batch', entity_id: randomUUID(), before_state: null, after_state: JSON.stringify({ reports: reports.length, summaries: summaries.length, cutoff: cutoff.toISOString() }), reason: 'Approved eight-month report retention', request_id: null });
      return { reports: reports.length, summaries: summaries.length };
    });
  }

  async queueWeeklySummary(now = new Date()): Promise<number> {
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    end.setUTCDate(end.getUTCDate() - ((end.getUTCDay() + 6) % 7));
    const start = new Date(end.valueOf() - 7 * 86_400_000);
    if (end > now) return 0;
    const owners = await this.db<{ id: string }>('users').select('id').where('role', 'owner').andWhere('status', 'active');
    if (owners.length === 0) return 0;
    const summary = await new ReportsService(this.db).ownerDashboard({ from: start, toExclusive: end });
    let queued = 0;
    for (const owner of owners) {
      const key = `weekly:${start.toISOString().slice(0, 10)}:${owner.id}`;
      const existing: unknown = await this.db('delivery_outbox').where('dedupe_key', key).first();
      if (existing) continue;
      await this.db('delivery_outbox').insert({ id: randomUUID(), event_type: 'weekly.summary', aggregate_type: 'user', aggregate_id: owner.id,
        recipient_user_id: owner.id, dedupe_key: key, payload_json: JSON.stringify({ from: start.toISOString().slice(0, 10), toExclusive: end.toISOString().slice(0, 10), summary }) });
      queued++;
    }
    return queued;
  }

  async processReports(limit = 10): Promise<number> {
    const rows = await this.db<{ id: string; period_start: Date; period_end: Date; owner_user_id: string; attempts: number }>('report_requests')
      .where('status', 'queued').andWhere('next_attempt_at', '<=', new Date()).orderBy('created_at').limit(limit);
    for (const row of rows) {
      try {
        const end = new Date(new Date(row.period_end).valueOf() - 1);
        const dashboard = await new ReportsService(this.db).ownerDashboard({ from: new Date(row.period_start), toExclusive: new Date(row.period_end) });
        const document = new PDFDocument({ autoFirstPage: true, info: { Title: 'Ahoden monthly owner report' } });
        const chunks: Buffer[] = [];
        document.on('data', (chunk: Buffer) => chunks.push(chunk));
        const finished = new Promise<Buffer>((resolve, reject) => { document.on('end', () => resolve(Buffer.concat(chunks))); document.on('error', reject); });
        document.fontSize(18).text('Ahoden Elite Clean owner report');
        document.fontSize(11).text(`Period: ${new Date(row.period_start).toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} (Africa/Accra)`);
        for (const [key, value] of Object.entries(dashboard)) document.text(`${key}: ${value}`);
        document.end();
        const bytes = await finished;
        await this.db.transaction(async (tx) => {
          const changed = await tx('report_requests').where({ id: row.id, status: 'queued' }).update({ status: 'completed', document_bytes: bytes, completed_at: tx.fn.now() });
          if (changed === 1) await tx('delivery_outbox').insert({ id: row.id, event_type: 'report.completed', aggregate_type: 'report', aggregate_id: row.id,
            recipient_user_id: row.owner_user_id, dedupe_key: `report.completed:${row.id}`, payload_json: JSON.stringify({ reportId: row.id }) });
        });
      } catch {
        const attempts = row.attempts + 1;
        await this.db('report_requests').where({ id: row.id, status: 'queued' }).update({ status: attempts >= 5 ? 'failed' : 'queued', attempts,
          next_attempt_at: new Date(Date.now() + Math.min(3_600_000, 2 ** attempts * 30_000)) });
      }
    }
    return rows.length;
  }

  async processOutbox(limit = 25): Promise<number> {
    const rows = await this.db<{ id: string; event_type: string; recipient_user_id: string; payload_json: string; attempts: number }>('delivery_outbox')
      .where('status', 'pending').andWhere('next_attempt_at', '<=', new Date()).orderBy('created_at').limit(limit);
    for (const row of rows) {
      const claimed = await this.db('delivery_outbox').where({ id: row.id, status: 'pending' }).andWhere('next_attempt_at', '<=', new Date())
        .update({ next_attempt_at: new Date(Date.now() + 60_000) });
      if (claimed !== 1) continue;
      const payload: unknown = JSON.parse(row.payload_json);
      try {
        await this.adapter.deliver({ id: row.id, recipientUserId: row.recipient_user_id, event: row.event_type, payload });
        const changed = await this.db('delivery_outbox').where({ id: row.id, status: 'pending' }).update({ status: 'delivered', delivered_at: this.db.fn.now(), attempts: row.attempts + 1, last_error_code: null });
        if (changed === 1) await this.publish?.(row.recipient_user_id, row.event_type, payload);
      } catch {
        const attempts = row.attempts + 1;
        await this.db('delivery_outbox').where({ id: row.id, status: 'pending' }).update({ status: attempts >= 5 ? 'dead' : 'pending', attempts, last_error_code: 'DELIVERY_FAILED', next_attempt_at: new Date(Date.now() + Math.min(3_600_000, 2 ** attempts * 30_000)) });
      }
    }
    return rows.length;
  }
}
