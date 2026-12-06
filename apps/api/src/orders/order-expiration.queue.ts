import { Inject, Injectable } from '@nestjs/common';
import { type Queue } from 'bullmq';
import { withEnqueueTimeout } from '../infra/queue-names.js';
import { ORDER_EXPIRATION_QUEUE } from '../infra/tokens.js';

export interface OrderExpirationJob {
  orderId: string;
}

export const expirationJobId = (orderId: string) => `expire-${orderId}`;

/** Spec §7 producer: one delayed `expire-<orderId>` job per order, processed by the worker. */
@Injectable()
export class OrderExpirationScheduler {
  constructor(@Inject(ORDER_EXPIRATION_QUEUE) private readonly queue: Queue) {}

  async schedule(orderId: string, expiresAt: Date): Promise<void> {
    await withEnqueueTimeout(
      this.queue.add('expire', { orderId } satisfies OrderExpirationJob, {
        jobId: expirationJobId(orderId),
        // App clock vs DB-time expiresAt: skew only shifts the run; the processor re-checks DB now() (spec §7).
        delay: Math.max(0, expiresAt.getTime() - Date.now()),
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3600 },
      }),
    );
  }

  /** Optimisation after payment (spec §7); a job that is already running cannot be removed and no-ops. */
  async cancel(orderId: string): Promise<void> {
    await withEnqueueTimeout(this.queue.remove(expirationJobId(orderId)));
  }
}
