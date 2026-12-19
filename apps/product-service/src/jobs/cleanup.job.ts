import cron from 'node-cron';
import type { Logger } from 'pino';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { deleteStoredImage } from '../controllers/images.controller';

// Unattached product uploads are kept this long, so a seller filling in
// the product form does not lose images uploaded a moment earlier.
export const ORPHAN_IMAGE_TTL_MS = 24 * 60 * 60 * 1000;
const BATCH = 100;

// 1. Products whose restore window has passed are deleted for good. Their
//    images are detached first and become unattached uploads.
// 2. Unattached uploads older than ORPHAN_IMAGE_TTL_MS are deleted from
//    storage, then from MongoDB. A failed file delete keeps the record, so
//    the next run retries it.
export const runCleanup = async (logger: Logger, now = new Date()) => {
  const expired = await prisma.products.findMany({
    where: { isDeleted: true, deletedAt: { lte: now } },
    select: { id: true },
    take: BATCH,
  });
  for (const { id } of expired) {
    await prisma.$transaction([
      prisma.images.updateMany({ where: { productId: id }, data: { productId: null } }),
      prisma.products.delete({ where: { id } }),
    ]);
  }

  const orphans = await prisma.images.findMany({
    where: {
      kind: 'product',
      OR: [{ productId: { isSet: false } }, { productId: null }],
      createdAt: { lt: new Date(now.getTime() - ORPHAN_IMAGE_TTL_MS) },
    },
    select: { id: true, file_id: true, storage: true },
    take: BATCH,
  });
  let failed = 0;
  for (const image of orphans) {
    try {
      await deleteStoredImage(image);
    } catch (err) {
      failed++;
      logger.warn({ err, imageId: image.id }, 'could not delete image');
    }
  }

  logger.info(
    { purgedProducts: expired.length, deletedImages: orphans.length - failed, failed },
    'cleanup finished'
  );
};

// Every replica schedules the job; a Redis lock lets only one run it.
// The lock expires on its own, so a replica that dies mid-run cannot
// block the next hour's run.
export const scheduleCleanup = (logger: Logger) =>
  cron.schedule('0 * * * *', async () => {
    const acquired = await redis
      .set('lock:product-cleanup', String(process.pid), 'EX', 50 * 60, 'NX')
      .catch(() => null);
    if (!acquired) return;
    try {
      await runCleanup(logger);
    } catch (err) {
      logger.error({ err }, 'cleanup failed');
    }
  });
