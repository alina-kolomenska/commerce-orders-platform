import {
  type DynamicModule,
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { type AppConfig } from '../config/config.js';
import { type PrismaClient } from '../generated/prisma/client.js';
import { ORDER_EXPIRATION_QUEUE_NAME } from '../orders/order-expiration.queue.js';
import { createPrismaClient } from '../prisma/create-prisma-client.js';
import { throttledWarn } from './throttled-warn.js';
import { CONFIG, ORDER_EXPIRATION_QUEUE, PRISMA, QUEUE_REDIS, REDIS } from './tokens.js';

const logger = new Logger('Redis');
const SHUTDOWN_TIMEOUT_MS = 2_000;

/**
 * The API only produces jobs and pings, so its connections fail fast while Redis is down instead of
 * queueing commands offline (which would hang requests). Workers (Slice 2) need maxRetriesPerRequest: null.
 */
function createFailFastRedis(url: string, name: string): Redis {
  const redis = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 1, connectionName: name });
  redis.on('error', throttledWarn(logger, name));
  return redis;
}

const withTimeout = (promise: Promise<unknown>) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS).unref())]);

/** Process-wide clients (Postgres, Redis, BullMQ queues), closed on shutdown. */
@Global()
@Module({})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(QUEUE_REDIS) private readonly queueRedis: Redis,
    @Inject(ORDER_EXPIRATION_QUEUE) private readonly expirationQueue: Queue,
  ) {}

  static register(config: AppConfig): DynamicModule {
    return {
      module: InfraModule,
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: PRISMA, useFactory: () => createPrismaClient(config.DATABASE_URL) },
        { provide: REDIS, useFactory: () => createFailFastRedis(config.REDIS_URL, 'api-health') },
        { provide: QUEUE_REDIS, useFactory: () => createFailFastRedis(config.REDIS_URL, 'api-queue') },
        {
          provide: ORDER_EXPIRATION_QUEUE,
          inject: [QUEUE_REDIS],
          useFactory: (connection: Redis) => {
            const queue = new Queue(ORDER_EXPIRATION_QUEUE_NAME, {
              connection,
              prefix: config.BULLMQ_PREFIX,
            });
            queue.on('error', throttledWarn(logger, 'order-expiration queue'));
            return queue;
          },
        },
      ],
      exports: [CONFIG, PRISMA, REDIS, ORDER_EXPIRATION_QUEUE],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    // A Queue never closes a connection it was given, so disconnect it explicitly.
    await withTimeout(this.expirationQueue.close());
    this.queueRedis.disconnect();
    this.redis.disconnect();
    await this.prisma.$disconnect();
  }
}
