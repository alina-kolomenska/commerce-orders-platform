import { describe, expect, it } from 'vitest';
import { createWorkerApp } from '../../src/worker-app.js';
import { testConfig } from './test-app.js';

const within = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`not settled within ${ms} ms`)), ms)),
  ]);

describe('worker with Redis unavailable (AGENTS.md invariant 3)', () => {
  it('[R-PAY-3] starts instead of exiting, and still shuts down promptly', async () => {
    // Nothing listens on port 1, so every Redis command fails.
    const worker = await createWorkerApp(testConfig({ REDIS_URL: 'redis://127.0.0.1:1' }), { logger: false });

    await expect(within(worker.init(), 5_000)).resolves.toBe(worker);
    await expect(within(worker.close(), 5_000)).resolves.toBeUndefined();
  }, 15_000);
});
