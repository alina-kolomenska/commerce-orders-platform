/** DI tokens; explicit `@Inject` because Vitest's esbuild transform emits no decorator metadata. */
export const CONFIG = Symbol('CONFIG');
export const PRISMA = Symbol('PRISMA');
export const REDIS = Symbol('REDIS');
export const ORDER_EXPIRATION_QUEUE = Symbol('ORDER_EXPIRATION_QUEUE');
export const QUEUE_REDIS = Symbol('QUEUE_REDIS');
export const ORDER_EMAIL_QUEUE = Symbol('ORDER_EMAIL_QUEUE');
export const ORDER_MAINTENANCE_QUEUE = Symbol('ORDER_MAINTENANCE_QUEUE');
export const EMAIL_TRANSPORT = Symbol('EMAIL_TRANSPORT');
