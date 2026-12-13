import express, { Router } from 'express';
import { createApi } from '@packages/libs/service/api';
import { dataOf, paginatedOf } from '@packages/libs/service/openapi-schemas';
import * as products from '../controllers/products.controller';
import * as catalog from '../controllers/catalog.controller';
import * as discounts from '../controllers/discount-codes.controller';
import * as images from '../controllers/images.controller';
import * as search from '../controllers/search.controller';
import * as schemas from '../schemas';
import * as docs from '../docs';

// Mounted at /api/v1. Resources: /products and /categories (the public
// catalog), /shops, /images (seller uploads), /sellers/me/... (the signed-in
// seller's own products and discount codes) and /admin/... (operators).
export const router: Router = express.Router();
export const api = createApi(router);
const { route } = api;

const notFound = { description: 'Not found' };
const conflict = (description: string) => ({ description });

// Catalog (public)
route({
  method: 'get',
  path: '/products',
  tags: ['Catalog'],
  summary: 'List and search products',
  description:
    'Filters combine with AND. `q` searches title, tags, brand and short ' +
    'description through a weighted text index; results are then sorted ' +
    'by relevance unless `sort` says otherwise.',
  query: schemas.productListQuery,
  responses: { 200: { description: 'A page of products', schema: paginatedOf(docs.product) } },
  handler: products.listCatalog,
});
// Before /products/:slug, which would otherwise take "search" as a slug.
route({
  method: 'get',
  path: '/products/search',
  tags: ['Catalog'],
  summary: 'Search products in natural language',
  description:
    'Semantic search: the query is embedded and matched against product ' +
    'embeddings with MongoDB vector search, combined with category and ' +
    'price filters. Price phrases in `q` ("under $100", "between 20 and ' +
    '50") become filters. Falls back to keyword search when the embedding ' +
    'model is unavailable; `meta.mode` says which answered.',
  query: schemas.productSearchQuery,
  responses: { 200: { description: 'The best matches, best first', schema: docs.searchResult } },
  handler: search.searchProducts,
});
route({
  method: 'get',
  path: '/products/:slug/similar',
  tags: ['Catalog'],
  summary: 'Products similar to this one',
  description:
    'Nearest neighbours of the product embedding; the best sellers of the ' +
    'same category when embeddings are unavailable.',
  params: schemas.slugParams,
  query: schemas.similarProductsQuery,
  responses: { 200: { description: 'Similar products', schema: docs.similarResult }, 404: notFound },
  handler: search.similarProducts,
});
route({
  method: 'get',
  path: '/products/:slug',
  tags: ['Catalog'],
  summary: 'Get a product by slug',
  description: 'Served from a Redis cache (5 minutes) when available.',
  params: schemas.slugParams,
  responses: { 200: { description: 'The product', schema: dataOf(docs.product) }, 404: notFound },
  handler: products.getProduct,
});
route({
  method: 'get',
  path: '/categories',
  tags: ['Catalog'],
  summary: 'Get the category tree',
  responses: { 200: { description: 'Categories and their subcategories', schema: dataOf(docs.categories) } },
  handler: catalog.getCategories,
});
route({
  method: 'get',
  path: '/shops',
  tags: ['Shops'],
  summary: 'List shops',
  query: schemas.shopListQuery,
  responses: { 200: { description: 'A page of shops', schema: paginatedOf(docs.shopSummary) } },
  handler: catalog.listShops,
});
route({
  method: 'get',
  path: '/shops/top',
  tags: ['Shops'],
  summary: 'The ten shops with the highest revenue',
  responses: { 200: { description: 'Shops, best first', schema: dataOf(docs.topShop.array()) } },
  handler: catalog.topShops,
});

// Product writes: sellers for their own products, admins for any.
route({
  method: 'post',
  path: '/products',
  tags: ['Products'],
  summary: 'Create a product',
  description:
    'Images are uploaded first with POST /images; pass their ids in display order.',
  auth: ['seller'],
  body: schemas.createProductBody,
  responses: {
    201: {
      description: 'Created',
      schema: dataOf(docs.product),
      headers: { Location: 'URL of the new product' },
    },
    409: conflict('The slug is taken, or the seller has no shop yet'),
  },
  handler: products.createProduct,
});
route({
  method: 'patch',
  path: '/products/:id',
  tags: ['Products'],
  summary: 'Update a product',
  description: 'Send only the fields to change. Sellers may change their own products; admins any.',
  auth: ['seller', 'admin'],
  params: schemas.idParams,
  body: schemas.updateProductBody,
  responses: {
    200: { description: 'Updated', schema: dataOf(docs.product) },
    404: notFound,
    409: conflict('The product is deleted, or the new slug is taken'),
  },
  handler: products.updateProduct,
});
route({
  method: 'delete',
  path: '/products/:id',
  tags: ['Products'],
  summary: 'Delete a product (restorable for 24 hours)',
  auth: ['seller', 'admin'],
  params: schemas.idParams,
  responses: {
    200: { description: 'Scheduled for removal', schema: dataOf(docs.deletedProduct) },
    404: notFound,
    409: conflict('Already deleted'),
  },
  handler: products.deleteProduct,
});
route({
  method: 'post',
  path: '/products/:id/restore',
  tags: ['Products'],
  summary: 'Restore a deleted product',
  auth: ['seller', 'admin'],
  params: schemas.idParams,
  responses: {
    200: { description: 'Restored', schema: dataOf(docs.product) },
    404: notFound,
    409: conflict('Not deleted, or the restore window has passed'),
  },
  handler: products.restoreProduct,
});

// Product images
route({
  method: 'post',
  path: '/images',
  tags: ['Images'],
  summary: 'Upload a product image',
  description: 'JPEG, PNG, WebP or GIF, at most 5 MB. The type is read from the file contents.',
  auth: ['seller'],
  multipart: { field: 'file', description: 'The image file' },
  before: [images.receiveImage],
  responses: {
    201: { description: 'Stored', schema: dataOf(docs.image) },
    409: conflict('The seller has no shop yet'),
    413: { description: 'The file is larger than 5 MB' },
    502: { description: 'The storage backend failed' },
  },
  handler: images.uploadImage,
});
route({
  method: 'delete',
  path: '/images/:id',
  tags: ['Images'],
  summary: 'Delete an unattached upload',
  auth: ['seller'],
  params: schemas.idParams,
  responses: {
    204: { description: 'Deleted' },
    404: notFound,
    409: conflict('The image belongs to a product'),
  },
  handler: images.deleteImage,
});

// The signed-in seller
route({
  method: 'get',
  path: '/sellers/me/products',
  tags: ['Seller'],
  summary: "List the seller's own products, including deleted ones",
  auth: ['seller'],
  query: schemas.sellerProductListQuery,
  responses: { 200: { description: 'A page of products', schema: paginatedOf(docs.product) } },
  handler: products.listOwnProducts,
});
route({
  method: 'get',
  path: '/sellers/me/discount-codes',
  tags: ['Seller'],
  summary: "List the seller's discount codes",
  auth: ['seller'],
  responses: { 200: { description: 'Discount codes', schema: dataOf(docs.discountCode.array()) } },
  handler: discounts.listDiscountCodes,
});
route({
  method: 'post',
  path: '/sellers/me/discount-codes',
  tags: ['Seller'],
  summary: 'Create a discount code',
  auth: ['seller'],
  body: schemas.createDiscountCodeBody,
  responses: {
    201: { description: 'Created', schema: dataOf(docs.discountCode) },
    409: conflict('The code is taken'),
  },
  handler: discounts.createDiscountCode,
});
route({
  method: 'delete',
  path: '/sellers/me/discount-codes/:id',
  tags: ['Seller'],
  summary: 'Delete a discount code',
  auth: ['seller'],
  params: schemas.idParams,
  responses: { 204: { description: 'Deleted' }, 404: notFound },
  handler: discounts.deleteDiscountCode,
});

// Admin
route({
  method: 'get',
  path: '/admin/products',
  tags: ['Admin'],
  summary: 'List all products, including deleted ones',
  auth: ['admin'],
  query: schemas.adminProductListQuery,
  responses: { 200: { description: 'A page of products', schema: paginatedOf(docs.product) } },
  handler: products.listAllProducts,
});
route({
  method: 'put',
  path: '/admin/categories',
  tags: ['Admin'],
  summary: 'Replace the category tree',
  auth: ['admin'],
  body: schemas.categoriesBody,
  responses: { 200: { description: 'The new tree', schema: dataOf(docs.categories) } },
  handler: catalog.replaceCategories,
});

export default router;
