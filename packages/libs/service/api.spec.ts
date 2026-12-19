import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { buildOpenApi, createApi } from './api';
import { errorMiddleware } from '@packages/error-handler/error-middleware';

// The auth middleware opens Redis and Prisma clients when it loads. These
// tests only reach it without a token (401), so neither is ever called.
jest.mock('@packages/libs/redis', () => ({ __esModule: true, default: {} }));
jest.mock('@packages/libs/prisma', () => ({ __esModule: true, default: {} }));

const build = () => {
  const router = express.Router();
  const api = createApi(router);
  api.route({
    method: 'get',
    path: '/items/:id',
    tags: ['Items'],
    summary: 'Get an item',
    params: z.object({ id: z.string().regex(/^\d+$/) }),
    query: z.object({ expand: z.enum(['yes', 'no']).optional() }),
    responses: { 200: { description: 'The item', schema: z.object({ id: z.string() }) } },
    handler: (req, res) => {
      res.json({ id: req.params.id, expand: req.query.expand ?? null });
    },
  });
  api.route({
    method: 'post',
    path: '/items',
    tags: ['Items'],
    summary: 'Create an item',
    auth: ['admin'],
    body: z.object({ name: z.string() }),
    responses: { 201: { description: 'Created' } },
    handler: (_req, res) => {
      res.status(201).end();
    },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1', router);
  app.use(errorMiddleware);
  return { app, api };
};

describe('createApi', () => {
  it('registers the route with validation', async () => {
    const { app } = build();
    expect((await request(app).get('/api/v1/items/7?expand=yes')).body).toEqual({ id: '7', expand: 'yes' });
    const bad = await request(app).get('/api/v1/items/abc');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0]).toMatchObject({ location: 'params', path: 'id' });
  });

  it('requires authentication for routes with roles', async () => {
    const { app } = build();
    const res = await request(app).post('/api/v1/items').send({ name: 'x' });
    expect(res.status).toBe(401);
  });
});

describe('buildOpenApi', () => {
  const document = buildOpenApi(build().api, { title: 'Test', version: '1', basePath: '/api/v1' });

  it('converts Express paths and documents parameters', () => {
    const get = document.paths['/api/v1/items/{id}'].get as {
      parameters: { name: string; in: string; required: boolean }[];
      responses: Record<string, unknown>;
    };
    expect(get.parameters).toEqual([
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
      expect.objectContaining({ name: 'expand', in: 'query', required: false }),
    ]);
    expect(Object.keys(get.responses)).toEqual(['200', '400', '429']);
  });

  it('adds security and auth errors to protected operations', () => {
    const post = document.paths['/api/v1/items'].post as {
      security: unknown[];
      requestBody: { content: Record<string, { schema: { required: string[] } }> };
      responses: Record<string, unknown>;
    };
    expect(post.security).toEqual([{ bearerAuth: [] }, { cookieAuth: [] }]);
    expect(post.requestBody.content['application/json'].schema.required).toEqual(['name']);
    expect(Object.keys(post.responses)).toEqual(['201', '400', '401', '403', '429']);
  });
});
