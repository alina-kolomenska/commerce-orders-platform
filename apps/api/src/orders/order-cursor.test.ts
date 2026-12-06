import { describe, expect, it } from 'vitest';
import { decodeOrderCursor, encodeOrderCursor } from './order-cursor.js';

describe('order list cursor', () => {
  const position = {
    createdAt: new Date('2026-12-05T12:00:00.123Z'),
    id: '6f1c2c4e-0000-4000-8000-000000000001',
  };

  it('[R-MGT-1] round-trips (createdAt, id) through an opaque string', () => {
    const cursor = encodeOrderCursor(position);
    expect(cursor).not.toContain(position.id);
    expect(decodeOrderCursor(cursor)).toEqual(position);
  });

  it('[R-MGT-1] returns null for a tampered or malformed cursor', () => {
    expect(decodeOrderCursor('not-a-cursor')).toBeNull();
    expect(decodeOrderCursor(Buffer.from('garbage|x').toString('base64url'))).toBeNull();
    expect(
      decodeOrderCursor(Buffer.from('2026-12-05T12:00:00.123Z|not-a-uuid').toString('base64url')),
    ).toBeNull();
  });
});
