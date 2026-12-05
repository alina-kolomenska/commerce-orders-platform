import { type PrismaClient } from '../../src/generated/prisma/client.js';
import { resolveTestDatabaseUrl } from '../../src/config/test-database.js';
import { createPrismaClient } from '../../src/prisma/create-prisma-client.js';

export function createTestPrisma(): PrismaClient {
  return createPrismaClient(resolveTestDatabaseUrl(process.env));
}

class Rollback extends Error {}

/** Always rolls back, so tests can share one database without cleanup or ordering dependencies. */
export async function inRolledBackTransaction(
  prisma: PrismaClient,
  fn: (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<void>,
): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

export interface PgError {
  /** SQLSTATE, e.g. 23514 check_violation, 40P01 deadlock_detected. */
  code: string;
  /** Violated constraint name, when Postgres reports one. */
  constraint: string | undefined;
}

/** Postgres error from a Prisma/adapter-pg error (`meta.driverAdapterError.cause`), or undefined. */
export function pgError(error: unknown): PgError | undefined {
  const cause = (
    error as { meta?: { driverAdapterError?: { cause?: { code?: unknown; message?: unknown } } } }
  )?.meta?.driverAdapterError?.cause;
  if (typeof cause?.code !== 'string') return undefined;
  const message = typeof cause.message === 'string' ? cause.message : '';
  return { code: cause.code, constraint: /constraint "([^"]+)"/.exec(message)?.[1] };
}

/** Runs `fn` in a rolled-back transaction; returns the Postgres error it raised, or null if it succeeded. */
export async function tryInRolledBackTransaction(
  prisma: PrismaClient,
  fn: Parameters<typeof inRolledBackTransaction>[1],
): Promise<PgError | null> {
  try {
    await inRolledBackTransaction(prisma, fn);
    return null;
  } catch (error) {
    const pg = pgError(error);
    if (!pg) throw error;
    return pg;
  }
}
