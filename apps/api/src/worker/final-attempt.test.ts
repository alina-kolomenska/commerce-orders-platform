import { describe, expect, it } from 'vitest';
import { isFinalAttempt } from './final-attempt.js';

describe('isFinalAttempt (BullMQ attemptsMade counts finished attempts)', () => {
  it('[R-EML-5] only the 5th of 5 attempts is final', () => {
    expect([0, 1, 2, 3, 4].map((attemptsMade) => isFinalAttempt(attemptsMade, 5))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('[R-EML-5] a job without retries is final on its first attempt', () => {
    expect(isFinalAttempt(0, undefined)).toBe(true);
    expect(isFinalAttempt(0, 1)).toBe(true);
  });
});
