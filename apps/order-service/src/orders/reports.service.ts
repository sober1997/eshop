import prisma from '@packages/libs/prisma';

const SOLD = ['PAID', 'SHIPPED', 'DELIVERED'];

export type CategorySales = {
  category: string;
  revenueCents: number;
  units: number;
  orderCount: number;
};

// Revenue, units and orders per product category for sold (paid or later)
// shop orders created in [from, to). The $match runs on the
// { status, createdAt } index; items are unwound because each shop order
// can hold products of several categories.
export const salesByCategory = async (
  from: Date,
  to: Date
): Promise<CategorySales[]> => {
  const rows = await prisma.shop_orders.aggregateRaw({
    pipeline: [
      {
        $match: {
          status: { $in: SOLD },
          createdAt: {
            $gte: { $date: from.toISOString() },
            $lt: { $date: to.toISOString() },
          },
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.category',
          revenueCents: { $sum: '$items.totalCents' },
          units: { $sum: '$items.quantity' },
          orders: { $addToSet: '$orderId' },
        },
      },
      {
        $project: {
          _id: 0,
          category: '$_id',
          revenueCents: 1,
          units: 1,
          orderCount: { $size: '$orders' },
        },
      },
      { $sort: { revenueCents: -1, category: 1 } },
    ],
  });
  return rows as unknown as CategorySales[];
};
