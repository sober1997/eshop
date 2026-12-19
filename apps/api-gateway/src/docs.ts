import type { Express } from 'express';
import type { Logger } from 'pino';
import swaggerUi from 'swagger-ui-express';
import type { OpenApiDocument } from '@packages/libs/service/api';

// Clients see one API, so the gateway serves one document: it fetches
// each service's /openapi.json and merges them. Paths do not overlap
// because the route table gives every prefix to exactly one service.
export const mergeDocuments = (
  documents: OpenApiDocument[],
  unavailable: string[] = []
): OpenApiDocument => {
  const merged: OpenApiDocument = {
    openapi: '3.1.0',
    info: {
      title: 'eshop API',
      version: '1.0.0',
      description:
        'Every endpoint, served through the API gateway. Errors use one ' +
        'format: { "error": { "code", "message", "details"?, "requestId" } }.' +
        (unavailable.length
          ? `\n\nNot included (service unreachable): ${unavailable.join(', ')}.`
          : ''),
    },
    tags: [],
    paths: {},
    components: {},
  };
  for (const document of documents) {
    Object.assign(merged.paths, document.paths);
    merged.tags = [...(merged.tags ?? []), ...(document.tags ?? [])];
    merged.components = { ...merged.components, ...document.components };
  }
  return merged;
};

const CACHE_MS = 60_000;

export const serveGatewayDocs = (
  app: Express,
  services: Record<string, string>,
  logger: Logger
) => {
  let cached: { document: OpenApiDocument; at: number } | undefined;

  const load = async () => {
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.document;
    const results = await Promise.allSettled(
      Object.entries(services).map(async ([name, url]) => {
        const res = await fetch(`${url}/openapi.json`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) throw new Error(`${name} answered ${res.status}`);
        return (await res.json()) as OpenApiDocument;
      })
    );
    const names = Object.keys(services);
    const unavailable = names.filter((_, i) => results[i].status === 'rejected');
    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        logger.warn({ err: result.reason, service: names[i] }, 'API docs unavailable');
      }
    });
    const document = mergeDocuments(
      results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])),
      unavailable
    );
    // Do not cache a partial document.
    if (unavailable.length === 0) cached = { document, at: Date.now() };
    return document;
  };

  app.get('/openapi.json', async (_req, res, next) => {
    try {
      res.json(await load());
    } catch (err) {
      next(err);
    }
  });
  app.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(undefined, { swaggerOptions: { url: '/openapi.json' } })
  );
};
