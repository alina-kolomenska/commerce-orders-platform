import { describe, expect, it } from 'vitest';
import { throttledWarn } from './throttled-warn.js';

describe('throttledWarn', () => {
  it('logs the first error, suppresses repeats within the window, then logs again', () => {
    const lines: string[] = [];
    let now = 1_000;
    const warn = throttledWarn({ warn: (m: string) => lines.push(m) }, 'api-queue', 30_000, () => now);

    warn(new Error('ECONNREFUSED'));
    now += 29_999;
    warn(new Error('ECONNREFUSED'));
    now += 1;
    warn(new Error('script failed'));

    expect(lines).toEqual(['api-queue: ECONNREFUSED', 'api-queue: script failed']);
  });
});
