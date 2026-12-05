import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';
import { findRootEnvFile } from './src/config/find-env-file.js';

// Variables already set in the shell win over the file.
const envFile = findRootEnvFile(fileURLToPath(new URL('.', import.meta.url)));
if (envFile) process.loadEnvFile(envFile);

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx --conditions=@orders/source prisma/seed.ts',
  },
  // Optional so `prisma generate` (and `pnpm typecheck`) works without DATABASE_URL.
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
