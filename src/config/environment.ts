import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().min(1).optional(),
    CORS_ORIGINS: z.string().min(1),
    TRUST_PROXY: z.enum(['true', 'false']).default('false'),
    BODY_LIMIT: z.string().regex(/^\d+(?:b|kb|mb)$/i).default('100kb'),
    ALLOW_TEST_DATABASE_RESET: z.enum(['true', 'false']).optional(),
    TEST_DATABASE_ALLOWED_HOSTS: z.string().optional(),
    PRODUCTION_DATABASE_URL: z.string().optional(),
    ACCESS_TOKEN_SECRET: z.string().min(32),
    MFA_ENCRYPTION_KEY: z.string().refine((value) => {
      try { return Buffer.from(value, 'base64').length === 32; } catch { return false; }
    }, 'must be a base64-encoded 32-byte key'),
    OWNER_BOOTSTRAP_TOKEN: z.string().min(24),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    QUOTE_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    BOOKING_RESERVATION_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    CATALOGUE_PRODUCTION_ACTIVATION_ENABLED: z.enum(['true', 'false']).default('false')
    ,PAYMENT_PROVIDER: z.enum(['fake', 'paystack']).default('fake')
    ,PAYSTACK_SECRET_KEY: z.string().min(1).optional()
    ,PAYSTACK_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional()
    ,PAYMENT_MERCHANT_CONTEXT: z.string().min(1).optional()
    ,PAYMENTS_PRODUCTION_ENABLED: z.enum(['true', 'false']).default('false')
    ,CUSTOMER_EMAIL_DELIVERY_ENABLED: z.enum(['true', 'false']).default('false')
    ,RESEND_API_KEY: z.string().min(1).optional()
    ,EMAIL_FROM: z.string().email().optional()
    ,CONTACT_INBOX: z.string().email().optional()
  })
  .superRefine((value, context) => {
    for (const [field, candidate] of [
      ['DATABASE_URL', value.DATABASE_URL],
      ['MIGRATION_DATABASE_URL', value.MIGRATION_DATABASE_URL],
      ['PRODUCTION_DATABASE_URL', value.PRODUCTION_DATABASE_URL]
    ] as const) {
      if (candidate === undefined) {
        continue;
      }

      try {
        const parsed = new URL(candidate);
        if (!['mysql:', 'mysql2:'].includes(parsed.protocol) || parsed.pathname.length <= 1) {
          throw new Error('Unsupported database URL');
        }
      } catch {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: 'must be a valid MySQL URL containing a database name'
        });
      }
    }

    const origins = value.CORS_ORIGINS.split(',').map((origin) => origin.trim());
    if (value.NODE_ENV === 'production' && origins.includes('*')) {
      context.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'cannot contain a wildcard in production'
      });
    }
    if (value.NODE_ENV === 'production' && value.PAYMENT_PROVIDER === 'fake') {
      context.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: 'fake provider is not allowed in production' });
    }
    if (value.PAYMENT_PROVIDER === 'paystack' && (!value.PAYSTACK_SECRET_KEY || !value.PAYMENT_MERCHANT_CONTEXT)) {
      context.addIssue({ code: 'custom', path: ['PAYSTACK_SECRET_KEY'], message: 'Paystack secret and merchant context are required' });
    }
    if (value.CUSTOMER_EMAIL_DELIVERY_ENABLED === 'true' && (!value.RESEND_API_KEY || !value.EMAIL_FROM || !value.CONTACT_INBOX || value.NODE_ENV === 'test')) {
      context.addIssue({ code: 'custom', path: ['CUSTOMER_EMAIL_DELIVERY_ENABLED'], message: 'email delivery requires Resend credentials, sender, inbox, and a non-test environment' });
    }
  });

export interface Environment {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  databaseUrl: string;
  migrationDatabaseUrl?: string;
  corsOrigins: string[];
  trustProxy: boolean;
  bodyLimit: string;
  allowTestDatabaseReset: boolean;
  testDatabaseAllowedHosts: string[];
  productionDatabaseUrl?: string;
  accessTokenSecret: string;
  mfaEncryptionKey: string;
  ownerBootstrapToken: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  quoteTtlSeconds: number;
  bookingReservationTtlSeconds: number;
  catalogueProductionActivationEnabled: boolean;
  paymentProvider: 'fake' | 'paystack';
  paystackSecretKey?: string;
  paystackWebhookSecret?: string;
  paymentMerchantContext?: string;
  paymentsProductionEnabled: boolean;
  customerEmailDeliveryEnabled: boolean;
  resendApiKey?: string;
  emailFrom?: string;
  contactInbox?: string;
}

export class ConfigurationError extends Error {
  public readonly fields: string[];

  public constructor(fields: string[]) {
    super(`Invalid environment configuration (${fields.join(', ')})`);
    this.name = 'ConfigurationError';
    this.fields = fields;
  }
}

export function loadDotenvFiles(nodeEnv = process.env.NODE_ENV): void {
  if (nodeEnv === 'test') {
    loadDotenv({ path: '.env.test.local', override: false, quiet: true });
  }

  loadDotenv({ path: '.env.local', override: false, quiet: true });
  loadDotenv({ path: '.env', override: false, quiet: true });
}

export function loadEnvironment(source: NodeJS.ProcessEnv = process.env): Environment {
  const result = environmentSchema.safeParse(source);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? 'environment')))];
    throw new ConfigurationError(fields);
  }

  const parsed = result.data;
  return {
    nodeEnv: parsed.NODE_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    ...(parsed.MIGRATION_DATABASE_URL === undefined
      ? {}
      : { migrationDatabaseUrl: parsed.MIGRATION_DATABASE_URL }),
    corsOrigins: parsed.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
    trustProxy: parsed.TRUST_PROXY === 'true',
    bodyLimit: parsed.BODY_LIMIT,
    allowTestDatabaseReset: parsed.ALLOW_TEST_DATABASE_RESET === 'true',
    testDatabaseAllowedHosts: (parsed.TEST_DATABASE_ALLOWED_HOSTS ?? '127.0.0.1,localhost')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    ...(parsed.PRODUCTION_DATABASE_URL === undefined
      ? {}
      : { productionDatabaseUrl: parsed.PRODUCTION_DATABASE_URL }),
    accessTokenSecret: parsed.ACCESS_TOKEN_SECRET,
    mfaEncryptionKey: parsed.MFA_ENCRYPTION_KEY,
    ownerBootstrapToken: parsed.OWNER_BOOTSTRAP_TOKEN,
    accessTokenTtlSeconds: parsed.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlDays: parsed.REFRESH_TOKEN_TTL_DAYS,
    quoteTtlSeconds: parsed.QUOTE_TTL_SECONDS,
    bookingReservationTtlSeconds: parsed.BOOKING_RESERVATION_TTL_SECONDS,
    catalogueProductionActivationEnabled:
      parsed.CATALOGUE_PRODUCTION_ACTIVATION_ENABLED === 'true',
    paymentProvider: parsed.PAYMENT_PROVIDER,
    ...(parsed.PAYSTACK_SECRET_KEY === undefined ? {} : { paystackSecretKey: parsed.PAYSTACK_SECRET_KEY }),
    ...(parsed.PAYSTACK_WEBHOOK_SECRET === undefined ? {} : { paystackWebhookSecret: parsed.PAYSTACK_WEBHOOK_SECRET }),
    ...(parsed.PAYMENT_MERCHANT_CONTEXT === undefined ? {} : { paymentMerchantContext: parsed.PAYMENT_MERCHANT_CONTEXT })
    ,paymentsProductionEnabled: parsed.PAYMENTS_PRODUCTION_ENABLED === 'true'
    ,customerEmailDeliveryEnabled: parsed.CUSTOMER_EMAIL_DELIVERY_ENABLED === 'true'
    ,...(parsed.RESEND_API_KEY === undefined ? {} : { resendApiKey: parsed.RESEND_API_KEY })
    ,...(parsed.EMAIL_FROM === undefined ? {} : { emailFrom: parsed.EMAIL_FROM })
    ,...(parsed.CONTACT_INBOX === undefined ? {} : { contactInbox: parsed.CONTACT_INBOX })
  };
}

export function requireMigrationDatabaseUrl(environment: Environment): string {
  if (environment.migrationDatabaseUrl === undefined) {
    throw new ConfigurationError(['MIGRATION_DATABASE_URL']);
  }

  return environment.migrationDatabaseUrl;
}

