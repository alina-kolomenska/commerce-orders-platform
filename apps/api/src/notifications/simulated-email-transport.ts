import { type AppConfig } from '../config/config.js';
import { type EmailTransport, type OutgoingEmail } from './email-transport.js';

export interface SimulationOptions {
  mode: AppConfig['EMAIL_SIMULATION_MODE'];
  failFirstN: number;
}

/** Spec §7: logs the email and succeeds or fails deterministically per EMAIL_SIMULATION_MODE. */
export class SimulatedEmailTransport implements EmailTransport {
  constructor(
    private readonly options: SimulationOptions,
    private readonly log: (message: string) => void,
  ) {}

  send(email: OutgoingEmail): Promise<void> {
    const { mode, failFirstN } = this.options;
    if (mode === 'always-fail' || (mode === 'fail-first-n' && email.attempt <= failFirstN)) {
      return Promise.reject(new Error(`Simulated transport failure (${mode}, attempt ${email.attempt})`));
    }
    this.log(`Email accepted [${email.idempotencyKey}] to ${email.to}: ${email.subject}`);
    return Promise.resolve();
  }
}
