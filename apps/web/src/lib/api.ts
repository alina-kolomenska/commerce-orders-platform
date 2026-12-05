import { ErrorCode, ErrorResponse } from '@orders/shared';
import { type z } from 'zod';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3000/api';

/** A spec §9 error envelope from the API (or a network/contract failure mapped onto it). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR' | 'UNKNOWN',
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiRequest<S extends z.ZodType>(
  path: string,
  schema: S,
  init: RequestInit = {},
): Promise<z.infer<S>> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...init.headers },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the API. Is it running?');
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = ErrorResponse.safeParse(json);
    if (!parsed.success)
      throw new ApiError(response.status, 'UNKNOWN', `Request failed (${response.status})`);
    const code = ErrorCode.safeParse(parsed.data.error.code);
    throw new ApiError(
      response.status,
      code.success ? code.data : 'UNKNOWN',
      parsed.data.error.message,
      parsed.data.error.details,
    );
  }
  return schema.parse(json);
}
