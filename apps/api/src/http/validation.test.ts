import { BadRequestException } from '@nestjs/common';
import { CreateOrderRequest, ErrorResponse } from '@orders/shared';
import { describe, expect, it } from 'vitest';
import { createValidationPipe, validationExceptionFactory } from './validation.js';

describe('validationExceptionFactory', () => {
  it('returns 400 with the spec §9 VALIDATION_ERROR envelope and the issues in details', async () => {
    const result = await CreateOrderRequest['~standard'].validate({ email: 'nope', items: [] });
    if (!('issues' in result) || !result.issues) throw new Error('expected validation issues');

    const exception = validationExceptionFactory(result.issues);

    expect(exception).toBeInstanceOf(BadRequestException);
    expect(exception.getStatus()).toBe(400);
    const body = ErrorResponse.parse(exception.getResponse());
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toBe('Request validation failed');
    expect(body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['email'] }),
        expect.objectContaining({ path: ['items'] }),
      ]),
    );
    expect(Object.keys(exception.getResponse() as object)).toEqual(['error']);
  });
});

describe('createValidationPipe', () => {
  const metadata = { type: 'body' as const, schema: CreateOrderRequest };

  it('rejects an invalid body with the VALIDATION_ERROR envelope', async () => {
    const error: unknown = await createValidationPipe()
      .transform({ email: 'nope', items: [] }, metadata)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(ErrorResponse.parse((error as BadRequestException).getResponse()).error.code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('passes the parsed (normalised) value to the handler', async () => {
    const value: unknown = await createValidationPipe().transform(
      { email: ' A@B.CO ', items: [{ productId: 'p', quantity: 1 }] },
      metadata,
    );
    expect(value).toEqual({ email: 'a@b.co', items: [{ productId: 'p', quantity: 1 }] });
  });
});
