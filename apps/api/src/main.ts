import 'reflect-metadata';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { findRootEnvFile } from './config/find-env-file.js';
import { createValidationPipe } from './http/validation.js';

// Repo-root .env (see .env.example) for local runs; variables already set in the environment win.
const envFile = findRootEnvFile(fileURLToPath(new URL('.', import.meta.url)));
if (envFile) process.loadEnvFile(envFile);

const config = loadConfig(process.env);
const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api');
app.enableCors({ origin: config.CORS_ORIGIN });
app.useGlobalPipes(createValidationPipe());
app.enableShutdownHooks();
await app.listen(config.API_PORT);
