import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { buildOpenApi, serveDocs } from '@packages/libs/service/api';
import { createServiceApp, finishServiceApp } from '@packages/libs/service/app';
import { createRoutes } from './routes';

// Builds the HTTP app; main.ts starts it and the integration tests drive
// it directly.
export const createOrderApp = ({
  corsOrigins,
  paymentTimeoutMs,
}: {
  corsOrigins: string[];
  paymentTimeoutMs: number;
}) => {
  const { app, logger, registry } = createServiceApp({
    service: 'order-service',
    corsOrigins,
    readinessChecks: {
      mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
      redis: () => redis.ping(),
    },
  });

  const { router, api } = createRoutes({ paymentTimeoutMs, logger });
  serveDocs(
    app,
    buildOpenApi(api, {
      title: 'eshop order API',
      version: '1.0.0',
      description: 'Carts, checkout, orders and their fulfilment by vendors.',
      basePath: '/api/v1',
      tags: [
        { name: 'Cart' },
        { name: 'Orders', description: 'Checkout and order history' },
        { name: 'Seller orders', description: "A vendor's part of each order" },
        { name: 'Admin' },
      ],
    })
  );
  app.use('/api/v1', router);
  finishServiceApp(app);
  return { app, logger, registry };
};
