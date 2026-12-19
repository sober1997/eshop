// Prices an order from MongoDB's current product data (never from prices
// the client sends) and splits it into one shop order per vendor.
// Everything is integer cents.

export const toCents = (dollars: number) => Math.round(dollars * 100);

export type PricedProduct = {
  id: string;
  shopId: string;
  title: string;
  slug: string;
  category: string;
  image: string | null;
  salePrice: number;
  discountCodeIds: string[];
};

export type CartLine = {
  product: PricedProduct;
  quantity: number;
  color?: string;
  size?: string;
};

export type Coupon = {
  id: string;
  code: string;
  shopId: string;
  type: 'percentage' | 'flat';
  value: number;
};

export type PricedItem = {
  productId: string;
  title: string;
  slug: string;
  category: string;
  image: string | null;
  unitPriceCents: number;
  quantity: number;
  discountCents: number;
  totalCents: number;
  color: string | null;
  size: string | null;
};

export type PricedShopOrder = {
  shopId: string;
  items: PricedItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
};

export type PricedOrder = {
  shopOrders: PricedShopOrder[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  itemCount: number;
  couponApplied: boolean;
};

// Splits `amount` cents across `weights` in proportion, so the parts sum
// to exactly `amount` (largest remainder method). Rounding each part on
// its own could lose or invent a cent.
export const allocate = (amount: number, weights: number[]): number[] => {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total === 0) return weights.map(() => 0);
  const exact = weights.map((w) => (amount * w) / total);
  const parts = exact.map(Math.floor);
  let left = amount - parts.reduce((sum, p) => sum + p, 0);
  const byRemainder = exact
    .map((value, i) => ({ i, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const { i } of byRemainder) {
    if (left-- <= 0) break;
    parts[i] += 1;
  }
  return parts;
};

// A coupon belongs to one shop and applies to that shop's products that
// list it. Percentage: that share of each eligible line. Flat: once per
// order, capped at the eligible amount, spread across eligible lines.
const discountsFor = (lines: CartLine[], coupon: Coupon | undefined) => {
  const lineTotals = lines.map(
    (l) => toCents(l.product.salePrice) * l.quantity
  );
  if (!coupon) return lineTotals.map(() => 0);

  const eligible = lines.map(
    (l) =>
      l.product.shopId === coupon.shopId &&
      l.product.discountCodeIds.includes(coupon.id)
  );
  if (coupon.type === 'percentage') {
    return lineTotals.map((t, i) =>
      eligible[i] ? Math.round((t * coupon.value) / 100) : 0
    );
  }
  const weights = lineTotals.map((t, i) => (eligible[i] ? t : 0));
  const eligibleTotal = weights.reduce((sum, w) => sum + w, 0);
  return allocate(Math.min(toCents(coupon.value), eligibleTotal), weights);
};

export const priceOrder = (lines: CartLine[], coupon?: Coupon): PricedOrder => {
  const discounts = discountsFor(lines, coupon);
  const byShop = new Map<string, PricedItem[]>();

  lines.forEach((line, i) => {
    const unitPriceCents = toCents(line.product.salePrice);
    const gross = unitPriceCents * line.quantity;
    const item: PricedItem = {
      productId: line.product.id,
      title: line.product.title,
      slug: line.product.slug,
      category: line.product.category,
      image: line.product.image,
      unitPriceCents,
      quantity: line.quantity,
      discountCents: discounts[i],
      totalCents: gross - discounts[i],
      color: line.color ?? null,
      size: line.size ?? null,
    };
    byShop.set(line.product.shopId, [
      ...(byShop.get(line.product.shopId) ?? []),
      item,
    ]);
  });

  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const shopOrders = [...byShop].map(([shopId, items]) => {
    const subtotalCents = sum(items.map((i) => i.unitPriceCents * i.quantity));
    const discountCents = sum(items.map((i) => i.discountCents));
    return {
      shopId,
      items,
      subtotalCents,
      discountCents,
      totalCents: subtotalCents - discountCents,
    };
  });

  return {
    shopOrders,
    subtotalCents: sum(shopOrders.map((s) => s.subtotalCents)),
    discountCents: sum(shopOrders.map((s) => s.discountCents)),
    totalCents: sum(shopOrders.map((s) => s.totalCents)),
    itemCount: sum(lines.map((l) => l.quantity)),
    couponApplied: sum(discounts) > 0,
  };
};
