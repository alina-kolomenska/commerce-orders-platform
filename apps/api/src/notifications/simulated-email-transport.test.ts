import { describe, expect, it } from 'vitest';
import { type OutgoingEmail } from './email-transport.js';
import { SimulatedEmailTransport } from './simulated-email-transport.js';

const email = (attempt: number): OutgoingEmail => ({
  idempotencyKey: 'n-1',
  to: 'a@example.com',
  subject: 's',
  body: 'b',
  attempt,
});
const silent = () => undefined;

describe('SimulatedEmailTransport (spec §7)', () => {
  it('[R-EML-5] success mode accepts every attempt', async () => {
    const transport = new SimulatedEmailTransport({ mode: 'success', failFirstN: 3 }, silent);
    await expect(transport.send(email(1))).resolves.toBeUndefined();
  });

  it('[R-EML-5] fail-first-n fails attempts 1..N and accepts attempt N+1', async () => {
    const transport = new SimulatedEmailTransport({ mode: 'fail-first-n', failFirstN: 2 }, silent);
    await expect(transport.send(email(1))).rejects.toThrow(/simulated/i);
    await expect(transport.send(email(2))).rejects.toThrow(/simulated/i);
    await expect(transport.send(email(3))).resolves.toBeUndefined();
  });

  it('[R-EML-5] always-fail rejects every attempt', async () => {
    const transport = new SimulatedEmailTransport({ mode: 'always-fail', failFirstN: 0 }, silent);
    await expect(transport.send(email(99))).rejects.toThrow(/simulated/i);
  });

  it('[R-EML-4a] logs accepted emails with their idempotency key', async () => {
    const logged: string[] = [];
    const transport = new SimulatedEmailTransport({ mode: 'success', failFirstN: 0 }, (m) => logged.push(m));
    await transport.send(email(1));
    expect(logged.join('\n')).toContain('n-1');
  });
});
