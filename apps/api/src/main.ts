import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config/config.js';
import { findRootEnvFile } from './config/find-env-file.js';

// Repo-root .env (see .env.example) for local runs; variables already set in the environment win.
const envFile = findRootEnvFile(fileURLToPath(new URL('.', import.meta.url)));
if (envFile) process.loadEnvFile(envFile);

const config = loadConfig(process.env);
const app = await createApp(config);
await app.listen(config.API_PORT);
