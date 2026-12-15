import type { Environment } from '../../src/config/environment.js';

export function testEnvironment(overrides: Partial<Environment> = {}): Environment {
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 3001,
    logLevel: 'silent',
    databaseUrl: 'mysql://test_app:local-only@127.0.0.1:3306/ahoden_elite_clean_test',
    migrationDatabaseUrl:
      'mysql://test_migrator:local-only@127.0.0.1:3306/ahoden_elite_clean_test',
    corsOrigins: ['http://localhost:5173'],
    trustProxy: false,
    bodyLimit: '100kb',
    allowTestDatabaseReset: true,
    testDatabaseAllowedHosts: ['127.0.0.1', 'localhost', 'mysql'],
    accessTokenSecret: 'test-only-access-token-secret-32-bytes-minimum',
    mfaEncryptionKey: Buffer.alloc(32, 7).toString('base64'),
    ownerBootstrapToken: 'test-only-owner-bootstrap-token',
    accessTokenTtlSeconds: 900,
    refreshTokenTtlDays: 30,
    quoteTtlSeconds: 900,
    bookingReservationTtlSeconds: 900,
    catalogueProductionActivationEnabled: false,
    paymentProvider: 'fake',
    paymentsProductionEnabled: false,
    customerEmailDeliveryEnabled: false,
    ...overrides
  };
}

