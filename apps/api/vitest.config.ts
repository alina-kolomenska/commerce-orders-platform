import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { findRootEnvFile } from './src/config/find-env-file.js';

// Repo-root .env (see .env.example); variables already set in the environment win.
const envFile = findRootEnvFile(fileURLToPath(new URL('.', import.meta.url)));
if (envFile) process.loadEnvFile(envFile);

export default defineConfig({
  resolve: { conditions: ['@orders/source'] },
  ssr: { resolve: { conditions: ['@orders/source'] } },
  test: {
    projects: [
      // Pure tests: no database, Redis or Docker needed (`pnpm test:unit`).
      { test: { name: 'unit', include: ['src/**/*.test.ts', 'prisma/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['test/**/*.test.ts'],
          // Applies migrations to TEST_DATABASE_URL first (needs `docker compose up -d`).
          globalSetup: ['test/global-setup.ts'],
        },
      },
    ],
  },
});
