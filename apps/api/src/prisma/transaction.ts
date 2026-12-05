const MAX_ATTEMPTS = 3;
const RETRYABLE_SQLSTATES = new Set(['40001', '40P01']); // serialization_failure, deadlock_detected

/** Interactive transactions wait on row locks under contention; Prisma's 5 s default would fail them (P2028). */
export const TRANSACTION_OPTIONS = { timeout: 10_000, maxWait: 10_000 } as const;

/** SQLSTATE from a Prisma driver-adapter error (`meta.driverAdapterError.cause.code`), if any. */
export function sqlState(error: unknown): string | undefined {
  const code = (error as { meta?: { driverAdapterError?: { cause?: { code?: unknown } } } } | null)?.meta
    ?.driverAdapterError?.cause?.code;
  return typeof code === 'string' ? code : undefined;
}

const prismaCode = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

/** Spec §8: deadlocks and serialization failures (P2034, or SQLSTATE 40001/40P01 from the adapter). */
export function isRetryableTransactionError(error: unknown): boolean {
  if (prismaCode(error) === 'P2034') return true;
  const state = sqlState(error);
  return state !== undefined && RETRYABLE_SQLSTATES.has(state);
}

/** Unique-constraint violation (P2002), e.g. a concurrent order with the same idempotency key. */
export function isUniqueViolation(error: unknown): boolean {
  return prismaCode(error) === 'P2002' || sqlState(error) === '23505';
}

const jitter = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 20 * attempt + Math.random() * 50));

/** Re-runs the whole transaction (max 3 attempts) on deadlock/serialization failures. */
export async function withTransactionRetry<T>(
  run: () => Promise<T>,
  backoff: (attempt: number) => Promise<void> = jitter,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isRetryableTransactionError(error)) throw error;
      await backoff(attempt);
    }
  }
}
