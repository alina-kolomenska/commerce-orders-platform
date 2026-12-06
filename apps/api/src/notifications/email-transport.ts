export interface OutgoingEmail {
  /** R-EML-4a: the notification id, so a real provider can deduplicate at-least-once redeliveries. */
  idempotencyKey: string;
  to: string;
  subject: string;
  body: string;
  /** 1-based delivery attempt from the outbox row; the simulated transport is deterministic on it. */
  attempt: number;
}

/** Port for email delivery (spec §7); only the simulated adapter exists. */
export interface EmailTransport {
  send(email: OutgoingEmail): Promise<void>;
}
