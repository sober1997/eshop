import { z } from 'zod';
import { paginationQuery } from '@packages/utils/pagination';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Must be an ObjectId');

// Query strings arrive as "a,b" or as repeated keys (?a=1&a=2).
const csvList = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(','))
      .map((item) => item.trim())
      .filter(Boolean)
  );

const queryBoolean = z.enum(['true', 'false']).transform((v) => v === 'true');

export const productSorts = [
  'relevance',
  'newest',
  'price_asc',
  'price_desc',
  'top_sales',
  'rating',
] as const;
export type ProductSort = (typeof productSorts)[number];

export const productListQuery = paginationQuery
  .extend({
    q: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(productSorts).optional(),
    category: csvList.optional(),
    subCategory: z.string().trim().min(1).optional(),
    minPrice: z.coerce.number().min(0).optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    colors: csvList.optional(),
    sizes: csvList.optional(),
    shopId: objectId.optional(),
    // true: only products in a limited-time event; false: only regular ones.
    event: queryBoolean.optional(),
  })
  .refine(
    (q) =>
      q.minPrice === undefined ||
      q.maxPrice === undefined ||
      q.minPrice <= q.maxPrice,
    { path: ['minPrice'], message: 'minPrice must not exceed maxPrice' }
  )
  .refine((q) => q.sort !== 'relevance' || q.q !== undefined, {
    path: ['sort'],
    message: 'sort=relevance needs a search query (q)',
  });
export type ProductListQuery = z.infer<typeof productListQuery>;

export const adminProductListQuery = productListQuery.and(
  z.object({
    deleted: z.enum(['true', 'false', 'all']).default('false'),
  })
);
export type AdminProductListQuery = z.infer<typeof adminProductListQuery>;

export const sellerProductListQuery = paginationQuery.extend({
  deleted: z.enum(['true', 'false', 'all']).default('all'),
});

export const idParams = z.object({ id: objectId });
export const slugParams = z.object({ slug: z.string().min(1).max(200) });

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(120)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Use lowercase letters, numbers and single hyphens'
  );

const money = z.coerce.number().min(0).max(1_000_000);

const productFields = {
  title: z.string().trim().min(1).max(200),
  slug,
  short_description: z.string().trim().min(1).max(1000),
  detailed_description: z.string().min(1).max(100_000),
  category: z.string().trim().min(1).max(100),
  subCategory: z.string().trim().min(1).max(100),
  tags: csvList.pipe(z.array(z.string().max(50)).min(1).max(30)),
  brand: z.string().trim().max(100).optional(),
  warranty: z.string().trim().max(200).optional(),
  video_url: z.union([z.string().url(), z.literal('')]).optional(),
  cash_on_delivery: z.enum(['yes', 'no']).default('yes'),
  colors: z.array(z.string().max(30)).max(30).default([]),
  sizes: z.array(z.string().max(20)).max(30).default([]),
  stock: z.coerce.number().int().min(0).max(1_000_000),
  sale_price: money,
  regular_price: money,
  custom_specifications: z
    .array(z.object({ name: z.string().max(100), value: z.string().max(500) }))
    .max(50)
    .default([]),
  customProperties: z
    .array(
      z.object({
        label: z.string().max(100),
        values: z.array(z.string().max(100)).max(50),
      })
    )
    .max(20)
    .default([]),
  discountCodes: z.array(objectId).max(20).default([]),
  // Ids returned by POST /images, in display order.
  images: z
    .array(objectId)
    .min(1, 'Add at least one image')
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate image'),
};

const salePriceWithinRegular = (p: {
  sale_price?: number;
  regular_price?: number;
}) =>
  p.sale_price === undefined ||
  p.regular_price === undefined ||
  p.sale_price <= p.regular_price;

export const createProductBody = z
  .object(productFields)
  .refine(salePriceWithinRegular, {
    path: ['sale_price'],
    message: 'Sale price must not exceed the regular price',
  });
export type CreateProductBody = z.infer<typeof createProductBody>;

// PATCH: every field optional; defaults must not fill in absent fields.
export const updateProductBody = z
  .object({
    title: productFields.title,
    slug: productFields.slug,
    short_description: productFields.short_description,
    detailed_description: productFields.detailed_description,
    category: productFields.category,
    subCategory: productFields.subCategory,
    tags: productFields.tags,
    brand: productFields.brand,
    warranty: productFields.warranty,
    video_url: productFields.video_url,
    cash_on_delivery: z.enum(['yes', 'no']),
    colors: z.array(z.string().max(30)).max(30),
    sizes: z.array(z.string().max(20)).max(30),
    stock: productFields.stock,
    sale_price: money,
    regular_price: money,
    discountCodes: z.array(objectId).max(20),
    images: productFields.images,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Send at least one field to update',
  })
  .refine(salePriceWithinRegular, {
    path: ['sale_price'],
    message: 'Sale price must not exceed the regular price',
  });
export type UpdateProductBody = z.infer<typeof updateProductBody>;

export const createDiscountCodeBody = z
  .object({
    public_name: z.string().trim().min(1).max(100),
    discountType: z.enum(['percentage', 'flat']),
    discountValue: z.coerce.number().positive().max(1_000_000),
    discountCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,32}$/, 'Use 3-32 letters, digits, _ or -'),
  })
  .refine((d) => d.discountType !== 'percentage' || d.discountValue <= 100, {
    path: ['discountValue'],
    message: 'A percentage discount cannot exceed 100',
  });

export const shopListQuery = paginationQuery.extend({
  category: csvList.optional(),
});

export const categoriesBody = z
  .object({
    categories: z.array(z.string().trim().min(1).max(100)).min(1).max(200),
    subCategories: z.record(
      z.string(),
      z.array(z.string().trim().min(1).max(100)).max(200)
    ),
  })
  .refine(
    (c) => Object.keys(c.subCategories).every((key) => c.categories.includes(key)),
    {
      path: ['subCategories'],
      message: 'Every subCategories key must be one of categories',
    }
  );

// Natural-language search: price phrases in `q` ("under $100") become
// filters; explicit minPrice/maxPrice win over them.
export const productSearchQuery = z
  .object({
    q: z.string().trim().min(1).max(200),
    category: csvList.optional(),
    minPrice: z.coerce.number().min(0).optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine(
    (q) =>
      q.minPrice === undefined ||
      q.maxPrice === undefined ||
      q.minPrice <= q.maxPrice,
    { path: ['minPrice'], message: 'minPrice must not exceed maxPrice' }
  );
export type ProductSearchQuery = z.infer<typeof productSearchQuery>;

export const similarProductsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(8),
});
