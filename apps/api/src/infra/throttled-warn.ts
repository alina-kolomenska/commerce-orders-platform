/** Logs an error at most once per window: ioredis/BullMQ re-emit the same error on every reconnect attempt. */
export function throttledWarn(
  logger: { warn(message: string): void },
  name: string,
  windowMs = 30_000,
  now: () => number = Date.now,
): (error: Error) => void {
  let lastLogged = Number.NEGATIVE_INFINITY;
  return (error) => {
    if (now() - lastLogged < windowMs) return;
    lastLogged = now();
    logger.warn(`${name}: ${error.message}`);
  };
}
