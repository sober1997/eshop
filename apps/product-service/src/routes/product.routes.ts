import express, { Router } from 'express';
import {
  createDiscountCodes,
  deleteDiscountCode,
  getCategories,
  getDiscountCodes,
  uploadProductImage,
  deleteProductImage,
  createProduct,
  getShopProducts,
  deleteProduct,
  restoreProduct,
  getAllProducts,
  getProductDetails,
  getFilteredProducts,
  getFilteredEvents,
  getFilteredShops,
  searchProducts,
  topShops,
} from '../controllers/product.controller';
import isAuthenticated from '@packages/middleware/isAuthenticated';
import { isSeller } from '@packages/middleware/authorizeRoles';

const router: Router = express.Router();

router.get('/get-categories', getCategories);
router.post(
  '/create-discount-code',
  isAuthenticated,
  isSeller,
  createDiscountCodes
);
router.get('/get-discount-codes', isAuthenticated, isSeller, getDiscountCodes);
router.delete(
  '/delete-discount-code/:id',
  isAuthenticated,
  isSeller,
  deleteDiscountCode
);
router.post(
  '/upload-product-image',
  isAuthenticated,
  isSeller,
  uploadProductImage
);
router.post(
  '/delete-product-image',
  isAuthenticated,
  isSeller,
  deleteProductImage
);
router.post('/create-product', isAuthenticated, isSeller, createProduct);
router.get('/get-shop-products', isAuthenticated, isSeller, getShopProducts);
router.delete(
  '/delete-product/:productId',
  isAuthenticated,
  isSeller,
  deleteProduct
);
router.put(
  '/restore-product/:productId',
  isAuthenticated,
  isSeller,
  restoreProduct
);
router.get('/get-all-products', getAllProducts);
router.get('/get-product/:slug', getProductDetails);
router.get('/get-filtered-products', getFilteredProducts);
router.get('/get-filtered-offers', getFilteredEvents);
router.get('/get-filtered-shops', getFilteredShops);
router.get('/search-products', searchProducts);
router.get('/top-shops', topShops);

export default router;
