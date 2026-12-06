import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { type AppConfig } from '../config/config.js';
import { InfraModule } from '../infra/infra.module.js';
import { EMAIL_TRANSPORT } from '../infra/tokens.js';
import { ReconcileService } from '../maintenance/reconcile.service.js';
import { EmailScheduler } from '../notifications/email.queue.js';
import { type EmailTransport } from '../notifications/email-transport.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SimulatedEmailTransport } from '../notifications/simulated-email-transport.js';
import { OrderExpirationScheduler } from '../orders/order-expiration.queue.js';
import { OrderTransitionsService } from '../orders/order-transitions.service.js';
import { QueueWorkers } from './queue-workers.js';

/** Adapters for the worker's ports; defaults to the simulated transport configured by env (spec §7). */
export interface WorkerPorts {
  emailTransport?: EmailTransport;
}

/** The worker process (spec §7): no HTTP, all BullMQ processors and the reconcile scheduler. */
@Module({})
export class WorkerModule {
  static register(config: AppConfig, ports: WorkerPorts = {}): DynamicModule {
    const emailLogger = new Logger('EmailTransport');
    return {
      module: WorkerModule,
      imports: [InfraModule.register(config)],
      providers: [
        OrderTransitionsService,
        OrderExpirationScheduler,
        EmailScheduler,
        NotificationsService,
        ReconcileService,
        QueueWorkers,
        {
          provide: EMAIL_TRANSPORT,
          useFactory: () =>
            ports.emailTransport ??
            new SimulatedEmailTransport(
              { mode: config.EMAIL_SIMULATION_MODE, failFirstN: config.EMAIL_FAIL_FIRST_N },
              (message) => emailLogger.log(message),
            ),
        },
      ],
    };
  }
}
