import { z } from 'zod';

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const DEV_ACCESS_SECRET = 'dev-only-access-secret-change-me-0123456789abcdef';
const DEV_ENCRYPTION_KEY = 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE='; // 32 bytes, dev only
const DEV_FILE_SIGNING_SECRET = 'dev-only-file-signing-secret-change-me-0123456789';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, 'DATABASE_URL must be a postgresql:// URL'),

    /** Public URL of the web app, used in emails (password reset links). */
    APP_URL: z.url().default('http://localhost:5173'),
    /** Comma-separated list of allowed browser origins. */
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    /** Express "trust proxy" setting: number of reverse-proxy hops in front of the API. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

    JWT_ACCESS_SECRET: z.string().min(32).optional(),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /** Base64-encoded 32-byte key used to encrypt secrets at rest (e.g. TOTP secrets). */
    ENCRYPTION_KEY: z.string().optional(),
    FILE_SIGNING_SECRET: z.string().min(32).optional(),
    COOKIE_SECURE: bool(false),

    LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
    LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(240).default(30),
    RATE_LIMIT_ENABLED: bool(true),
    /** memory: counters per process. postgres: shared by every API instance (use with replicas). */
    RATE_LIMIT_STORE: z.enum(['memory', 'postgres']).default('memory'),
    /** local: live updates reach this process's sockets only. postgres: relayed between instances. */
    REALTIME_ADAPTER: z.enum(['local', 'postgres']).default('local'),
    ALLOW_PUBLIC_SIGNUP: bool(true),
    TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
    SWAGGER_ENABLED: bool(true),

    /**
     * Platform console (operators). Comma-separated client IPs or IPv4 CIDR ranges allowed to call
     * /api/platform/v1; empty = any address (still behind sign-in with mandatory TOTP).
     */
    PLATFORM_ALLOWED_IPS: z.string().default(''),
    PLATFORM_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    /** Absolute lifetime of an operator session. */
    PLATFORM_SESSION_HOURS: z.coerce.number().int().min(1).max(24).default(12),
    /** An operator session with no activity for this long is signed out. */
    PLATFORM_IDLE_MINUTES: z.coerce.number().int().min(5).max(240).default(30),

    UPLOAD_DIR: z.string().default('./uploads'),
    MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(5),

    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: bool(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().default('LinenFlow <no-reply@linenflow.local>'),

    /**
     * Customer SMS through Africa's Talking. Disabled unless AT_USERNAME and AT_API_KEY are set.
     * In the sandbox the username is `sandbox`.
     */
    AT_USERNAME: z.string().trim().max(100).optional(),
    AT_API_KEY: z.string().trim().max(200).optional(),
    /** Registered alphanumeric sender ID or short code; empty = the provider's default. */
    AT_SENDER_ID: z.string().trim().max(20).optional(),
    AT_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),

    /**
     * Customer WhatsApp messages through the official WhatsApp Business Cloud API (Meta Graph
     * API). Disabled unless WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN are set.
     */
    WHATSAPP_PHONE_NUMBER_ID: z.string().trim().max(40).optional(),
    WHATSAPP_ACCESS_TOKEN: z.string().trim().max(1000).optional(),
    WHATSAPP_API_VERSION: z
      .string()
      .trim()
      .regex(/^v\d+\.\d+$/, 'WHATSAPP_API_VERSION looks like v21.0')
      .default('v21.0'),
    /** JSON object: event → approved template name, e.g. {"order.ready":"my_order_ready"}. */
    WHATSAPP_TEMPLATES: z.string().max(4000).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const required = ['JWT_ACCESS_SECRET', 'ENCRYPTION_KEY', 'FILE_SIGNING_SECRET'] as const;
    for (const key of required) {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` });
    }
    if (!env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE must be true in production',
      });
    }
  });

function load() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    // Logger is not available yet; fail fast with a readable message.
    console.error(`Invalid environment configuration:\n${issues}`);
    process.exit(1);
  }
  const e = parsed.data;
  const encryptionKey = Buffer.from(e.ENCRYPTION_KEY ?? DEV_ENCRYPTION_KEY, 'base64');
  if (encryptionKey.length !== 32) {
    console.error('ENCRYPTION_KEY must be a base64-encoded 32-byte key (openssl rand -base64 32)');
    process.exit(1);
  }
  return {
    ...e,
    isProduction: e.NODE_ENV === 'production',
    isTest: e.NODE_ENV === 'test',
    logLevel:
      e.LOG_LEVEL ??
      (e.NODE_ENV === 'test' ? 'silent' : e.NODE_ENV === 'production' ? 'info' : 'debug'),
    jwtAccessSecret: e.JWT_ACCESS_SECRET ?? DEV_ACCESS_SECRET,
    fileSigningSecret: e.FILE_SIGNING_SECRET ?? DEV_FILE_SIGNING_SECRET,
    encryptionKey,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    smtpEnabled: Boolean(e.SMTP_HOST),
    platformAllowedIps: e.PLATFORM_ALLOWED_IPS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}

export const env = load();
export type Env = typeof env;
