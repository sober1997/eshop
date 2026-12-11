import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import prisma from '@packages/libs/prisma';
import {
  AppError,
  AuthError,
  ConflictError,
  NotFoundError,
  UpstreamError,
  ValidationError,
} from '@packages/error-handler';
import { asyncHandler } from '@packages/utils/async-handler';
import { detectImageType, imageMeta } from '@packages/libs/storage/image-type';
import { storages } from '../services/storage';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type SellerRequest = Request & {
  seller: { id: string; shop?: { id: string } | null };
};

// Multipart upload, held in memory: images are small and go straight to
// object storage, so nothing touches the local disk.
const receiveFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0 },
}).single('file');

export const receiveImage = (req: Request, res: Response, next: NextFunction) =>
  receiveFile(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return next(
        err.code === 'LIMIT_FILE_SIZE'
          ? new AppError('Images must be at most 5 MB', 413, 'PAYLOAD_TOO_LARGE')
          : new ValidationError(`Upload rejected: ${err.message}`)
      );
    }
    return next(err);
  });

const upstream = (error: unknown, provider: string) =>
  error instanceof AppError
    ? error
    : new UpstreamError('Image storage request failed', { provider });

// POST /images (multipart, field "file"). The image is stored and
// recorded against the seller's shop; it is attached to a product when
// the product is saved.
export const uploadImage = asyncHandler<SellerRequest>(async (req, res) => {
  const shopId = req.seller.shop?.id;
  if (!shopId) throw new ConflictError('Create your shop before uploading');
  if (!req.file) throw new ValidationError('Attach an image in the "file" field');

  const type = detectImageType(req.file.buffer);
  if (!type) throw new ValidationError('Only JPEG, PNG, WebP or GIF images are accepted');
  const { ext, contentType } = imageMeta[type];

  const storage = storages.primary;
  let stored;
  try {
    stored = await storage.put({
      key: `products/${shopId}/${randomUUID()}.${ext}`,
      body: req.file.buffer,
      contentType,
    });
  } catch (error) {
    throw upstream(error, storage.name);
  }

  const image = await prisma.images.create({
    data: {
      file_id: stored.fileId,
      url: stored.url,
      storage: storage.name,
      kind: 'product',
      shopId,
    },
  });
  res
    .status(201)
    .json({ data: { id: image.id, url: image.url } });
});

// DELETE /images/:id. Only the shop's own uploads that are not attached
// to a product; detach an image by saving the product without it.
export const deleteImage = asyncHandler<SellerRequest>(async (req, res) => {
  const image = await prisma.images.findUnique({ where: { id: req.params.id } });
  if (!image) throw new NotFoundError('Image not found');
  if (!image.shopId || image.shopId !== req.seller.shop?.id) {
    throw new AuthError('You can only delete your own images');
  }
  if (image.productId) {
    throw new ConflictError('The image belongs to a product; remove it there');
  }

  await deleteStoredImage(image);
  res.status(204).end();
});

// Deletes the file, then the record. If the backend is not configured or
// fails, the record is kept so the cleanup job can retry.
export const deleteStoredImage = async (image: {
  id: string;
  file_id: string;
  storage: string;
}) => {
  const storage = storages.byName(image.storage);
  if (!storage) {
    throw new UpstreamError('Image storage is not configured', {
      provider: image.storage,
    });
  }
  try {
    await storage.delete(image.file_id);
  } catch (error) {
    throw upstream(error, storage.name);
  }
  await prisma.images.delete({ where: { id: image.id } });
};
