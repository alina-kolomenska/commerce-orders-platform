import { z } from 'zod';

export interface OrderCursor {
  createdAt: Date;
  id: string;
}

const Decoded = z.tuple([z.iso.datetime(), z.uuid()]);

/** R-MGT-1: keyset position (createdAt DESC, id DESC), opaque to clients. */
export function encodeOrderCursor({ createdAt, id }: OrderCursor): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
}

export function decodeOrderCursor(cursor: string): OrderCursor | null {
  const parsed = Decoded.safeParse(Buffer.from(cursor, 'base64url').toString('utf8').split('|'));
  return parsed.success ? { createdAt: new Date(parsed.data[0]), id: parsed.data[1] } : null;
}
