import { expect } from 'chai';

import { paymentReturnUrlAllowed } from '../../src/modules/payments/payments.routes.js';

describe('payment return URL policy', () => {
  const development = { nodeEnv: 'development' as const, corsOrigins: ['http://localhost:5173', 'https://preview.example'] };
  const production = { nodeEnv: 'production' as const, corsOrigins: ['http://localhost:5173', 'https://preview.example'] };

  it('accepts only configured local HTTP origins during development', () => {
    expect(paymentReturnUrlAllowed('http://localhost:5173/booking/1/payment', development)).to.equal(true);
    expect(paymentReturnUrlAllowed('http://127.0.0.1:5173/booking/1/payment', development)).to.equal(false);
    expect(paymentReturnUrlAllowed('http://localhost:5174/booking/1/payment', development)).to.equal(false);
    expect(paymentReturnUrlAllowed('http://evil.example/booking/1/payment', development)).to.equal(false);
    expect(paymentReturnUrlAllowed('http://localhost.evil.example/booking/1/payment', development)).to.equal(false);
  });

  it('keeps production returns HTTPS and origin restricted', () => {
    expect(paymentReturnUrlAllowed('https://preview.example/booking/1/payment', production)).to.equal(true);
    expect(paymentReturnUrlAllowed('http://localhost:5173/booking/1/payment', production)).to.equal(false);
    expect(paymentReturnUrlAllowed('https://evil.example/booking/1/payment', production)).to.equal(false);
    expect(paymentReturnUrlAllowed('https://preview.example@evil.example/booking/1/payment', production)).to.equal(false);
    expect(paymentReturnUrlAllowed('https://preview.example/booking/1/payment#token', production)).to.equal(false);
  });
});
