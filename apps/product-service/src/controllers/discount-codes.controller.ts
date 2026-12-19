import type { Request } from 'express';
import prisma from '@packages/libs/prisma';
import { AuthError, NotFoundError } from '@packages/error-handler';
import { asyncHandler } from '@packages/utils/async-handler';

type SellerRequest = Request & { seller: { id: string } };

// GET /sellers/me/discount-codes
export const listDiscountCodes = asyncHandler<SellerRequest>(async (req, res) => {
  const codes = await prisma.discount_codes.findMany({
    where: { sellerId: req.seller.id },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ data: codes });
});

// POST /sellers/me/discount-codes. Codes are unique across the platform; a
// duplicate fails on the unique index and becomes a 409.
export const createDiscountCode = asyncHandler<SellerRequest>(
  async (req, res) => {
    const code = await prisma.discount_codes.create({
      data: { ...req.body, sellerId: req.seller.id },
    });
    res.status(201).json({ data: code });
  }
);

// DELETE /sellers/me/discount-codes/:id
export const deleteDiscountCode = asyncHandler<SellerRequest>(
  async (req, res) => {
    const code = await prisma.discount_codes.findUnique({
      where: { id: req.params.id },
      select: { id: true, sellerId: true },
    });
    if (!code) throw new NotFoundError('Discount code not found');
    if (code.sellerId !== req.seller.id) {
      throw new AuthError('You can only delete your own discount codes');
    }
    await prisma.discount_codes.delete({ where: { id: code.id } });
    res.status(204).end();
  }
);
