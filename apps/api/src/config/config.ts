import { z } from 'zod';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** BullMQ Redis key prefix; tests use their own so they never touch dev jobs. */
  BULLMQ_PREFIX: z.string().min(1).default('bull'),
  /** R-PAY-3: unpaid orders expire after this many ms. */
  ORDER_PAYMENT_TTL_MS: z.coerce.number().int().positive().default(600_000),
  /** Spec §7: deterministic simulated email transport. */
  EMAIL_SIMULATION_MODE: z.enum(['success', 'fail-first-n', 'always-fail']).default('success'),
  EMAIL_FAIL_FIRST_N: z.coerce.number().int().nonnegative().default(1),
  /** Spec §7: exponential backoff base for confirmation email retries (2 s, 4 s, 8 s, 16 s). */
  EMAIL_RETRY_BACKOFF_MS: z.coerce.number().int().positive().default(2_000),
  /** Spec §7: a send with no answer by then counts as a failed attempt, so a hung provider cannot block a slot. */
  EMAIL_SEND_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  /** Spec §7: how often the reconcile sweep (expiry + outbox) runs. */
  RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

/** Parses env with Zod; throws a readable error so the process fails fast at startup. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
