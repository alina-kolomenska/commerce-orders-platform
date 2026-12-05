import { type ErrorCode } from '@orders/shared';

/** A spec §9 business error; the global exception filter maps `code` to its HTTP status. */
export class DomainError extends Error {
  constructor(
    readonly code: Exclude<ErrorCode, 'VALIDATION_ERROR' | 'ROUTE_NOT_FOUND' | 'INTERNAL_ERROR'>,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
