import { randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { type Queue } from 'bullmq';
import { createApp } from '../../src/app.js';
import { loadConfig, type AppConfig } from '../../src/config/config.js';
import { resolveTestDatabaseUrl } from '../../src/config/test-database.js';
import {
  ORDER_EMAIL_QUEUE,
  ORDER_EXPIRATION_QUEUE,
  ORDER_MAINTENANCE_QUEUE,
} from '../../src/infra/tokens.js';

export function testConfig(overrides: Partial<Record<keyof AppConfig, string>> = {}): AppConfig {
  return loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: resolveTestDatabaseUrl(process.env),
    // Unique per app, so tests never see dev jobs or each other's, and close() can obliterate them.
    BULLMQ_PREFIX: `bull-test-${randomUUID().slice(0, 8)}`,
    ...overrides,
  });
}

export interface TestApp {
  app: INestApplication;
  request: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<TestResponse>;
  close: () => Promise<void>;
}

export interface TestResponse {
  status: number;
  body: unknown;
}

/** Boots the real Nest app on an ephemeral port and talks to it over HTTP (Node fetch). */
export async function startTestApp(config: AppConfig = testConfig()): Promise<TestApp> {
  const app = await createApp(config, { logger: false });
  await app.listen(0, '127.0.0.1');
  const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  return {
    app,
    async request(method, path, body, headers = {}) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
    },
    async close() {
      await obliterateQueues(app);
      await app.close();
    },
  };
}

/** Removes every job under this app's unique BullMQ prefix, so no test leaves jobs behind in Redis. */
export async function obliterateQueues(app: Pick<INestApplication, 'get'>): Promise<void> {
  await Promise.all(
    [ORDER_EXPIRATION_QUEUE, ORDER_EMAIL_QUEUE, ORDER_MAINTENANCE_QUEUE].map((token) =>
      Promise.race([
        app
          .get<Queue>(token)
          .obliterate({ force: true })
          .catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]),
    ),
  );
}
