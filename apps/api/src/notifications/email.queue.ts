import { Inject, Injectable } from '@nestjs/common';
import { type Queue } from 'bullmq';
import { type AppConfig } from '../config/config.js';
import { withEnqueueTimeout } from '../infra/queue-names.js';
import { CONFIG, ORDER_EMAIL_QUEUE } from '../infra/tokens.js';

export interface EmailJob {
  notificationId: string;
}

export const EMAIL_ATTEMPTS = 5;
export const emailJobId = (notificationId: string) => `email-${notificationId}`;

/** Spec §7 producer for `email-<notificationId>`; adding an id that still exists is a no-op in BullMQ. */
@Injectable()
export class EmailScheduler {
  constructor(
    @Inject(ORDER_EMAIL_QUEUE) private readonly queue: Queue,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Reconcile sweep (spec §7): like schedule(), but also revives a job that already failed, which add()
   * would silently ignore while it is retained.
   */
  async reschedule(notificationId: string): Promise<void> {
    const job = await withEnqueueTimeout(this.queue.getJob(emailJobId(notificationId)));
    if (job && (await withEnqueueTimeout(job.getState())) === 'failed') {
      await withEnqueueTimeout(job.retry('failed', { resetAttemptsMade: true }));
      return;
    }
    await this.schedule(notificationId);
  }

  async schedule(notificationId: string): Promise<void> {
    await withEnqueueTimeout(
      this.queue.add('order_confirmation', { notificationId } satisfies EmailJob, {
        jobId: emailJobId(notificationId),
        attempts: EMAIL_ATTEMPTS,
        backoff: { type: 'exponential', delay: this.config.EMAIL_RETRY_BACKOFF_MS },
        removeOnComplete: { age: 3600 },
        removeOnFail: { age: 7 * 24 * 3600 },
      }),
    );
  }
}
