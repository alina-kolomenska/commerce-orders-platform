import { describe, expect, it } from 'vitest';
import { isRetryableTransactionError, withTransactionRetry } from './transaction.js';

const adapterError = (code: string) =>
  Object.assign(new Error(`SQLSTATE ${code}`), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { code } } },
  });
const noDelay = async () => {};

describe('isRetryableTransactionError (spec §8)', () => {
  it('retries Prisma P2034 and SQLSTATE 40001 / 40P01 from the driver adapter', () => {
    expect(isRetryableTransactionError({ code: 'P2034' })).toBe(true);
    expect(isRetryableTransactionError(adapterError('40001'))).toBe(true);
    expect(isRetryableTransactionError(adapterError('40P01'))).toBe(true);
  });

  it('does not retry other errors', () => {
    expect(isRetryableTransactionError({ code: 'P2002' })).toBe(false);
    expect(isRetryableTransactionError(adapterError('23505'))).toBe(false);
    expect(isRetryableTransactionError(new Error('boom'))).toBe(false);
  });
});

describe('withTransactionRetry', () => {
  it('re-runs the whole transaction after a deadlock, up to 3 attempts in total', async () => {
    let calls = 0;
    const result = await withTransactionRetry(() => {
      calls += 1;
      return calls < 3 ? Promise.reject(adapterError('40P01')) : Promise.resolve('ok');
    }, noDelay);
    expect([result, calls]).toEqual(['ok', 3]);
  });

  it('gives up after the third failed attempt', async () => {
    let calls = 0;
    const error = await withTransactionRetry(() => {
      calls += 1;
      return Promise.reject(adapterError('40001'));
    }, noDelay).catch((e: unknown) => e);
    expect(error).toMatchObject({ message: 'SQLSTATE 40001' });
    expect(calls).toBe(3);
  });

  it('rethrows non-retryable errors immediately', async () => {
    let calls = 0;
    await expect(
      withTransactionRetry(() => {
        calls += 1;
        return Promise.reject(new Error('boom'));
      }, noDelay),
    ).rejects.toThrow('boom');
    expect(calls).toBe(1);
  });
});
