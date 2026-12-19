import prisma from '@packages/libs/prisma';
import type { PricedProduct } from './domain/pricing';

// Reads the product fields checkout needs. Products belong to the catalog
// (product-service); this service reads them and, inside the checkout
// transaction, only ever changes their stock.

export type CatalogProduct = PricedProduct & {
  stock: number;
  isDeleted: boolean;
  shopName: string;
};

export const loadProducts = async (ids: string[]) => {
  const rows = await prisma.products.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      shopId: true,
      title: true,
      slug: true,
      category: true,
      sale_price: true,
      stock: true,
      isDeleted: true,
      discount_codes: true,
      images: { select: { url: true }, take: 1 },
      Shop: { select: { name: true } },
    },
  });
  return new Map<string, CatalogProduct>(
    rows.map((p) => [
      p.id,
      {
        id: p.id,
        shopId: p.shopId,
        title: p.title,
        slug: p.slug,
        category: p.category,
        image: p.images[0]?.url ?? null,
        salePrice: p.sale_price,
        discountCodeIds: p.discount_codes,
        stock: p.stock,
        isDeleted: p.isDeleted,
        shopName: p.Shop.name,
      },
    ])
  );
};
