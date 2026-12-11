import type { Request, Response } from 'express';
import imagekit from '@packages/libs/imagekit';
import { UpstreamError } from '@packages/error-handler';
import { asyncHandler } from '@packages/utils/async-handler';

// Report image-host failures as 502. Passing its status through would turn,
// say, a bad ImageKit key (401) into a 401 for our own user, which the
// frontend treats as an expired session.
const upstream = (error: unknown) => {
  const status = (error as { status?: number }).status;
  return status
    ? new UpstreamError('Image storage request failed', {
        provider: 'imagekit',
        status,
      })
    : error;
};

// POST /images
export const uploadImage = asyncHandler(async (req: Request, res: Response) => {
  try {
    const uploaded = await imagekit.files.upload({
      file: req.body.file,
      fileName: `product-${Date.now()}.jpg`,
      folder: '/products',
    });
    res
      .status(201)
      .json({ data: { fileId: uploaded.fileId, url: uploaded.url } });
  } catch (error) {
    throw upstream(error);
  }
});

// DELETE /images/:fileId
export const deleteImage = asyncHandler(async (req: Request, res: Response) => {
  try {
    await imagekit.files.delete(req.params.fileId);
    res.status(204).end();
  } catch (error) {
    throw upstream(error);
  }
});
