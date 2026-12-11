import express, { Router } from 'express';
import isAuthenticated from '@packages/middleware/isAuthenticated';
import { requireRole } from '@packages/middleware/authorizeRoles';
import { validate } from '@packages/middleware/validate';
import * as auth from '../controller/auth.controller';
import * as sellers from '../controller/seller.controller';
import * as schemas from '../schemas';

// Mounted at /api/v1. Resources: /auth (sessions and credentials),
// /users/me (the signed-in customer or admin), /sellers/me (the signed-in
// seller, their shop and payment onboarding).
const router: Router = express.Router();

// Customers and admins
router.post(
  '/auth/users/register',
  validate({ body: schemas.registerUserBody }),
  auth.registerUser
);
router.post(
  '/auth/users/register/verify',
  validate({ body: schemas.verifyUserBody }),
  auth.verifyUser
);
router.post(
  '/auth/users/login',
  validate({ body: schemas.loginBody }),
  auth.loginUser
);
router.post(
  '/auth/google',
  validate({ body: schemas.googleLoginBody }),
  auth.loginWithGoogle
);

// Sellers
router.post(
  '/auth/sellers/register',
  validate({ body: schemas.registerSellerBody }),
  sellers.registerSeller
);
router.post(
  '/auth/sellers/register/verify',
  validate({ body: schemas.verifySellerBody }),
  sellers.verifySeller
);
router.post(
  '/auth/sellers/login',
  validate({ body: schemas.loginBody }),
  sellers.loginSeller
);

// Sessions (any role)
router.post('/auth/refresh', auth.refresh);
router.post('/auth/logout', auth.logout);

// Forgotten password (customers)
router.post(
  '/auth/password/forgot',
  validate({ body: schemas.emailBody }),
  auth.forgotPassword
);
router.post(
  '/auth/password/verify-otp',
  validate({ body: schemas.verifyOtpBody }),
  auth.verifyForgotPasswordOtp
);
router.post(
  '/auth/password/reset',
  validate({ body: schemas.resetPasswordBody }),
  auth.resetPassword
);

// First password for Google-only accounts
router.post(
  '/auth/password-setup/request',
  validate({ body: schemas.emailBody }),
  auth.requestPasswordSetup
);
router.post(
  '/auth/password-setup/verify-otp',
  validate({ body: schemas.verifyOtpBody }),
  auth.verifyPasswordSetupOtp
);
router.post(
  '/auth/password-setup',
  validate({ body: schemas.resetPasswordBody }),
  auth.setPassword
);

// Current account
router.get(
  '/users/me',
  isAuthenticated,
  requireRole('customer', 'admin'),
  auth.getCurrentUser
);
router.get(
  '/sellers/me',
  isAuthenticated,
  requireRole('seller'),
  sellers.getCurrentSeller
);
router.post(
  '/sellers/me/shop',
  isAuthenticated,
  requireRole('seller'),
  validate({ body: schemas.createShopBody }),
  sellers.createShop
);
router.post(
  '/sellers/me/stripe-onboarding-link',
  isAuthenticated,
  requireRole('seller'),
  sellers.createStripeOnboardingLink
);

export default router;
