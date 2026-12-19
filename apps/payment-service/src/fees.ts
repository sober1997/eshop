// Splits one vendor's share of an order into the platform fee and what is
// transferred to the vendor. The fee is rounded to the nearest cent and
// never exceeds the amount, so fee + vendor amount = total exactly: no
// cent is created or lost by rounding.
export const splitShare = (totalCents: number, feeBps: number) => {
  const feeCents = Math.min(
    totalCents,
    Math.max(0, Math.round((totalCents * feeBps) / 10_000))
  );
  return { feeCents, amountCents: totalCents - feeCents };
};
