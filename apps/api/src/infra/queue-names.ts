/** Spec §7 queues. */
export const ORDER_EXPIRATION_QUEUE_NAME = 'order-expiration';
export const ORDER_EMAIL_QUEUE_NAME = 'order-confirmation-email';
export const ORDER_MAINTENANCE_QUEUE_NAME = 'order-maintenance';

const ENQUEUE_TIMEOUT_MS = 2_000;

/** A slow or unreachable Redis must not hold an HTTP response; the reconcile sweep covers a missed job. */
export async function withEnqueueTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('enqueue timed out')), ENQUEUE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
