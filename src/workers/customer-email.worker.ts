import type { Knex } from 'knex';

export interface EmailAdapter {
  send(input: { id: string; to: string; subject: string; text: string }): Promise<void>;
}

export class ResendEmailAdapter implements EmailAdapter {
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send(input: { id: string; to: string; subject: string; text: string }): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `ahoden:${input.id}` },
      body: JSON.stringify({ from: this.from, to: [input.to], subject: input.subject, text: input.text }),
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) throw new Error(`Email provider returned ${response.status}`);
  }
}

interface Row { id: string; kind: 'booking_notice' | 'contact_submission'; customer_user_id: string | null; contact_submission_id: string | null; attempts: number }

export class CustomerEmailWorker {
  constructor(private readonly db: Knex, private readonly adapter: EmailAdapter, private readonly contactInbox: string) {}

  async process(limit = 25): Promise<number> {
    const rows = await this.db<Row>('customer_email_outbox').where('status', 'pending').where('next_attempt_at', '<=', new Date()).orderBy('created_at').limit(limit);
    for (const row of rows) {
      const claimed = await this.db('customer_email_outbox').where({ id: row.id, status: 'pending' }).where('next_attempt_at', '<=', new Date()).update({ next_attempt_at: new Date(Date.now() + 60_000) });
      if (claimed !== 1) continue;
      try {
        let to: string;
        let subject: string;
        let message: string;
        if (row.kind === 'contact_submission') {
          const contact = await this.db<{ name: string; email: string; subject: string; message: string }>('contact_submissions').where('id', row.contact_submission_id).first();
          if (!contact) throw new Error('Missing contact submission');
          to = this.contactInbox;
          subject = `Contact form: ${contact.subject}`;
          message = `From: ${contact.name} <${contact.email}>\n\n${contact.message}`;
        } else {
          const user = await this.db<{ email: string }>('users').where('id', row.customer_user_id).where('role', 'customer').where('status', 'active').first('email');
          if (!user) throw new Error('Missing active customer');
          to = user.email;
          subject = 'Your Ahoden booking was created';
          message = 'Your booking is awaiting payment. Sign in to view its current status.';
        }
        await this.adapter.send({ id: row.id, to, subject, text: message });
        await this.db.transaction(async (tx) => {
          await tx('customer_email_outbox').where({ id: row.id, status: 'pending' }).update({ status: 'delivered', delivered_at: tx.fn.now(), attempts: row.attempts + 1 });
          if (row.kind === 'contact_submission') await tx('contact_submissions').where({ id: row.contact_submission_id }).update({ status: 'delivered' });
        });
      } catch {
        const attempts = row.attempts + 1;
        await this.db.transaction(async (tx) => {
          await tx('customer_email_outbox').where({ id: row.id, status: 'pending' }).update({ status: attempts >= 5 ? 'dead' : 'pending', attempts, next_attempt_at: new Date(Date.now() + Math.min(3_600_000, 2 ** attempts * 30_000)) });
          if (row.kind === 'contact_submission' && attempts >= 5) await tx('contact_submissions').where({ id: row.contact_submission_id }).update({ status: 'delivery_failed' });
        });
      }
    }
    return rows.length;
  }
}
