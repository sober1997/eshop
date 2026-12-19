import { z } from 'zod';

export const MAX_PAGE_SIZE = 100;

// Query parameters shared by every list endpoint.
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
});

export type Pagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

// Every list response has the shape { data: [...], pagination }.
export const paginated = <T>(
  data: T[],
  { page, limit, total }: { page: number; limit: number; total: number }
): { data: T[]; pagination: Pagination } => ({
  data,
  pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
});

export const skipFor = (page: number, limit: number) => (page - 1) * limit;
