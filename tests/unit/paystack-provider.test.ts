import { createHmac } from 'node:crypto';
import { expect } from 'chai';

import { PaystackHttpError, PaystackProvider, validPaystackSignature } from '../../src/modules/payments/payment-provider.js';

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}
function requestBody(init: RequestInit | undefined): unknown {
  if (typeof init?.body !== 'string') throw new Error('Expected JSON string body');
  return JSON.parse(init.body) as unknown;
}

describe('provisional Paystack adapter contract', () => {
  const originalFetch = globalThis.fetch;
  const provider = new PaystackProvider('approved-test-merchant', 'test-only-provider-secret');
  afterEach(() => { globalThis.fetch = originalFetch; });

  it('initializes a hosted GHS MoMo checkout with server-owned fields', async () => {
    globalThis.fetch = (input, init) => {
      expect(requestUrl(input)).to.equal('https://api.paystack.co/transaction/initialize');
      const body = requestBody(init) as { amount: number; currency: string; reference: string; channels: string[]; metadata: { merchantContext: string } };
      expect(body.amount).to.equal(55000);
      expect(body.currency).to.equal('GHS');
      expect(body.reference).to.equal('aec_test_reference');
      expect(body.channels).to.deep.equal(['mobile_money']);
      expect(body.metadata.merchantContext).to.equal('approved-test-merchant');
      return Promise.resolve(Response.json({ status: true, data: { authorization_url: 'https://checkout.paystack.com/test' } }));
    };
    const result = await provider.initialize({ reference: 'aec_test_reference', amountMinor: 55000, currency: 'GHS',
      email: 'customer@example.test', method: 'momo', returnUrl: 'https://example.test/return', bookingId: 'booking-test-id' });
    expect(result.checkoutUrl).to.equal('https://checkout.paystack.com/test');
  });

  it('classifies Paystack rejection without exposing the response message', async () => {
    globalThis.fetch = () => Promise.resolve(Response.json({ status: false, message: 'This IP address is not on your whitelist; private@example.test' }, { status: 403 }));
    try {
      await provider.initialize({ reference: 'aec_test_reference', amountMinor: 55000, currency: 'GHS',
        email: 'customer@example.test', method: 'momo', returnUrl: 'https://example.test/return', bookingId: 'booking-test-id' });
      throw new Error('Expected checkout initialization to fail');
    } catch (error) {
      expect(error).to.be.instanceOf(PaystackHttpError);
      expect((error as PaystackHttpError).status).to.equal(403);
      expect((error as PaystackHttpError).category).to.equal('ip_not_allowed');
      expect(JSON.stringify(error)).not.to.include('private@example.test');
    }
  });

  it('uses an unclassified category when Paystack returns an unrecognized response', async () => {
    globalThis.fetch = () => Promise.resolve(new Response('<html>Forbidden</html>', { status: 403 }));
    try {
      await provider.initialize({ reference: 'aec_test_reference', amountMinor: 55000, currency: 'GHS',
        email: 'customer@example.test', method: 'momo', returnUrl: 'https://example.test/return', bookingId: 'booking-test-id' });
      throw new Error('Expected checkout initialization to fail');
    } catch (error) {
      expect(error).to.be.instanceOf(PaystackHttpError);
      expect((error as PaystackHttpError).category).to.equal('unclassified');
    }
  });

  it('does not mistake an invalid email address for an IP restriction', async () => {
    globalThis.fetch = () => Promise.resolve(Response.json({ status: false, message: 'Invalid email address' }, { status: 400 }));
    try {
      await provider.initialize({ reference: 'aec_test_reference', amountMinor: 55000, currency: 'GHS',
        email: 'customer@example.test', method: 'momo', returnUrl: 'https://example.test/return', bookingId: 'booking-test-id' });
      throw new Error('Expected checkout initialization to fail');
    } catch (error) {
      expect(error).to.be.instanceOf(PaystackHttpError);
      expect((error as PaystackHttpError).category).to.equal('invalid_email');
    }
  });

  it('maps independent verification and validates exact raw webhook bytes', async () => {
    globalThis.fetch = (input) => {
      expect(requestUrl(input)).to.equal('https://api.paystack.co/transaction/verify/aec_test_reference');
      return Promise.resolve(Response.json({ status: true, data: { reference: 'aec_test_reference', amount: 55000,
        currency: 'GHS', status: 'success', id: 12345, metadata: { merchantContext: 'approved-test-merchant' } } }));
    };
    const payment = await provider.verify('aec_test_reference');
    expect(payment).to.include({ reference: 'aec_test_reference', amountMinor: 55000, currency: 'GHS', merchantContext: 'approved-test-merchant', status: 'success' });
    const raw = Buffer.from('{"event":"charge.success","data":{"reference":"aec_test_reference"}}');
    const signature = createHmac('sha512', 'test-only-provider-secret').update(raw).digest('hex');
    expect(provider.verifyWebhook(raw, signature)).to.equal(true);
    // Paystack can send both headers before a signing secret is configured.
    expect(provider.verifyWebhook(raw, signature, 't=1,v1=whk_test:invalid')).to.equal(true);
    expect(provider.verifyWebhook(raw, undefined, 't=1,v1=whk_test:invalid')).to.equal(false);
    expect(provider.verifyWebhook(raw, '0'.repeat(128), 't=1,v1=whk_test:invalid')).to.equal(false);
    expect(provider.verifyWebhook(Buffer.from('changed'), signature)).to.equal(false);
    expect(provider.webhookReference(raw)).to.equal('aec_test_reference');
    expect(provider.webhookReference(Buffer.from('{"event":"refund.processed","data":{"transaction_reference":"aec_test_reference"}}'))).to.equal('aec_test_reference');
    expect(provider.webhookReference(Buffer.from('{"event":"ping","data":{}}'))).to.equal('__ignored__');
  });

  it('verifies current timestamped Paystack signatures and rejects stale or altered events', () => {
    const raw = Buffer.from('{"event":"charge.success","data":{"reference":"aec_test_reference"}}');
    const now = Math.floor(Date.now() / 1000);
    const secret = 'whsec_test-signing-secret';
    const digest = createHmac('sha512', secret).update(`${now}.`).update(raw).digest('hex');
    const header = `t=${now},v1=whk_test:${digest}`;
    const currentProvider = new PaystackProvider('approved-test-merchant', 'test-only-provider-secret', secret);
    expect(validPaystackSignature(raw, header, secret, now)).to.equal(true);
    expect(currentProvider.verifyWebhook(raw, undefined, header)).to.equal(true);
    const legacySignature = createHmac('sha512', 'test-only-provider-secret').update(raw).digest('hex');
    expect(currentProvider.verifyWebhook(raw, legacySignature, `t=${now},v1=whk_test:${'0'.repeat(128)}`)).to.equal(false);
    expect(validPaystackSignature(raw, header, secret, now + 301)).to.equal(false);
    expect(currentProvider.verifyWebhook(Buffer.from('changed'), undefined, header)).to.equal(false);
    expect(currentProvider.verifyWebhook(raw, undefined, `t=${now},v1=whk_test:${'0'.repeat(128)}`)).to.equal(false);
  });

  it('requires a separate refund lookup before treating a Paystack response as completed', async () => {
    let calls = 0;
    globalThis.fetch = (input, init) => {
      calls++;
      if (calls === 1) {
        expect(requestUrl(input)).to.equal('https://api.paystack.co/refund');
        const body = requestBody(init) as { transaction: string; amount: number; reference: string };
        expect(body).to.deep.equal({ transaction: 'aec_test_reference', amount: 10000, reference: 'refund-test-001' });
        return Promise.resolve(Response.json({ status: true, data: { status: 'processed' } }));
      }
      expect(requestUrl(input)).to.equal('https://api.paystack.co/refund?reference=refund-test-001');
      return Promise.resolve(Response.json({ status: true, data: [{ reference: 'refund-test-001', status: 'processed', amount: 10000,
        currency: 'GHS', transaction: 12345 }] }));
    };
    expect(await provider.refund({ reference: 'aec_test_reference', amountMinor: 10000, operationId: 'refund-test-001' })).to.equal('pending');
    expect(await provider.verifyRefund('refund-test-001')).to.deep.equal({ status: 'success', amountMinor: 10000, currency: 'GHS', transactionReference: '12345' });
  });
});
