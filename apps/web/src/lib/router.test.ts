import { describe, expect, it } from 'vitest';
import { matchRoute } from './router.js';

describe('matchRoute', () => {
  it('maps the three app paths and everything else to not-found', () => {
    expect(matchRoute('/')).toEqual({ name: 'checkout' });
    expect(matchRoute('/orders')).toEqual({ name: 'orders' });
    expect(matchRoute('/orders/')).toEqual({ name: 'orders' });
    expect(matchRoute('/orders/abc-123')).toEqual({ name: 'order', id: 'abc-123' });
    expect(matchRoute('/orders/a/b')).toEqual({ name: 'not-found' });
    expect(matchRoute('/nope')).toEqual({ name: 'not-found' });
  });

  it('treats a malformed percent-encoding as not-found instead of throwing', () => {
    expect(matchRoute('/orders/%E0')).toEqual({ name: 'not-found' });
    expect(matchRoute('/orders/a%20b')).toEqual({ name: 'order', id: 'a b' });
  });
});
