import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import { toErrorResponse } from './error-response.js';

interface JsonResponse {
  status(code: number): { json(body: unknown): void };
}

/** Every error leaves the API as the spec §9 envelope; 5xx causes are logged, never returned. */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const { status, body } = toErrorResponse(exception);
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    host.switchToHttp().getResponse<JsonResponse>().status(status).json(body);
  }
}
