import type { Request, Response } from 'express';
import { AppError, NotFoundError } from '@packages/error-handler';
import { asyncHandler } from '@packages/utils/async-handler';
import type { ProductSearchQuery } from '../schemas';
import type { createSearch } from '../search/search.service';

type Search = ReturnType<typeof createSearch>;

// The routes are declared at import time; main.ts supplies the search
// (which needs the configured embedding provider) before listening.
let search: Search | undefined;
export const useSearch = (instance: Search) => {
  search = instance;
};
const current = () => {
  if (!search) {
    throw new AppError('Search is not configured', 503, 'UNAVAILABLE');
  }
  return search;
};

// GET /products/search
export const searchProducts = asyncHandler(
  async (req: Request, res: Response) => {
    const query = req.query as unknown as ProductSearchQuery;
    const { products, meta } = await current().search(query);
    res.json({ data: products, meta });
  }
);

// GET /products/:slug/similar
export const similarProducts = asyncHandler(
  async (req: Request, res: Response) => {
    const { limit } = req.query as unknown as { limit: number };
    const result = await current().similar(req.params.slug, limit);
    if (!result) throw new NotFoundError('Product not found');
    res.json({ data: result.products, meta: { mode: result.mode } });
  }
);
