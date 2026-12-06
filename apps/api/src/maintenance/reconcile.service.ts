import { Inject, Injectable, Logger } from '@nestjs/common';
import { type PrismaClient } from '../generated/prisma/client.js';
import { PRISMA } from '../infra/tokens.js';
import { EmailScheduler } from '../notifications/email.queue.js';
import { OrderTransitionsService } from '../orders/order-transitions.service.js';

const BATCH_SIZE = 100;
/** Caps one run; the next run (every RECONCILE_INTERVAL_MS) continues from the oldest rows again. */
const MAX_PAGES = 10;

interface Row {
  id: string;
  at: Date;
}

/** Spec §7 reconcile sweep: the DB is the source of truth and repairs anything Redis lost. */
@Injectable()
export class ReconcileService {
  private readonly logger = new Logger(ReconcileService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(OrderTransitionsService) private readonly transitions: OrderTransitionsService,
    @Inject(EmailScheduler) private readonly email: EmailScheduler,
  ) {}

  async reconcile(): Promise<void> {
    await this.sweepExpiredOrders();
    await this.sweepOutbox();
  }

  /** Step 1: overdue unpaid orders (a lost delayed job or Redis data loss). Returns how many it expired. */
  async sweepExpiredOrders({ batchSize = BATCH_SIZE } = {}): Promise<number> {
    let expired = 0;
    await this.paged(
      batchSize,
      (after) => this.prisma.$queryRaw<Row[]>`
        SELECT id, "expiresAt" AS at FROM "Order"
        WHERE "paymentStatus" IN ('pending', 'failed') AND "expiresAt" <= now()
          AND ("expiresAt", id) > (${after.at}::timestamptz, ${after.id})
        ORDER BY "expiresAt", id LIMIT ${batchSize}`,
      async (id) => {
        try {
          if ((await this.transitions.expireOrder(id)).outcome === 'expired') expired += 1;
        } catch (error) {
          this.logger.error(`Reconcile could not expire order ${id}`, error);
        }
      },
    );
    if (expired > 0) this.logger.log(`Reconcile expired ${expired} overdue order(s)`);
    return expired;
  }

  /** Step 2: outbox rows stuck in pending/retrying for over 2 minutes are re-enqueued or their failed job retried. */
  async sweepOutbox({ batchSize = BATCH_SIZE } = {}): Promise<number> {
    let seen = 0;
    await this.paged(
      batchSize,
      (after) => this.prisma.$queryRaw<Row[]>`
        SELECT id, "updatedAt" AS at FROM "EmailNotificationLog"
        WHERE status IN ('pending', 'retrying') AND "updatedAt" < now() - interval '2 minutes'
          AND ("updatedAt", id) > (${after.at}::timestamptz, ${after.id})
        ORDER BY "updatedAt", id LIMIT ${batchSize}`,
      async (id) => {
        seen += 1;
        await this.email.reschedule(id).catch((error: unknown) => {
          this.logger.error(`Reconcile could not enqueue email-${id}`, error);
        });
      },
    );
    return seen;
  }

  /** Keyset pages, so rows that keep failing are skipped instead of filling every batch (spec §7). */
  private async paged(
    batchSize: number,
    fetchAfter: (after: Row) => Promise<Row[]>,
    handle: (id: string) => Promise<void>,
  ): Promise<void> {
    let after: Row = { at: new Date(0), id: '' };
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const rows = await fetchAfter(after);
      for (const row of rows) await handle(row.id);
      const last = rows.at(-1);
      if (!last || rows.length < batchSize) return;
      after = last;
    }
  }
}
