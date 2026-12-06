import 'reflect-metadata';
import { type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type AppConfig } from './config/config.js';
import { WorkerModule, type WorkerPorts } from './worker/worker.module.js';

/** Builds the worker application context (no HTTP) for `worker.ts` and tests; call `init()` to start. */
export function createWorkerApp(
  config: AppConfig,
  options: Parameters<typeof NestFactory.createApplicationContext>[1] = {},
  ports: WorkerPorts = {},
): Promise<INestApplicationContext> {
  return NestFactory.createApplicationContext(WorkerModule.register(config, ports), options);
}
