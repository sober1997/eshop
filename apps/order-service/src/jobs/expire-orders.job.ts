import cron from 'node-cron';
import type { Logger } from 'pino';
import redis from '@packages/libs/redis';
import { expireOverdueOrders } from '../orders/lifecycle.service';

// Every minute, cancel unpaid orders past their payment window so their
// stock goes back on sale. Every replica schedules it; a Redis lock (with
// an expiry, so a crashed holder cannot block it) lets one run it.
export const scheduleOrderExpiry = (logger: Logger) =>
  cron.schedule('* * * * *', async () => {
    const acquired = await redis
      .set('lock:order-expiry', String(process.pid), 'EX', 55, 'NX')
      .catch(() => null);
    if (!acquired) return;
    try {
      const { found, cancelled } = await expireOverdueOrders();
      if (found > 0) logger.info({ found, cancelled }, 'expired unpaid orders');
    } catch (err) {
      logger.error({ err }, 'order expiry failed');
    }
  });
