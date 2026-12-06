import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const validEnv = {
  DATABASE_URL: 'postgresql://orders:orders@localhost:5432/orders',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadConfig', () => {
  it('applies defaults (10-minute payment TTL, successful email simulation)', () => {
    const config = loadConfig(validEnv);
    expect(config.ORDER_PAYMENT_TTL_MS).toBe(600_000);
    expect(config.EMAIL_SIMULATION_MODE).toBe('success');
    expect(config.EMAIL_FAIL_FIRST_N).toBe(1);
    expect(config.API_PORT).toBe(3000);
  });

  it('applies spec §7 worker defaults (email backoff 2 s, send timeout 10 s, reconcile every 60 s)', () => {
    const config = loadConfig(validEnv);
    expect(config.EMAIL_RETRY_BACKOFF_MS).toBe(2_000);
    expect(config.EMAIL_SEND_TIMEOUT_MS).toBe(10_000);
    expect(config.RECONCILE_INTERVAL_MS).toBe(60_000);
  });

  it('coerces numeric env values', () => {
    const config = loadConfig({ ...validEnv, ORDER_PAYMENT_TTL_MS: '1500', API_PORT: '4000' });
    expect(config.ORDER_PAYMENT_TTL_MS).toBe(1500);
    expect(config.API_PORT).toBe(4000);
  });

  it('fails fast on missing or invalid values', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...validEnv, ORDER_PAYMENT_TTL_MS: '0' })).toThrow(/ORDER_PAYMENT_TTL_MS/);
    expect(() => loadConfig({ ...validEnv, EMAIL_SIMULATION_MODE: 'random' })).toThrow(
      /EMAIL_SIMULATION_MODE/,
    );
  });
});
