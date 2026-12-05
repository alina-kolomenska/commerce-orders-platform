import { Controller, Get, Inject, Res } from '@nestjs/common';
import { type Redis } from 'ioredis';
import { type PrismaClient } from '../generated/prisma/client.js';
import { PRISMA, REDIS } from '../infra/tokens.js';

type Check = 'up' | 'down';

interface StatusResponse {
  status(code: number): void;
}

const CHECK_TIMEOUT_MS = 2_000;

async function probe(fn: () => Promise<unknown>): Promise<Check> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([fn(), timeout]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

@Controller('health')
export class HealthController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** Spec §9: 200 when Postgres and Redis answer, otherwise 503 with the failing check. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: StatusResponse) {
    const [database, redis] = await Promise.all([
      probe(() => this.prisma.$queryRaw`SELECT 1`),
      probe(() => this.redis.ping()),
    ]);
    const ok = database === 'up' && redis === 'up';
    if (!ok) res.status(503);
    return { status: ok ? 'ok' : 'unavailable', checks: { database, redis } };
  }
}
