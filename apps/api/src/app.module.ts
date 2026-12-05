import { type DynamicModule, Module } from '@nestjs/common';
import { type AppConfig } from './config/config.js';
import { HealthController } from './health/health.controller.js';
import { InfraModule } from './infra/infra.module.js';
import { OrderExpirationScheduler } from './orders/order-expiration.queue.js';
import { OrdersController } from './orders/orders.controller.js';
import { OrdersService } from './orders/orders.service.js';
import { ProductsController } from './products/products.controller.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [InfraModule.register(config)],
      controllers: [HealthController, ProductsController, OrdersController],
      providers: [OrdersService, OrderExpirationScheduler],
    };
  }
}
