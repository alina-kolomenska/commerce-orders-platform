import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { DelayedError, type Job, type Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { type AppConfig } from '../config/config.js';
import { ReconcileService } from '../maintenance/reconcile.service.js';
import {
  ORDER_EMAIL_QUEUE_NAME,
  ORDER_EXPIRATION_QUEUE_NAME,
  ORDER_MAINTENANCE_QUEUE_NAME,
} from '../infra/queue-names.js';
import { throttledWarn } from '../infra/throttled-warn.js';
import { CONFIG, ORDER_MAINTENANCE_QUEUE } from '../infra/tokens.js';
import { type EmailJob } from '../notifications/email.queue.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { type OrderExpirationJob } from '../orders/order-expiration.queue.js';
import { OrderTransitionsService } from '../orders/order-transitions.service.js';
import { isFinalAttempt } from './final-attempt.js';

const RECONCILE_SCHEDULER_ID = 'reconcile';
/** Lower bound between early runs, so DB/app clock skew cannot spin a job that is not yet due. */
const MIN_REDELAY_MS = 250;
const SCHEDULER_RETRY_MAX_MS = 30_000;
/** Graceful close waits for active jobs; after this, force-close so SIGTERM cannot hang forever. */
const SHUTDOWN_GRACE_MS = 10_000;
const FORCE_CLOSE_WAIT_MS = 1_000;

/** Spec §7 processors. Thin: each calls the same service methods as the HTTP layer. */
@Injectable()
export class QueueWorkers implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(QueueWorkers.name);
  private readonly workers: Worker[] = [];
  private connection: Redis | undefined;
  private schedulerRetry: NodeJS.Timeout | undefined;
  private stopping = false;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ORDER_MAINTENANCE_QUEUE) private readonly maintenanceQueue: Queue,
    @Inject(OrderTransitionsService) private readonly transitions: OrderTransitionsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(ReconcileService) private readonly reconcile: ReconcileService,
  ) {}

  /** Never blocks on Redis: workers connect and the scheduler registers in the background (invariant 3). */
  onApplicationBootstrap(): void {
    // BullMQ workers block on Redis and must retry forever (maxRetriesPerRequest: null).
    this.connection = new Redis(this.config.REDIS_URL, {
      maxRetriesPerRequest: null,
      connectionName: 'worker',
    });
    this.connection.on('error', throttledWarn(this.logger, 'worker redis'));

    this.start(
      ORDER_EXPIRATION_QUEUE_NAME,
      (job, token) => this.expire(job as Job<OrderExpirationJob>, token),
      5,
    );
    this.start(ORDER_EMAIL_QUEUE_NAME, (job) => this.sendEmail(job as Job<EmailJob>), 5);
    this.start(ORDER_MAINTENANCE_QUEUE_NAME, () => this.reconcile.reconcile(), 1);

    void this.registerScheduler(0);
    this.logger.log(
      `Worker started (prefix ${this.config.BULLMQ_PREFIX}, email mode ${this.config.EMAIL_SIMULATION_MODE})`,
    );
  }

  /** One scheduler id, so a single reconcile run per interval across all worker instances; retried with backoff. */
  private async registerScheduler(attempt: number): Promise<void> {
    if (this.stopping) return;
    try {
      await this.maintenanceQueue.upsertJobScheduler(
        RECONCILE_SCHEDULER_ID,
        { every: this.config.RECONCILE_INTERVAL_MS },
        { name: 'reconcile', opts: { removeOnComplete: true, removeOnFail: { age: 24 * 3600 } } },
      );
    } catch (error) {
      if (this.stopping) return;
      const delay = Math.min(SCHEDULER_RETRY_MAX_MS, 1000 * 2 ** attempt);
      this.logger.warn(
        `Could not register the reconcile scheduler, retrying in ${delay} ms: ${String(error)}`,
      );
      this.schedulerRetry = setTimeout(() => void this.registerScheduler(attempt + 1), delay);
    }
  }

  /** Graceful: finish active jobs, stop fetching; runs before InfraModule closes Prisma. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.schedulerRetry);
    await Promise.all(this.workers.splice(0).map((w) => this.closeWorker(w)));
    this.connection?.disconnect();
  }

  /**
   * Graceful close finishes active jobs. Without a live Redis connection nothing can be acknowledged, and
   * BullMQ's close would wait for Redis, so drop the connection instead; stalled-job recovery re-runs any
   * interrupted job, which is safe because processors are idempotent (spec §7 "Shutdown").
   */
  private async closeWorker(worker: Worker): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const graceElapsed = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), SHUTDOWN_GRACE_MS);
    });
    const result =
      this.connection?.status === 'ready'
        ? await Promise.race([worker.close().then(() => 'closed' as const), graceElapsed])
        : 'redis-down';
    clearTimeout(timer);
    if (result === 'closed') return;
    this.logger.warn(
      `${worker.name} worker: ${result === 'timeout' ? `still busy after ${SHUTDOWN_GRACE_MS} ms` : 'Redis unavailable'}; forcing close`,
    );
    // BullMQ's close/disconnect wait for a ready connection, so they are bounded too.
    const forced = Promise.all([worker.close(true), worker.disconnect()]).catch(() => undefined);
    await Promise.race([forced, new Promise((resolve) => setTimeout(resolve, FORCE_CLOSE_WAIT_MS).unref())]);
  }

  private start(
    name: string,
    processor: (job: Job, token?: string) => Promise<unknown>,
    concurrency: number,
  ) {
    const worker = new Worker(name, processor, {
      connection: this.connection!,
      prefix: this.config.BULLMQ_PREFIX,
      concurrency,
    });
    worker.on('error', throttledWarn(this.logger, `${name} worker`));
    worker.on('failed', (job, error) => {
      this.logger.warn(
        `${name} job ${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`,
      );
    });
    this.workers.push(worker);
  }

  private async expire(job: Job<OrderExpirationJob>, token: string | undefined): Promise<string> {
    const result = await this.transitions.expireOrder(job.data.orderId);
    if (result.outcome !== 'not-due') return result.outcome;
    // Re-adding the same jobId from inside the running job would be ignored (spec §7).
    await job.moveToDelayed(Math.max(result.expiresAt.getTime(), Date.now() + MIN_REDELAY_MS), token);
    throw new DelayedError();
  }

  private sendEmail(job: Job<EmailJob>): Promise<string> {
    const finalAttempt = isFinalAttempt(job.attemptsMade, job.opts.attempts);
    return this.notifications.deliver(job.data.notificationId, { finalAttempt });
  }
}
