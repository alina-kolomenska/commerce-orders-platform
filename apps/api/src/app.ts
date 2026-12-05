import 'reflect-metadata';
import { type INestApplication, type NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { type AppConfig } from './config/config.js';
import { GlobalExceptionFilter } from './http/exception-filter.js';
import { createValidationPipe } from './http/validation.js';

/** Builds the HTTP app with the same prefix, pipes and filter in production and in tests. */
export async function createApp(
  config: AppConfig,
  options: NestApplicationOptions = {},
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config), options);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.CORS_ORIGIN });
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks();
  return app;
}
