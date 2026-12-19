import { splitShare } from './fees';

describe('splitShare', () => {
  it('takes the fee in basis points and gives the vendor the rest', () => {
    expect(splitShare(10_000, 1_000)).toEqual({
      feeCents: 1_000,
      amountCents: 9_000,
    });
  });

  it('rounds the fee to the nearest cent without losing a cent', () => {
    // 10% of 1,005 is 100.5 cents.
    expect(splitShare(1_005, 1_000)).toEqual({
      feeCents: 101,
      amountCents: 904,
    });
    for (const total of [1, 99, 1_234, 99_999]) {
      const { feeCents, amountCents } = splitShare(total, 333);
      expect(feeCents + amountCents).toBe(total);
    }
  });

  it('handles no fee and a 100% fee', () => {
    expect(splitShare(500, 0)).toEqual({ feeCents: 0, amountCents: 500 });
    expect(splitShare(500, 10_000)).toEqual({ feeCents: 500, amountCents: 0 });
  });
});
