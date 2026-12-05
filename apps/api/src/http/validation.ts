import { BadRequestException, StandardSchemaValidationPipe } from '@nestjs/common';

/** Structural subset of a Standard Schema issue (https://standardschema.dev). */
interface SchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

const toPathSegment = (segment: PropertyKey | { readonly key: PropertyKey }): string | number => {
  const key = typeof segment === 'object' ? segment.key : segment;
  return typeof key === 'symbol' ? String(key) : key;
};

/** Spec §9: Zod failures → 400 `{ error: { code: 'VALIDATION_ERROR', message, details: issues } }`. */
export function validationExceptionFactory(issues: readonly SchemaIssue[]): BadRequestException {
  return new BadRequestException({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: issues.map((issue) => ({
        path: (issue.path ?? []).map(toPathSegment),
        message: issue.message,
      })),
    },
  });
}

export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({ exceptionFactory: validationExceptionFactory });
}
