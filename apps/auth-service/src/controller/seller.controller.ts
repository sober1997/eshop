import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import Stripe from 'stripe';
import {
  AppError,
  ConflictError,
  UnauthorizedError,
} from '@packages/error-handler';
import prisma from '@packages/libs/prisma';
import { asyncHandler } from '@packages/utils/async-handler';
import {
  checkOtpRestrictions,
  sendOtp,
  trackOtpRequests,
  verifyOtp,
} from '../utils/auth.helper';
import {
  assertLoginAllowed,
  recordLoginFailure,
  recordLoginSuccess,
} from '../services/login-guard';
import { sessions, startSession } from '../services/session.service';

const BCRYPT_ROUNDS = 10;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('timing-equalizer', BCRYPT_ROUNDS);
const sellerUiUrl = () => process.env.SELLER_UI_URL ?? 'http://localhost:3001';

// Created on first use, so the service starts (and every other endpoint
// works) without Stripe credentials.
let stripeClient: Stripe | undefined;
const stripe = () => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new AppError(
      'Payments are not configured',
      503,
      'PAYMENTS_UNAVAILABLE'
    );
  }
  stripeClient ??= new Stripe(key, { apiVersion: '2026-07-29.dahlia' });
  return stripeClient;
};

type SellerRecord = {
  id: string;
  name: string;
  email: string;
  phone_number: string;
  country: string;
  stripeId?: string | null;
  shop?: unknown;
  createdAt: Date | string;
};

export const toPublicSeller = (seller: SellerRecord) => ({
  id: seller.id,
  name: seller.name,
  email: seller.email,
  phone_number: seller.phone_number,
  country: seller.country,
  stripeConnected: Boolean(seller.stripeId),
  shop: seller.shop ?? null,
  createdAt: seller.createdAt,
});

// POST /auth/sellers/register: emails a verification code.
export const registerSeller = asyncHandler(async (req, res) => {
  const { name, email } = req.body;
  if (
    await prisma.sellers.findUnique({ where: { email }, select: { id: true } })
  ) {
    throw new ConflictError('A seller account with this email already exists');
  }

  await checkOtpRestrictions(email);
  await trackOtpRequests(email);
  await sendOtp(name, email, 'seller-activation');
  res.status(202).json({
    data: { message: 'Verification code sent. Please check your email.' },
  });
});

// POST /auth/sellers/register/verify: creates the seller and signs them
// in, so the next onboarding steps (shop, Stripe) are authenticated.
export const verifySeller = asyncHandler(async (req, res) => {
  const { name, email, password, phone_number, country, otp } = req.body;
  if (
    await prisma.sellers.findUnique({ where: { email }, select: { id: true } })
  ) {
    throw new ConflictError('A seller account with this email already exists');
  }

  await verifyOtp(email, otp);
  const seller = await prisma.sellers.create({
    data: {
      name,
      email,
      password: await bcrypt.hash(password, BCRYPT_ROUNDS),
      country,
      phone_number,
    },
  });

  await startSession(res, { id: seller.id, role: 'seller' });
  res.status(201).json({ data: { seller: toPublicSeller(seller) } });
});

// POST /auth/sellers/login
export const loginSeller = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  await assertLoginAllowed(req.ip ?? 'unknown', email);

  const seller = await prisma.sellers.findUnique({
    where: { email },
    include: { shop: true },
  });
  const passwordOk = await bcrypt.compare(
    password,
    seller?.password ?? DUMMY_PASSWORD_HASH
  );
  if (!seller || !passwordOk) {
    await recordLoginFailure(email);
    throw new UnauthorizedError('Invalid email or password');
  }

  await recordLoginSuccess(email);
  await startSession(res, { id: seller.id, role: 'seller' });
  res.json({ data: { seller: toPublicSeller(seller) } });
});

// GET /sellers/me
export const getCurrentSeller = (req: Request, res: Response) => {
  res.json({ data: toPublicSeller((req as any).seller) });
};

// POST /sellers/me/shop
export const createShop = asyncHandler(async (req: any, res) => {
  if (req.seller.shop)
    throw new ConflictError('This seller already has a shop');

  const shop = await prisma.shops.create({
    data: { ...req.body, sellerId: req.seller.id },
  });
  // The cached seller (used by isAuthenticated) does not have the shop yet.
  await sessions.invalidateAccount('seller', req.seller.id);
  res.status(201).json({ data: shop });
});

// POST /sellers/me/stripe-onboarding-link: starts or resumes Stripe Connect
// onboarding and returns the hosted onboarding URL.
export const createStripeOnboardingLink = asyncHandler(
  async (req: any, res) => {
    const seller = req.seller;

    // Reuse the connected account if onboarding was started before, so a
    // retry does not leave orphaned Stripe accounts behind.
    let stripeAccountId: string | null = seller.stripeId ?? null;
    if (!stripeAccountId) {
      const account = await stripe().accounts.create({
        type: 'express',
        email: seller.email,
        country: 'CA',
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
      });
      stripeAccountId = account.id;
      await prisma.sellers.update({
        where: { id: seller.id },
        data: { stripeId: stripeAccountId },
      });
      await sessions.invalidateAccount('seller', seller.id);
    }

    const accountLink = await stripe().accountLinks.create({
      account: stripeAccountId,
      refresh_url: `${sellerUiUrl()}/success`,
      return_url: `${sellerUiUrl()}/success`,
      type: 'account_onboarding',
    });

    res.status(201).json({ data: { url: accountLink.url } });
  }
);
