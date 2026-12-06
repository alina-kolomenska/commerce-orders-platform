import { fileURLToPath } from 'node:url';
import { loadConfig } from './config/config.js';
import { findRootEnvFile } from './config/find-env-file.js';
import { createWorkerApp } from './worker-app.js';

// Repo-root .env (see .env.example) for local runs; variables already set in the environment win.
const envFile = findRootEnvFile(fileURLToPath(new URL('.', import.meta.url)));
if (envFile) process.loadEnvFile(envFile);

const config = loadConfig(process.env);
const app = await createWorkerApp(config);
// SIGTERM/SIGINT → close workers gracefully (finish active jobs), then Redis and Prisma.
app.enableShutdownHooks();
await app.init();
