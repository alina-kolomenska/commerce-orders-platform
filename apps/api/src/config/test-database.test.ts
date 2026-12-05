import { describe, expect, it } from 'vitest';
import { resolveTestDatabaseUrl } from './test-database.js';

const dev = 'postgresql://orders:orders@localhost:5432/orders?schema=public';
const test = 'postgresql://orders:orders@localhost:5432/orders_test?schema=public';

describe('resolveTestDatabaseUrl', () => {
  it('returns TEST_DATABASE_URL when it points at a different database', () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: dev, TEST_DATABASE_URL: test })).toBe(test);
  });

  it('fails when TEST_DATABASE_URL is missing', () => {
    expect(() => resolveTestDatabaseUrl({ DATABASE_URL: dev })).toThrow(/TEST_DATABASE_URL is not set/);
  });

  it('refuses the development database, even with different credentials or query params', () => {
    for (const same of [dev, 'postgresql://other:pw@localhost:5432/orders', `${dev}&connection_limit=1`]) {
      expect(() => resolveTestDatabaseUrl({ DATABASE_URL: dev, TEST_DATABASE_URL: same })).toThrow(
        /same database as DATABASE_URL/,
      );
    }
  });
});
