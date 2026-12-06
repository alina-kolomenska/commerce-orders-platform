import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import {
  CreateOrderRequest,
  IdempotencyKey,
  ListOrdersQuery,
  type ListOrdersResponse,
  type Order,
  OrderId,
  type OrderQuote,
  PaymentRequest,
  type PaymentResponse,
} from '@orders/shared';
import { DomainError } from '../http/domain-error.js';
import { OrderTransitionsService } from './order-transitions.service.js';
import { OrdersService } from './orders.service.js';

interface StatusResponse {
  status(code: number): void;
}

@Controller('orders')
export class OrdersController {
  constructor(
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(OrderTransitionsService) private readonly transitions: OrderTransitionsService,
  ) {}

  @Get()
  list(@Query({ schema: ListOrdersQuery }) query: ListOrdersQuery): Promise<ListOrdersResponse> {
    return this.orders.list(query);
  }

  @Get(':id')
  get(@Param('id', { schema: OrderId }) id: string): Promise<Order> {
    return this.orders.get(id);
  }

  /** Spec §9: 201 for both a successful and a recorded failed attempt. */
  @Post(':id/payments')
  @HttpCode(201)
  pay(
    @Param('id', { schema: OrderId }) id: string,
    @Body({ schema: PaymentRequest }) body: PaymentRequest,
  ): Promise<PaymentResponse> {
    return this.transitions.pay(id, body.outcome);
  }

  @Post(':id/refund')
  @HttpCode(200)
  refund(@Param('id', { schema: OrderId }) id: string): Promise<Order> {
    return this.transitions.refund(id);
  }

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
