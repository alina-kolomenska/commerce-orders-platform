import { Inject, Injectable } from '@nestjs/common';
import { type PrismaClient } from '../generated/prisma/client.js';
import { type AppConfig } from '../config/config.js';
import { CONFIG, EMAIL_TRANSPORT, PRISMA } from '../infra/tokens.js';
import { type EmailTransport, type OutgoingEmail } from './email-transport.js';

const MAX_ERROR_LENGTH = 500;

interface ClaimedAttempt {
  recipient: string;
  subject: string;
  body: string;
  attemptCount: number;
}

/** Spec §7 email processor. Never touches the order (R-EML-3); delivery is at-least-once (R-EML-4a). */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Sends one attempt. Returns 'noop' for an already sent (or unknown) notification; rethrows a transport
   * failure after recording it, so BullMQ applies the backoff.
   */
  async deliver(
    notificationId: string,
    { finalAttempt }: { finalAttempt: boolean },
  ): Promise<'sent' | 'noop'> {
    const [claimed] = await this.prisma.$queryRaw<ClaimedAttempt[]>`
      UPDATE "EmailNotificationLog"
      SET "attemptCount" = "attemptCount" + 1, "lastAttemptAt" = now(), "updatedAt" = now()
      WHERE id = ${notificationId} AND status <> 'sent'
      RETURNING recipient, subject, body, "attemptCount"`;
    if (!claimed) return 'noop';

    try {
      await this.sendWithTimeout({
        idempotencyKey: notificationId,
        to: claimed.recipient,
        subject: claimed.subject,
        body: claimed.body,
        attempt: claimed.attemptCount,
      });
    } catch (error) {
      // The status guard keeps a stale duplicate run from overwriting a concurrent success.
      await this.prisma.emailNotificationLog.updateMany({
        where: { id: notificationId, status: { not: 'sent' } },
        data: {
          status: finalAttempt ? 'failed' : 'retrying',
          lastError: (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH),
        },
      });
      throw error;
    }

    await this.prisma.$executeRaw`
      UPDATE "EmailNotificationLog" SET status = 'sent', "sentAt" = now(), "updatedAt" = now()
      WHERE id = ${notificationId} AND status <> 'sent'`;
    return 'sent';
  }

  private async sendWithTimeout(email: OutgoingEmail): Promise<void> {
    const timeoutMs = this.config.EMAIL_SEND_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Email send timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    try {
      await Promise.race([this.transport.send(email), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
