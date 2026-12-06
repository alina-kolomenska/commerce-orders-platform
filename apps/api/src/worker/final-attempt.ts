/**
 * R-EML-5: true when this run is the job's last attempt. BullMQ increments `attemptsMade` only after an
 * attempt finishes and retries while `attemptsMade + 1 < attempts`, so the current run is final at equality.
 */
export function isFinalAttempt(attemptsMade: number, attempts: number | undefined): boolean {
  return attemptsMade + 1 >= (attempts ?? 1);
}
