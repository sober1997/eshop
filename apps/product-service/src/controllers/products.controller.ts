import type { Request, Response } from 'express';
import prisma from '@packages/libs/prisma';
import type { Prisma } from 'prisma/generated/client';
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@packages/error-handler';
import { paginated } from '@packages/utils/pagination';
import { asyncHandler } from '@packages/utils/async-handler';
import type {
  AdminProductListQuery,
  CreateProductBody,
  ProductListQuery,
  UpdateProductBody,
} from '../schemas';
import {
  buildListPipeline,
  orderByIds,
  readFacet,
  type CatalogFilter,
} from '../services/catalog-query';
import { sanitizeDescription } from '../services/sanitize';
import { productCache } from '../services/product-cache';

// Deleted products can be restored for this long after a delete; the
// cleanup job removes them for good afterwards.
export const RESTORE_WINDOW_MS = 24 * 60 * 60 * 1000;

const listInclude = { images: true, Shop: true } as const;

type Seller = { id: string; shop?: { id: string } | null };
type AuthedRequest = Request & { role?: string; seller?: Seller };

const listProducts = async (
  filter: CatalogFilter,
  { sort, page, limit }: Pick<ProductListQuery, 'sort' | 'page' | 'limit'>
) => {
  const raw = await prisma.products.aggregateRaw({
    pipeline: buildListPipeline(
      filter,
      sort,
      page,
      limit
    ) as Prisma.InputJsonValue[],
  });
  const { ids, total } = readFacet(raw);
  const rows = ids.length
    ? await prisma.products.findMany({
        where: { id: { in: ids } },
        include: listInclude,
      })
    : [];
  return paginated(orderByIds(ids, rows), { page, limit, total });
};

const splitQuery = ({ page, limit, sort, ...filter }: ProductListQuery) => ({
  filter,
  paging: { page, limit, sort },
});

// GET /products
export const listCatalog = asyncHandler(async (req: Request, res: Response) => {
  const { filter, paging } = splitQuery(req.query as unknown as ProductListQuery);
  res.json(await listProducts(filter, paging));
});

// GET /admin/products
export const listAllProducts = asyncHandler(
  async (req: Request, res: Response) => {
    const { filter, paging } = splitQuery(
      req.query as unknown as AdminProductListQuery
    );
    res.json(await listProducts(filter, paging));
  }
);

// GET /sellers/me/products
export const listOwnProducts = asyncHandler(
  async (req: AuthedRequest, res: Response) => {
    const shopId = req.seller?.shop?.id;
    const { page, limit, deleted } = req.query as unknown as {
      page: number;
      limit: number;
      deleted: 'true' | 'false' | 'all';
    };
    if (!shopId) {
      return res.json(paginated([], { page, limit, total: 0 }));
    }
    return res.json(
      await listProducts({ shopId, deleted }, { page, limit, sort: 'newest' })
    );
  }
);

// GET /products/:slug, served from Redis when cached (cache-aside).
export const getProduct = asyncHandler(async (req: Request, res: Response) => {
  const { slug } = req.params;
  const product = await productCache.getOrLoad(slug, async () => {
    const found = await prisma.products.findUnique({
      where: { slug },
      include: listInclude,
    });
    return found && !found.isDeleted ? found : null;
  });
  if (!product) throw new NotFoundError('Product not found');
  res.json({ data: product });
});

// Discount codes attached to a product must belong to its seller.
const assertOwnDiscountCodes = async (sellerId: string, ids: string[]) => {
  if (ids.length === 0) return;
  const owned = await prisma.discount_codes.count({
    where: { id: { in: ids }, sellerId },
  });
  if (owned !== new Set(ids).size) {
    throw new ValidationError('Unknown discount code', [
      { location: 'body', path: 'discountCodes', message: 'Unknown code' },
    ]);
  }
};

// Images are uploaded first (POST /images) and attached here. A product
// may use only its shop's own uploads that are free or already its own.
const attachableImages = async (
  shopId: string,
  ids: string[],
  productId?: string
) => {
  const usable = await prisma.images.count({
    where: {
      id: { in: ids },
      shopId,
      kind: 'product',
      OR: [
        { productId: { isSet: false } },
        { productId: null },
        ...(productId ? [{ productId }] : []),
      ],
    },
  });
  if (usable !== ids.length) {
    throw new ValidationError('Unknown or unavailable image', [
      { location: 'body', path: 'images', message: 'Upload the image first' },
    ]);
  }
  return ids.map((id) => ({ id }));
};

// POST /products
export const createProduct = asyncHandler(
  async (req: AuthedRequest, res: Response) => {
    const body = req.body as CreateProductBody;
    const seller = req.seller as Seller;
    const shopId = seller.shop?.id;
    if (!shopId) {
      throw new ConflictError('Create your shop before adding products');
    }

    await assertOwnDiscountCodes(seller.id, body.discountCodes);
    const images = await attachableImages(shopId, body.images);

    // The unique slug index rejects a duplicate; the error middleware
    // turns that into 409.
    const product = await prisma.products.create({
      data: {
        title: body.title,
        slug: body.slug,
        short_description: body.short_description,
        detailed_description: sanitizeDescription(body.detailed_description),
        category: body.category,
        subCategory: body.subCategory,
        tags: body.tags,
        brand: body.brand,
        warranty: body.warranty,
        video_url: body.video_url || undefined,
        cashOnDelivery: body.cash_on_delivery,
        colors: body.colors,
        sizes: body.sizes,
        stock: body.stock,
        sale_price: body.sale_price,
        regular_price: body.regular_price,
        custom_sepcifications: body.custom_specifications,
        custom_properties: body.customProperties,
        discount_codes: body.discountCodes,
        status: 'Active',
        shopId,
        images: { connect: images },
        // Queued for the search indexer, which embeds it in the background.
        embeddingDue: new Date(),
      },
      include: listInclude,
    });
    // Drop a cached "not found" for this slug.
    await productCache.invalidate(product.slug);

    res.status(201).location(`/api/v1/products/${product.slug}`);
    res.json({ data: product });
  }
);

// Loads a product the caller may change: a seller only their own shop's
// products, an admin any product.
const loadWritableProduct = async (req: AuthedRequest, id: string) => {
  const product = await prisma.products.findUnique({
    where: { id },
    select: {
      id: true,
      slug: true,
      shopId: true,
      isDeleted: true,
      deletedAt: true,
      Shop: { select: { sellerId: true } },
    },
  });
  if (!product) throw new NotFoundError('Product not found');
  if (req.role !== 'admin' && product.shopId !== req.seller?.shop?.id) {
    throw new AuthError('You can only change your own products');
  }
  return product;
};

// PATCH /products/:id
export const updateProduct = asyncHandler(
  async (req: AuthedRequest, res: Response) => {
    const body = req.body as UpdateProductBody;
    const product = await loadWritableProduct(req, req.params.id);
    if (product.isDeleted) {
      throw new ConflictError('Restore the product before editing it');
    }

    if (body.discountCodes) {
      await assertOwnDiscountCodes(product.Shop.sellerId, body.discountCodes);
    }
    const images = body.images
      ? await attachableImages(product.shopId, body.images, product.id)
      : undefined;

    const {
      images: _images,
      cash_on_delivery,
      discountCodes,
      detailed_description,
      video_url,
      ...fields
    } = body;

    const updated = await prisma.products.update({
      where: { id: product.id },
      data: {
        ...fields,
        // Re-embedded only if the searchable text changed: the indexer
        // compares a hash, so a price-only edit costs nothing.
        embeddingDue: new Date(),
        ...(detailed_description !== undefined && {
          detailed_description: sanitizeDescription(detailed_description),
        }),
        ...(video_url !== undefined && { video_url: video_url || null }),
        ...(cash_on_delivery !== undefined && {
          cashOnDelivery: cash_on_delivery,
        }),
        ...(discountCodes !== undefined && { discount_codes: discountCodes }),
        // Images left out are detached; the cleanup job deletes them.
        ...(images && { images: { set: images } }),
      },
      include: listInclude,
    });
    // The slug may have changed: drop both the old and the new key.
    await productCache.invalidate(product.slug, updated.slug);

    res.json({ data: updated });
  }
);

// DELETE /products/:id: soft delete, restorable for RESTORE_WINDOW_MS.
export const deleteProduct = asyncHandler(
  async (req: AuthedRequest, res: Response) => {
    const product = await loadWritableProduct(req, req.params.id);
    if (product.isDeleted) {
      throw new ConflictError('Product is already deleted');
    }

    const deleted = await prisma.products.update({
      where: { id: product.id },
      data: {
        isDeleted: true,
        deletedAt: new Date(Date.now() + RESTORE_WINDOW_MS),
      },
      select: { id: true, deletedAt: true },
    });
    await productCache.invalidate(product.slug);

    // deletedAt is when the product will be removed for good.
    res.json({ data: { id: deleted.id, purgeAt: deleted.deletedAt } });
  }
);

// POST /products/:id/restore
export const restoreProduct = asyncHandler(
  async (req: AuthedRequest, res: Response) => {
    const product = await loadWritableProduct(req, req.params.id);
    if (!product.isDeleted) {
      throw new ConflictError('Product is not deleted');
    }
    if (product.deletedAt && product.deletedAt <= new Date()) {
      throw new ConflictError('The restore window for this product has passed');
    }

    const restored = await prisma.products.update({
      where: { id: product.id },
      data: { isDeleted: false, deletedAt: null },
      include: listInclude,
    });
    await productCache.invalidate(product.slug);
    res.json({ data: restored });
  }
);
