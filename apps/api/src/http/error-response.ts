import { HttpException } from '@nestjs/common';
import { ErrorResponse, type ErrorCode } from '@orders/shared';
import { OrderTooLargeError } from '../orders/domain/pricing.js';
import { DomainError } from './domain-error.js';

/** HTTP status per error code (spec §9 error catalogue). */
const STATUS_BY_CODE = {
  VALIDATION_ERROR: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  ORDER_NOT_FOUND: 404,
  NOTIFICATION_NOT_FOUND: 404,
  ROUTE_NOT_FOUND: 404,
  CUSTOMER_NOT_FOUND: 422,
  PRODUCT_NOT_FOUND: 422,
  PRICE_NOT_AVAILABLE_IN_CURRENCY: 422,
  COUPON_NOT_FOUND: 422,
  COUPON_EXPIRED: 422,
  COUPON_NOT_APPLICABLE: 422,
  ORDER_TOO_LARGE: 422,
  INSUFFICIENT_STOCK: 409,
  COUPON_ALREADY_USED: 409,
  ORDER_NOT_PAYABLE: 409,
  ORDER_EXPIRED: 409,
  ORDER_NOT_REFUNDABLE: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  NOTIFICATION_NOT_RETRYABLE: 409,
  INTERNAL_ERROR: 500,
} as const satisfies Record<ErrorCode, number>;

export interface ErrorResult {
  status: number;
  body: ErrorResponse;
}

function envelope(code: ErrorCode, message: string, details?: unknown): ErrorResult {
  const error = details === undefined ? { code, message } : { code, message, details };
  return { status: STATUS_BY_CODE[code], body: { error } };
}

/** express body-parser errors (`http-errors`) carry a 4xx `status` and a `type`, but are not HttpExceptions. */
function clientErrorStatus(exception: unknown): number | undefined {
  const { status, type } = (exception ?? {}) as { status?: unknown; type?: unknown };
  return typeof status === 'number' && status >= 400 && status < 500 && typeof type === 'string'
    ? status
    : undefined;
}

/** Maps any thrown value to the spec §9 envelope; unknown errors never leak their message. */
export function toErrorResponse(exception: unknown): ErrorResult {
  if (exception instanceof DomainError) {
    return envelope(exception.code, exception.message, exception.details);
  }
  if (exception instanceof OrderTooLargeError) {
    return envelope('ORDER_TOO_LARGE', exception.message, exception.details);
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    if (ErrorResponse.safeParse(response).success) return { status, body: response as ErrorResponse };
    if (status === 404) return envelope('ROUTE_NOT_FOUND', exception.message);
    if (status === 400) return envelope('VALIDATION_ERROR', exception.message);
    if (status < 500) {
      return { status, body: { error: { code: 'VALIDATION_ERROR', message: exception.message } } };
    }
  }
  const clientStatus = clientErrorStatus(exception);
  if (clientStatus !== undefined) {
    const message = clientStatus === 400 ? 'Malformed request body' : 'Invalid request';
    return { status: clientStatus, body: { error: { code: 'VALIDATION_ERROR', message } } };
  }
  return envelope('INTERNAL_ERROR', 'Internal server error');
}
