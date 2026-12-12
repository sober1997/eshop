import prisma from '../prisma';
import { inTransaction, type Tx } from '../prisma/transaction';

// Kafka delivers at least once: after a crash or a rebalance a consumer can
// see an event it already handled. These helpers make the second delivery
// a no-op by recording the event id in processed_events, unique per
// (consumer, eventId).

const isDuplicate = (error: unknown) => (error as { code?: string })?.code === 'P2002';

// For effects in MongoDB: the id is recorded in the same transaction as the
// effect, so either both happen or neither does (exactly-once effect).
// Returns false when the event had already been processed.
export const processOnce = async (
  consumer: string,
  eventId: string,
  work: (tx: Tx) => Promise<void>
): Promise<boolean> => {
  try {
    await inTransaction(async (tx) => {
      await tx.processed_events.create({ data: { consumer, eventId } });
      await work(tx);
    });
    return true;
  } catch (error) {
    if (isDuplicate(error)) return false;
    throw error;
  }
};

// For effects outside MongoDB (an email, a call to another API), which
// cannot join the transaction: skip if recorded, do the work, then record.
// A crash between the two repeats the effect once, so the effect itself
// should tolerate that (at least once, not exactly once).
export const processOnceAfter = async (
  consumer: string,
  eventId: string,
  work: () => Promise<void>
): Promise<boolean> => {
  const seen = await prisma.processed_events.findUnique({
    where: { consumer_eventId: { consumer, eventId } },
    select: { id: true },
  });
  if (seen) return false;
  await work();
  try {
    await prisma.processed_events.create({ data: { consumer, eventId } });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
  }
  return true;
};
