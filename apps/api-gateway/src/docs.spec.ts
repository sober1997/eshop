import { mergeDocuments } from './docs';
import type { OpenApiDocument } from '@packages/libs/service/api';

const doc = (path: string, tag: string): OpenApiDocument => ({
  openapi: '3.1.0',
  info: { title: tag, version: '1' },
  tags: [{ name: tag }],
  paths: { [path]: { get: { summary: tag } } },
  components: { securitySchemes: { bearerAuth: { type: 'http' } } },
});

describe('mergeDocuments', () => {
  it('combines the paths and tags of every service', () => {
    const merged = mergeDocuments([doc('/api/v1/auth/login', 'Auth'), doc('/api/v1/products', 'Catalog')]);
    expect(Object.keys(merged.paths)).toEqual(['/api/v1/auth/login', '/api/v1/products']);
    expect(merged.tags?.map((t) => t.name)).toEqual(['Auth', 'Catalog']);
    expect(merged.components).toHaveProperty('securitySchemes.bearerAuth');
  });

  it('says which services are missing', () => {
    const merged = mergeDocuments([doc('/a', 'A')], ['product']);
    expect(merged.info.description).toContain('Not included (service unreachable): product');
  });
});
