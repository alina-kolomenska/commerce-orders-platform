/** DI tokens; explicit `@Inject` because Vitest's esbuild transform emits no decorator metadata. */
export const CONFIG = Symbol('CONFIG');
export const PRISMA = Symbol('PRISMA');
export const REDIS = Symbol('REDIS');
export const ORDER_EXPIRATION_QUEUE = Symbol('ORDER_EXPIRATION_QUEUE');
export const QUEUE_REDIS = Symbol('QUEUE_REDIS');
