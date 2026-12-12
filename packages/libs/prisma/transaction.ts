import prisma from '@packages/libs/prisma';

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// MongoDB aborts a transaction that writes a document another open
// transaction has written (a write conflict) instead of waiting for it.
// Prisma reports that as P2034. The whole transaction is safe to run
// again, so it is retried with jittered exponential backoff, which spreads
// the retries of many contending checkouts apart.
const isWriteConflict = (error: unknown) => {
  const e = error as { code?: string; message?: string };
  return (
    e?.code === 'P2034' ||
    /WriteConflict|TransientTransactionError/.test(e?.message ?? '')
  );
};

export const MAX_ATTEMPTS = 10;

export const inTransaction = async <T>(
  work: (tx: Tx) => Promise<T>
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        maxWait: 5_000,
        timeout: 10_000,
      });
    } catch (error) {
      if (!isWriteConflict(error) || attempt >= MAX_ATTEMPTS) throw error;
      const backoff = Math.min(1000, 10 * 2 ** attempt);
      await new Promise((resolve) =>
        setTimeout(resolve, backoff / 2 + Math.random() * backoff)
      );
    }
  }
};
