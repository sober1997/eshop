import express, { Router } from 'express';
import isAuthenticated from '@packages/middleware/isAuthenticated';
import { isAdmin, isSeller, requireRole } from '@packages/middleware/authorizeRoles';
import { validate } from '@packages/middleware/validate';
import * as products from '../controllers/products.controller';
import * as catalog from '../controllers/catalog.controller';
import * as discounts from '../controllers/discount-codes.controller';
import * as images from '../controllers/images.controller';
import * as schemas from '../schemas';

// Mounted at /api/v1. Resources: /products and /categories (the public
// catalog), /shops, /images (seller uploads), /sellers/me/... (the signed-in
// seller's own products and discount codes) and /admin/... (operators).
const router: Router = express.Router();

const sellerOrAdmin = requireRole('seller', 'admin');

// Catalog (public)
router.get(
  '/products',
  validate({ query: schemas.productListQuery }),
  products.listCatalog
);
router.get(
  '/products/:slug',
  validate({ params: schemas.slugParams }),
  products.getProduct
);
router.get('/categories', catalog.getCategories);
router.get('/shops', validate({ query: schemas.shopListQuery }), catalog.listShops);
router.get('/shops/top', catalog.topShops);

// Product writes: sellers for their own products, admins for any.
router.post(
  '/products',
  isAuthenticated,
  isSeller,
  validate({ body: schemas.createProductBody }),
  products.createProduct
);
router.patch(
  '/products/:id',
  isAuthenticated,
  sellerOrAdmin,
  validate({ params: schemas.idParams, body: schemas.updateProductBody }),
  products.updateProduct
);
router.delete(
  '/products/:id',
  isAuthenticated,
  sellerOrAdmin,
  validate({ params: schemas.idParams }),
  products.deleteProduct
);
router.post(
  '/products/:id/restore',
  isAuthenticated,
  sellerOrAdmin,
  validate({ params: schemas.idParams }),
  products.restoreProduct
);

// Product images
router.post(
  '/images',
  isAuthenticated,
  isSeller,
  validate({ body: schemas.uploadImageBody }),
  images.uploadImage
);
router.delete(
  '/images/:fileId',
  isAuthenticated,
  isSeller,
  validate({ params: schemas.imageParams }),
  images.deleteImage
);

// The signed-in seller
router.get(
  '/sellers/me/products',
  isAuthenticated,
  isSeller,
  validate({ query: schemas.sellerProductListQuery }),
  products.listOwnProducts
);
router.get(
  '/sellers/me/discount-codes',
  isAuthenticated,
  isSeller,
  discounts.listDiscountCodes
);
router.post(
  '/sellers/me/discount-codes',
  isAuthenticated,
  isSeller,
  validate({ body: schemas.createDiscountCodeBody }),
  discounts.createDiscountCode
);
router.delete(
  '/sellers/me/discount-codes/:id',
  isAuthenticated,
  isSeller,
  validate({ params: schemas.idParams }),
  discounts.deleteDiscountCode
);

// Admin
router.get(
  '/admin/products',
  isAuthenticated,
  isAdmin,
  validate({ query: schemas.adminProductListQuery }),
  products.listAllProducts
);
router.put(
  '/admin/categories',
  isAuthenticated,
  isAdmin,
  validate({ body: schemas.categoriesBody }),
  catalog.replaceCategories
);

export default router;
