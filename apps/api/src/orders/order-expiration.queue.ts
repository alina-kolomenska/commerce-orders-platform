import { Inject, Injectable } from '@nestjs/common';
import { type Queue } from 'bullmq';
import { ORDER_EXPIRATION_QUEUE } from '../infra/tokens.js';

export const ORDER_EXPIRATION_QUEUE_NAME = 'order-expiration';

/** A slow or unreachable Redis must not hold the HTTP response; the reconcile sweep covers a missed job. */
const ENQUEUE_TIMEOUT_MS = 2_000;

export interface OrderExpirationJob {
  orderId: string;
}

/** Spec §7 producer: one delayed `expire-<orderId>` job per order, processed by the worker (Slice 2). */
@Injectable()
export class OrderExpirationScheduler {
  constructor(@Inject(ORDER_EXPIRATION_QUEUE) private readonly queue: Queue) {}

  async schedule(orderId: string, expiresAt: Date): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('enqueue timed out')), ENQUEUE_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.add(orderId, expiresAt), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async add(orderId: string, expiresAt: Date): Promise<void> {
    await this.queue.add('expire', { orderId } satisfies OrderExpirationJob, {
      jobId: `expire-${orderId}`,
      // App clock vs DB-time expiresAt: skew only shifts the run; the processor re-checks DB now() (spec §7).
      delay: Math.max(0, expiresAt.getTime() - Date.now()),
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 3600 },
    });
  }
}
