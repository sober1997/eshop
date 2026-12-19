import { z } from 'zod';

// Response shapes for the OpenAPI document. Requests are documented from
// the validation schemas in schemas.ts.

const id = z.string().meta({ example: '6b1c007e002870c008cce088' });
const timestamp = z.string().meta({ format: 'date-time' });

export const image = z.object({
  id,
  url: z.string().meta({ format: 'uri' }),
});

const storedImage = image.extend({
  file_id: z.string(),
  storage: z.enum(['s3', 'imagekit']),
  productId: id.nullable().optional(),
  shopId: id.nullable().optional(),
});

export const shop = z.object({
  id,
  name: z.string(),
  bio: z.string().nullable(),
  category: z.string(),
  address: z.string(),
  opening_hours: z.string().nullable(),
  website: z.string().nullable(),
  ratings: z.number(),
  createdAt: timestamp,
});

export const shopSummary = shop.extend({
  _count: z.object({ followers: z.number(), products: z.number() }),
});

export const product = z.object({
  id,
  title: z.string(),
  slug: z.string(),
  category: z.string(),
  subCategory: z.string(),
  short_description: z.string(),
  detailed_description: z.string().meta({ description: 'Sanitized HTML' }),
  images: z.array(storedImage),
  video_url: z.string().nullable(),
  tags: z.array(z.string()),
  brand: z.string().nullable(),
  colors: z.array(z.string()),
  sizes: z.array(z.string()),
  starting_date: timestamp.nullable(),
  ending_date: timestamp.nullable(),
  stock: z.number().int(),
  sale_price: z.number(),
  regular_price: z.number(),
  ratings: z.number(),
  totalSales: z.number().int(),
  warranty: z.string().nullable(),
  cashOnDelivery: z.string().nullable(),
  discount_codes: z.array(id),
  status: z.enum(['Active', 'Pending', 'Draft']),
  isDeleted: z.boolean(),
  deletedAt: timestamp.nullable(),
  shopId: id,
  Shop: shop,
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const discountCode = z.object({
  id,
  public_name: z.string(),
  discountType: z.enum(['percentage', 'flat']),
  discountValue: z.number(),
  discountCode: z.string(),
  sellerId: id,
  createdAt: timestamp,
});

export const categories = z.object({
  categories: z.array(z.string()),
  subCategories: z.record(z.string(), z.array(z.string())),
});

export const deletedProduct = z.object({
  id,
  purgeAt: timestamp.meta({
    description: 'When the product is removed for good unless restored',
  }),
});

export const topShop = shopSummary.extend({
  totalSalesCents: z.number().int().meta({ description: 'Paid revenue in cents' }),
});

const searchMode = z.enum(['semantic', 'keyword']).meta({
  description:
    'semantic: ranked by embedding similarity (vector search). keyword: ' +
    'the text-index fallback, used when the embedding model or vector ' +
    'index is unavailable.',
});

export const searchResult = z.object({
  data: product.array(),
  meta: z.object({
    mode: searchMode,
    fallbackReason: z.string().optional(),
    interpreted: z.object({
      text: z.string().meta({ description: 'The query without price phrases' }),
      minPrice: z.number().optional(),
      maxPrice: z.number().optional(),
    }),
  }),
});

export const similarResult = z.object({
  data: product.array(),
  meta: z.object({ mode: searchMode }),
});
