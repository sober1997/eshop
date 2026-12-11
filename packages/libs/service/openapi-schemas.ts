import { z, type ZodType } from 'zod';

// Response shapes shared by every service, for the OpenAPI documents.

export const errorResponse = z.object({
  error: z.object({
    code: z.string().meta({ example: 'VALIDATION_ERROR' }),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
});

export const pagination = z.object({
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export const dataOf = (schema: ZodType) => z.object({ data: schema });

export const paginatedOf = (schema: ZodType) =>
  z.object({ data: z.array(schema), pagination });
