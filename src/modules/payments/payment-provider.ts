import { createHmac, timingSafeEqual } from 'node:crypto';

export interface ProviderPayment {
  reference: string;
  amountMinor: number;
  currency: string;
  merchantContext: string;
  status: 'pending' | 'success' | 'failed';
  transactionId?: string;
}

export interface PaymentProvider {
  readonly name: string;
  readonly merchantContext: string;
  initialize(input: { reference: string; amountMinor: number; currency: 'GHS'; email: string; method: 'momo' | 'card'; returnUrl: string; bookingId: string }): Promise<{ checkoutUrl: string }>;
  verify(reference: string): Promise<ProviderPayment>;
  refund(input: { reference: string; amountMinor: number; operationId: string }): Promise<'success' | 'pending' | 'failed'>;
  verifyRefund(operationId: string): Promise<{ status: 'success' | 'pending' | 'failed' | 'missing'; amountMinor?: number; currency?: string; transactionReference?: string }>;
  verifyWebhook(raw: Buffer, legacySignature: string | undefined, timestampedSignature?: string): boolean;
  webhookReference(raw: Buffer): string;
}

type PaystackFailureCategory = 'ip_not_allowed' | 'key_not_permitted' | 'account_restricted'
  | 'currency_not_supported' | 'channel_not_available' | 'invalid_email'
  | 'invalid_callback' | 'unclassified';

function classifyPaystackFailure(body: unknown): PaystackFailureCategory {
  if (typeof body !== 'object' || body === null || !('message' in body) || typeof body.message !== 'string') return 'unclassified';
  const message = body.message.toLowerCase();
  if (/\b(ip address|ip|whitelist|allowlist)\b/.test(message)) return 'ip_not_allowed';
  if (/\b(email|e-mail)\b/.test(message)) return 'invalid_email';
  if (/\b(callback|return url|redirect url)\b/.test(message)) return 'invalid_callback';
  if (/\b(key|permission|permitted|scope|unauthorized)\b/.test(message)) return 'key_not_permitted';
  if (/\b(currency|ghs|country)\b/.test(message)) return 'currency_not_supported';
  if (/\b(channel|mobile.money|momo|card)\b/.test(message)) return 'channel_not_available';
  if (/\b(account|business|merchant|integration|activated|disabled|suspended)\b/.test(message)) return 'account_restricted';
  return 'unclassified';
}

export class PaystackHttpError extends Error {
  constructor(readonly status: number, readonly category: PaystackFailureCategory) {
    super('Paystack request failed');
    this.name = 'PaystackHttpError';
  }
}

export function validHmac(raw: Buffer, signature: string | undefined, secret: string): boolean {
  if (signature === undefined || !/^[a-f0-9]{128}$/i.test(signature)) return false;
  const expected = createHmac('sha512', secret).update(raw).digest();
  const actual = Buffer.from(signature, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function validPaystackSignature(raw: Buffer, header: string | undefined, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (header === undefined) return false;
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === 't') {
      if (timestamp !== undefined || !/^\d+$/.test(value)) return false;
      timestamp = Number(value);
    } else if (key === 'v1') {
      const colon = value.indexOf(':');
      if (colon > 0) signatures.push(value.slice(colon + 1));
    }
  }
  if (timestamp === undefined || !Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > 300 || signatures.length === 0) return false;
  const expected = createHmac('sha512', secret).update(`${timestamp}.`).update(raw).digest();
  return signatures.some((signature) => /^[0-9a-f]{128}$/.test(signature) && timingSafeEqual(expected, Buffer.from(signature, 'hex')));
}

export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  readonly merchantContext = 'local-test-merchant';
  private readonly payments = new Map<string, ProviderPayment>();
  public constructor(private readonly secret: string) {}

  initialize(input: Parameters<PaymentProvider['initialize']>[0]): Promise<{ checkoutUrl: string }> {
    this.payments.set(input.reference, {
      reference: input.reference, amountMinor: input.amountMinor, currency: input.currency,
      merchantContext: this.merchantContext, status: 'pending'
    });
    return Promise.resolve({ checkoutUrl: `https://example.test/checkout/${encodeURIComponent(input.reference)}` });
  }

  verify(reference: string): Promise<ProviderPayment> {
    const payment = this.payments.get(reference);
    if (payment === undefined) throw new Error('Unknown fake payment');
    return Promise.resolve(payment);
  }

  refund(): Promise<'success' | 'pending' | 'failed'> { return Promise.resolve('success'); }
  verifyRefund(): ReturnType<PaymentProvider['verifyRefund']> { return Promise.resolve({ status: 'missing' }); }
  verifyWebhook(raw: Buffer, signature: string | undefined): boolean { return validHmac(raw, signature, this.secret); }
  webhookReference(raw: Buffer): string {
    const event: unknown = JSON.parse(raw.toString('utf8'));
    if (typeof event !== 'object' || event === null || !('reference' in event) || typeof event.reference !== 'string') throw new Error('Invalid event');
    return event.reference;
  }
  /** Test-only provider state; webhook content never changes verification results. */
  setVerified(payment: ProviderPayment): void { this.payments.set(payment.reference, payment); }
  setVerifiedAt(reference: string, payment: ProviderPayment): void { this.payments.set(reference, payment); }
}

export class PaystackProvider implements PaymentProvider {
  readonly name = 'paystack';
  public constructor(readonly merchantContext: string, private readonly secret: string, private readonly webhookSecret?: string) {}

  private async call(path: string, init?: RequestInit): Promise<unknown> {
    const response = await fetch(`https://api.paystack.co${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json', ...init?.headers },
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
      let body: unknown;
      try { body = await response.json(); } catch { body = undefined; }
      throw new PaystackHttpError(response.status, classifyPaystackFailure(body));
    }
    return response.json();
  }

  async initialize(input: Parameters<PaymentProvider['initialize']>[0]): Promise<{ checkoutUrl: string }> {
    const result = await this.call('/transaction/initialize', { method: 'POST', body: JSON.stringify({
      email: input.email, amount: input.amountMinor, currency: input.currency, reference: input.reference,
      callback_url: input.returnUrl, channels: [input.method === 'momo' ? 'mobile_money' : 'card'],
      metadata: { merchantContext: this.merchantContext, bookingId: input.bookingId }
    }) }) as { status?: boolean; data?: { authorization_url?: string } };
    if (result.status !== true || !result.data?.authorization_url?.startsWith('https://')) throw new Error('Invalid Paystack initialize response');
    return { checkoutUrl: result.data.authorization_url };
  }

  async verify(reference: string): Promise<ProviderPayment> {
    const result = await this.call(`/transaction/verify/${encodeURIComponent(reference)}`) as {
      status?: boolean; data?: { reference?: string; amount?: number; currency?: string; status?: string; id?: number; metadata?: { merchantContext?: string } }
    };
    const data = result.data;
    if (result.status !== true || data === undefined || !Number.isSafeInteger(data.amount)) throw new Error('Invalid Paystack verify response');
    return {
      reference: data.reference ?? '', amountMinor: data.amount!, currency: data.currency as 'GHS',
      merchantContext: data.metadata?.merchantContext ?? '',
      status: data.status === 'success' ? 'success' : data.status === 'failed' ? 'failed' : 'pending',
      ...(data.id === undefined ? {} : { transactionId: String(data.id) })
    };
  }

  async refund(input: Parameters<PaymentProvider['refund']>[0]): Promise<'success' | 'pending' | 'failed'> {
    const result = await this.call('/refund', { method: 'POST', body: JSON.stringify({
      transaction: input.reference, amount: input.amountMinor, reference: input.operationId
    }) }) as { status?: boolean };
    if (result.status !== true) return 'failed';
    // Confirm final refund amount, currency and transaction via an independent lookup.
    return 'pending';
  }

  async verifyRefund(operationId: string) {
    const result = await this.call(`/refund?reference=${encodeURIComponent(operationId)}`) as {
      status?: boolean; data?: Array<{ reference?: string; status?: string; amount?: number; currency?: string; transaction_reference?: string; transaction?: number }>
    };
    const data = result.data?.find((row) => row.reference === operationId);
    if (result.status !== true || data === undefined) return { status: 'missing' as const };
    return { status: data.status === 'processed' ? 'success' as const : data.status === 'failed' ? 'failed' as const : 'pending' as const,
      ...(data.amount === undefined ? {} : { amountMinor: data.amount }),
      ...(data.currency === undefined ? {} : { currency: data.currency }),
      ...(data.transaction_reference === undefined && data.transaction === undefined ? {} : { transactionReference: data.transaction_reference ?? String(data.transaction) }) };
  }

  verifyWebhook(raw: Buffer, legacySignature: string | undefined, timestampedSignature?: string): boolean {
    if (timestampedSignature !== undefined && this.webhookSecret !== undefined) {
      return validPaystackSignature(raw, timestampedSignature, this.webhookSecret);
    }
    return validHmac(raw, legacySignature, this.secret);
  }
  webhookReference(raw: Buffer): string {
    const event = JSON.parse(raw.toString('utf8')) as { event?: string; data?: { reference?: string; transaction_reference?: string } };
    if (typeof event.event !== 'string' || event.event.length === 0) throw new Error('Invalid event');
    if (event.event === 'charge.success') {
      if (typeof event.data?.reference !== 'string') throw new Error('Invalid charge event');
      return event.data.reference;
    }
    if (event.event.startsWith('refund.')) {
      if (typeof event.data?.transaction_reference !== 'string') throw new Error('Invalid refund event');
      return event.data.transaction_reference;
    }
    return '__ignored__';
  }
}
