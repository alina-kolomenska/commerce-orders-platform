import { Body, Controller, Headers, HttpCode, Inject, Post, Res } from '@nestjs/common';
import { CreateOrderRequest, IdempotencyKey, type Order, type OrderQuote } from '@orders/shared';
import { DomainError } from '../http/domain-error.js';
import { OrdersService } from './orders.service.js';

interface StatusResponse {
  status(code: number): void;
}

@Controller('orders')
export class OrdersController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Post('preview')
  @HttpCode(200)
  preview(@Body({ schema: CreateOrderRequest }) body: CreateOrderRequest): Promise<OrderQuote> {
    return this.orders.preview(body);
  }

  /** R-IDM-1: 201 for a new order, 200 when the same key and body replay an existing one. */
  @Post()
  async create(
    @Body({ schema: CreateOrderRequest }) body: CreateOrderRequest,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Res({ passthrough: true }) res: StatusResponse,
  ): Promise<Order> {
    const key = IdempotencyKey.safeParse(rawKey);
    if (!key.success) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header must be a UUID');
    }
    const { order, replayed } = await this.orders.create(body, key.data.toLowerCase());
    res.status(replayed ? 200 : 201);
    return order;
  }
}
