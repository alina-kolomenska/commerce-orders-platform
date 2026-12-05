import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ErrorResponse } from '@orders/shared';
import { describe, expect, it } from 'vitest';
import { OrderTooLargeError } from '../orders/domain/pricing.js';
import { DomainError } from './domain-error.js';
import { toErrorResponse } from './error-response.js';
import { validationExceptionFactory } from './validation.js';

describe('toErrorResponse (spec §9 envelope)', () => {
  it.each([
    ['CUSTOMER_NOT_FOUND', 422],
    ['PRODUCT_NOT_FOUND', 422],
    ['PRICE_NOT_AVAILABLE_IN_CURRENCY', 422],
    ['COUPON_NOT_FOUND', 422],
    ['COUPON_EXPIRED', 422],
    ['COUPON_NOT_APPLICABLE', 422],
    ['ORDER_TOO_LARGE', 422],
    ['INSUFFICIENT_STOCK', 409],
    ['COUPON_ALREADY_USED', 409],
    ['IDEMPOTENCY_KEY_REUSED', 409],
    ['IDEMPOTENCY_KEY_REQUIRED', 400],
    ['ORDER_NOT_FOUND', 404],
  ] as const)('maps DomainError %s to HTTP %i', (code, status) => {
    const result = toErrorResponse(new DomainError(code, 'msg', { x: 1 }));
    expect(result.status).toBe(status);
    expect(result.body).toEqual({ error: { code, message: 'msg', details: { x: 1 } } });
  });

  it('omits details when the domain error has none', () => {
    expect(toErrorResponse(new DomainError('ORDER_NOT_FOUND', 'm')).body).toEqual({
      error: { code: 'ORDER_NOT_FOUND', message: 'm' },
    });
  });

  it('[R-ORD-5] maps the pricing OrderTooLargeError to 422 ORDER_TOO_LARGE', () => {
    const result = toErrorResponse(new OrderTooLargeError({ subtotalMinor: 3e9, maxMinor: 2_147_483_647 }));
    expect(result.status).toBe(422);
    expect(ErrorResponse.parse(result.body).error.code).toBe('ORDER_TOO_LARGE');
  });

  it('passes through the VALIDATION_ERROR envelope from the validation pipe', () => {
    const exception = validationExceptionFactory([{ message: 'bad', path: ['email'] }]);
    expect(toErrorResponse(exception)).toEqual({ status: 400, body: exception.getResponse() });
  });

  it('maps an unknown route to 404 ROUTE_NOT_FOUND', () => {
    const result = toErrorResponse(new NotFoundException('Cannot GET /api/nope'));
    expect(result.status).toBe(404);
    expect(ErrorResponse.parse(result.body).error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('maps other 400 HttpExceptions (e.g. malformed JSON) to VALIDATION_ERROR', () => {
    const result = toErrorResponse(new BadRequestException('Unexpected token'));
    expect(result.status).toBe(400);
    expect(ErrorResponse.parse(result.body).error.code).toBe('VALIDATION_ERROR');
  });

  it('maps a body-parser error (status + type, not an HttpException) to its 4xx status', () => {
    const parseError = Object.assign(new SyntaxError('Unexpected token'), {
      status: 400,
      type: 'entity.parse.failed',
    });
    const result = toErrorResponse(parseError);
    expect(result.status).toBe(400);
    expect(ErrorResponse.parse(result.body).error.code).toBe('VALIDATION_ERROR');
  });

  it('maps unknown errors to 500 INTERNAL_ERROR without leaking the message', () => {
    const result = toErrorResponse(new Error('connection string postgres://secret'));
    expect(result).toEqual({
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
    });
  });
});
