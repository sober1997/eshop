import express, { Router } from 'express';
import { z } from 'zod';
import { createApi } from '@packages/libs/service/api';
import { dataOf } from '@packages/libs/service/openapi-schemas';
import * as auth from '../controller/auth.controller';
import * as sellers from '../controller/seller.controller';
import * as schemas from '../schemas';

// Mounted at /api/v1. Resources: /auth (sessions and credentials),
// /users/me (the signed-in customer or admin), /sellers/me (the signed-in
// seller, their shop and payment onboarding).
export const router: Router = express.Router();
export const api = createApi(router);
const { route } = api;

// Response shapes, for the OpenAPI document.
const timestamp = z.string().meta({ format: 'date-time' });
const user = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['customer', 'admin']),
  createdAt: timestamp,
});
const shop = z.object({
  id: z.string(),
  name: z.string(),
  bio: z.string().nullable(),
  category: z.string(),
  address: z.string(),
  opening_hours: z.string().nullable(),
  website: z.string().nullable(),
  sellerId: z.string(),
  createdAt: timestamp,
});
const seller = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  phone_number: z.string(),
  country: z.string(),
  stripeConnected: z.boolean(),
  shop: shop.nullable(),
  createdAt: timestamp,
});
const message = dataOf(z.object({ message: z.string() }));
const signedIn = {
  'Set-Cookie':
    'access_token (15 min) and refresh_token (7 days, path /api/v1/auth); ' +
    'seller_ prefixed for sellers. HttpOnly, SameSite=Lax.',
};
const sessionNote =
  'Starts a session: sets HttpOnly access and refresh cookies.';

// Customers and admins
route({
  method: 'post',
  path: '/auth/users/register',
  tags: ['Auth'],
  summary: 'Start customer registration (emails a 4-digit code)',
  body: schemas.registerUserBody,
  responses: {
    202: { description: 'Code sent', schema: message },
    409: { description: 'The email is registered' },
    429: { description: 'Too many codes requested; try later' },
  },
  handler: auth.registerUser,
});
route({
  method: 'post',
  path: '/auth/users/register/verify',
  tags: ['Auth'],
  summary: 'Finish customer registration with the emailed code',
  description: sessionNote,
  body: schemas.verifyUserBody,
  responses: {
    201: { description: 'Account created and signed in', schema: dataOf(z.object({ user })), headers: signedIn },
  },
  handler: auth.verifyUser,
});
route({
  method: 'post',
  path: '/auth/users/login',
  tags: ['Auth'],
  summary: 'Sign in a customer or admin',
  description:
    `${sessionNote} After 5 failed attempts the account is locked for 15 ` +
    'minutes; each IP may try 30 times per 15 minutes.',
  body: schemas.loginBody,
  responses: {
    200: { description: 'Signed in', schema: dataOf(z.object({ user })), headers: signedIn },
    401: { description: 'Wrong email or password (the same answer for both)' },
  },
  handler: auth.loginUser,
});
route({
  method: 'post',
  path: '/auth/google',
  tags: ['Auth'],
  summary: 'Sign in with a Google ID token',
  description: sessionNote,
  body: schemas.googleLoginBody,
  responses: {
    200: { description: 'Signed in', schema: dataOf(z.object({ user })), headers: signedIn },
    401: { description: 'The Google token is invalid' },
  },
  handler: auth.loginWithGoogle,
});

// Sellers
route({
  method: 'post',
  path: '/auth/sellers/register',
  tags: ['Auth'],
  summary: 'Start seller registration (emails a 4-digit code)',
  body: schemas.registerSellerBody,
  responses: {
    202: { description: 'Code sent', schema: message },
    409: { description: 'The email is registered' },
  },
  handler: sellers.registerSeller,
});
route({
  method: 'post',
  path: '/auth/sellers/register/verify',
  tags: ['Auth'],
  summary: 'Finish seller registration with the emailed code',
  description: sessionNote,
  body: schemas.verifySellerBody,
  responses: {
    201: { description: 'Account created and signed in', schema: dataOf(z.object({ seller })), headers: signedIn },
  },
  handler: sellers.verifySeller,
});
route({
  method: 'post',
  path: '/auth/sellers/login',
  tags: ['Auth'],
  summary: 'Sign in a seller',
  description: sessionNote,
  body: schemas.loginBody,
  responses: {
    200: { description: 'Signed in', schema: dataOf(z.object({ seller })), headers: signedIn },
    401: { description: 'Wrong email or password' },
  },
  handler: sellers.loginSeller,
});

// Sessions (any role)
route({
  method: 'post',
  path: '/auth/refresh',
  tags: ['Auth'],
  summary: 'Rotate the refresh token and issue a new access token',
  description:
    'Reads the refresh cookie. Each refresh token works once; presenting ' +
    'a used one (after a 30-second grace period) ends every session of the account.',
  responses: {
    204: { description: 'New cookies set', headers: signedIn },
    401: { description: 'Missing, expired, revoked or reused refresh token' },
  },
  handler: auth.refresh,
});
route({
  method: 'post',
  path: '/auth/logout',
  tags: ['Auth'],
  summary: 'End the current session',
  responses: { 204: { description: 'Signed out; cookies cleared' } },
  handler: auth.logout,
});

// Forgotten password (customers)
route({
  method: 'post',
  path: '/auth/password/forgot',
  tags: ['Password'],
  summary: 'Email a reset code',
  description: 'Answers the same whether or not the email is registered.',
  body: schemas.emailBody,
  responses: { 202: { description: 'If the account exists, a code was sent', schema: message } },
  handler: auth.forgotPassword,
});
route({
  method: 'post',
  path: '/auth/password/verify-otp',
  tags: ['Password'],
  summary: 'Exchange the emailed code for a single-use reset token',
  body: schemas.verifyOtpBody,
  responses: {
    200: { description: 'Reset token (valid 10 minutes)', schema: dataOf(z.object({ resetToken: z.string() })) },
  },
  handler: auth.verifyForgotPasswordOtp,
});
route({
  method: 'post',
  path: '/auth/password/reset',
  tags: ['Password'],
  summary: 'Set a new password with the reset token',
  description: 'Ends every session of the account.',
  body: schemas.resetPasswordBody,
  responses: { 204: { description: 'Password changed' } },
  handler: auth.resetPassword,
});

// First password for Google-only accounts
route({
  method: 'post',
  path: '/auth/password-setup/request',
  tags: ['Password'],
  summary: 'Email a code to add a password to a Google account',
  body: schemas.emailBody,
  responses: { 202: { description: 'If the account exists, a code was sent', schema: message } },
  handler: auth.requestPasswordSetup,
});
route({
  method: 'post',
  path: '/auth/password-setup/verify-otp',
  tags: ['Password'],
  summary: 'Exchange the emailed code for a single-use setup token',
  body: schemas.verifyOtpBody,
  responses: {
    200: { description: 'Setup token', schema: dataOf(z.object({ resetToken: z.string() })) },
  },
  handler: auth.verifyPasswordSetupOtp,
});
route({
  method: 'post',
  path: '/auth/password-setup',
  tags: ['Password'],
  summary: 'Set the first password',
  body: schemas.resetPasswordBody,
  responses: { 204: { description: 'Password set' } },
  handler: auth.setPassword,
});

// Current account
route({
  method: 'get',
  path: '/users/me',
  tags: ['Account'],
  summary: 'The signed-in customer or admin',
  auth: ['customer', 'admin'],
  responses: { 200: { description: 'The account', schema: dataOf(user) } },
  handler: auth.getCurrentUser,
});
route({
  method: 'get',
  path: '/sellers/me',
  tags: ['Account'],
  summary: 'The signed-in seller and their shop',
  auth: ['seller'],
  responses: { 200: { description: 'The account', schema: dataOf(seller) } },
  handler: sellers.getCurrentSeller,
});
route({
  method: 'post',
  path: '/sellers/me/shop',
  tags: ['Account'],
  summary: "Create the seller's shop",
  auth: ['seller'],
  body: schemas.createShopBody,
  responses: {
    201: { description: 'Created', schema: dataOf(shop) },
    409: { description: 'The seller already has a shop' },
  },
  handler: sellers.createShop,
});
route({
  method: 'post',
  path: '/sellers/me/stripe-onboarding-link',
  tags: ['Account'],
  summary: 'Create a Stripe Connect onboarding link',
  auth: ['seller'],
  responses: {
    201: { description: 'Redirect the seller to this URL', schema: dataOf(z.object({ url: z.string() })) },
    503: { description: 'Payments are not configured' },
  },
  handler: sellers.createStripeOnboardingLink,
});

export default router;
