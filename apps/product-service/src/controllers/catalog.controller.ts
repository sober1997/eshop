import type { Request, Response } from 'express';
import prisma from '@packages/libs/prisma';
import { NotFoundError } from '@packages/error-handler';
import { paginated, skipFor } from '@packages/utils/pagination';
import { asyncHandler } from '@packages/utils/async-handler';
import { categoriesCache } from '../services/product-cache';

// GET /categories
export const getCategories = asyncHandler(async (_req: Request, res: Response) => {
  const tree = await categoriesCache.getOrLoad('all', () =>
    prisma.site_config.findFirst({
      select: { categories: true, subCategories: true },
    })
  );
  if (!tree) throw new NotFoundError('Categories are not configured');
  res.json({ data: tree });
});

// PUT /admin/categories: replaces the whole category tree.
export const replaceCategories = asyncHandler(
  async (req: Request, res: Response) => {
    const { categories, subCategories } = req.body as {
      categories: string[];
      subCategories: Record<string, string[]>;
    };
    const existing = await prisma.site_config.findFirst({ select: { id: true } });
    const config = existing
      ? await prisma.site_config.update({
          where: { id: existing.id },
          data: { categories, subCategories },
        })
      : await prisma.site_config.create({ data: { categories, subCategories } });
    await categoriesCache.invalidate('all');
    res.json({
      data: {
        categories: config.categories,
        subCategories: config.subCategories,
      },
    });
  }
);

// Public shop fields. Never include the seller relation: it holds the
// seller's password hash and contact details.
const shopSelect = {
  id: true,
  name: true,
  bio: true,
  category: true,
  avator: true,
  coverBanner: true,
  address: true,
  opening_hours: true,
  website: true,
  socialLinks: true,
  ratings: true,
  createdAt: true,
  _count: { select: { followers: true, products: true } },
} as const;

// GET /shops
export const listShops = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, category } = req.query as unknown as {
    page: number;
    limit: number;
    category?: string[];
  };
  const where = category?.length ? { category: { in: category } } : {};
  const [shops, total] = await Promise.all([
    prisma.shops.findMany({
      where,
      select: shopSelect,
      orderBy: { createdAt: 'desc' },
      skip: skipFor(page, limit),
      take: limit,
    }),
    prisma.shops.count({ where }),
  ]);
  res.json(paginated(shops, { page, limit, total }));
});

// GET /shops/top: the ten shops with the highest revenue from paid orders.
export const topShops = asyncHandler(async (_req: Request, res: Response) => {
  const revenue = await prisma.shop_orders.groupBy({
    by: ['shopId'],
    where: { status: { in: ['PAID', 'SHIPPED', 'DELIVERED'] } },
    _sum: { totalCents: true },
    orderBy: { _sum: { totalCents: 'desc' } },
    take: 10,
  });
  const shops = await prisma.shops.findMany({
    where: { id: { in: revenue.map((row) => row.shopId) } },
    select: shopSelect,
  });
  const byId = new Map(shops.map((shop) => [shop.id, shop]));
  const data = revenue
    .filter((row) => byId.has(row.shopId))
    .map((row) => ({
      ...byId.get(row.shopId),
      totalSalesCents: row._sum?.totalCents ?? 0,
    }));
  res.json({ data });
});
