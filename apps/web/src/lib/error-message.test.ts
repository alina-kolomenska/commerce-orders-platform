import { describe, expect, it } from 'vitest';
import { ApiError } from './api.js';
import { errorMessage, isRetryable } from './error-message.js';

describe('errorMessage', () => {
  it('ORDER_EXPIRED does not name a fixed window, since ORDER_PAYMENT_TTL_MS is configurable', () => {
    const message = errorMessage(new ApiError(409, 'ORDER_EXPIRED', 'x'));
    expect(message).toMatch(/payment window has closed/i);
    expect(message).not.toMatch(/\d+.minute/i);
  });
});

describe('isRetryable', () => {
  it('retries network and server errors, which may pass on a second try', () => {
    expect(isRetryable(new ApiError(0, 'NETWORK_ERROR', 'offline'))).toBe(true);
    expect(isRetryable(new ApiError(500, 'INTERNAL_ERROR', 'x'))).toBe(true);
    expect(isRetryable(new ApiError(503, 'UNKNOWN', 'x'))).toBe(true);
    expect(isRetryable(new Error('contract mismatch'))).toBe(true);
  });

  it('never retries a 4xx, which answers the same every time', () => {
    expect(isRetryable(new ApiError(400, 'VALIDATION_ERROR', 'x'))).toBe(false);
    expect(isRetryable(new ApiError(404, 'ORDER_NOT_FOUND', 'x'))).toBe(false);
    expect(isRetryable(new ApiError(422, 'COUPON_EXPIRED', 'x'))).toBe(false);
  });
});
