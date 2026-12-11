import type { Express, RequestHandler, Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { z, type ZodType } from 'zod';
import isAuthenticated from '@packages/middleware/isAuthenticated';
import { requireRole, type Role } from '@packages/middleware/authorizeRoles';
import { validate } from '@packages/middleware/validate';
import { errorResponse } from './openapi-schemas';

// One declaration per endpoint drives both the Express route (auth, role
// check, input validation, handler) and its OpenAPI operation, so the API
// documentation cannot drift from the code.

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

type ResponseSpec = {
  description: string;
  schema?: ZodType;
  headers?: Record<string, string>;
};

export type RouteSpec = {
  method: Method;
  // Express syntax, relative to the router: /products/:id
  path: string;
  summary: string;
  description?: string;
  tags: string[];
  // Signed-in roles allowed; omit for a public endpoint, 'any' for any role.
  auth?: Role[] | 'any';
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
  // Documents a multipart upload; the parsing middleware goes in `before`.
  multipart?: { field: string; description: string };
  // Optional request headers, e.g. Idempotency-Key.
  headers?: Record<string, { description: string; required?: boolean }>;
  responses: Record<number, ResponseSpec>;
  // Runs after authentication and before validation (e.g. multer).
  before?: RequestHandler[];
  handler: RequestHandler;
};

export const createApi = (router: Router) => {
  const specs: RouteSpec[] = [];

  const route = (spec: RouteSpec) => {
    specs.push(spec);
    const chain: RequestHandler[] = [];
    if (spec.auth) {
      chain.push(isAuthenticated as RequestHandler);
      if (spec.auth !== 'any') {
        chain.push(requireRole(...spec.auth) as RequestHandler);
      }
    }
    chain.push(...(spec.before ?? []));
    if (spec.params || spec.query || spec.body) {
      chain.push(
        validate({ params: spec.params, query: spec.query, body: spec.body })
      );
    }
    chain.push(spec.handler);
    router[spec.method](spec.path, ...chain);
  };

  return { route, specs: () => specs };
};

export type Api = ReturnType<typeof createApi>;

// --- OpenAPI ------------------------------------------------------------

type JsonSchema = Record<string, unknown> & {
  properties?: Record<string, JsonSchema>;
  required?: string[];
  allOf?: JsonSchema[];
  description?: string;
};

const toSchema = (schema: ZodType, io: 'input' | 'output'): JsonSchema => {
  const json = z.toJSONSchema(schema, {
    io,
    // Transforms and refinements have no JSON Schema form; document the
    // shape and let validation enforce the rest.
    unrepresentable: 'any',
  }) as JsonSchema;
  delete json.$schema;
  return json;
};

// Flattens an object schema (or an allOf of objects) into its properties.
const objectProperties = (schema: JsonSchema) => {
  const parts = schema.allOf ?? [schema];
  const properties: Record<string, JsonSchema> = {};
  const required = new Set<string>();
  for (const part of parts) {
    Object.assign(properties, part.properties ?? {});
    (part.required ?? []).forEach((name) => required.add(name));
  }
  return { properties, required };
};

const parametersFor = (schema: ZodType | undefined, location: 'path' | 'query') => {
  if (!schema) return [];
  const { properties, required } = objectProperties(toSchema(schema, 'input'));
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: location,
    required: location === 'path' || required.has(name),
    ...(property.description && { description: property.description }),
    schema: property,
  }));
};

const openApiPath = (basePath: string, path: string) =>
  `${basePath}${path}`.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

const json = (schema: ZodType, io: 'input' | 'output') => ({
  'application/json': { schema: toSchema(schema, io) },
});

const operationFor = (spec: RouteSpec) => {
  const responses: Record<string, unknown> = {};
  const addError = (status: number, description: string) => {
    responses[status] = { description, content: json(errorResponse, 'output') };
  };

  for (const [status, response] of Object.entries(spec.responses)) {
    responses[status] = {
      description: response.description,
      ...(response.schema && { content: json(response.schema, 'output') }),
      ...(response.headers && {
        headers: Object.fromEntries(
          Object.entries(response.headers).map(([name, description]) => [
            name,
            { description, schema: { type: 'string' } },
          ])
        ),
      }),
    };
  }
  if ((spec.params || spec.query || spec.body || spec.multipart) && !responses[400]) {
    addError(400, 'The request failed validation (error.details lists each problem)');
  }
  if (spec.auth) {
    if (!responses[401]) addError(401, 'Not signed in, or the session has ended');
    if (spec.auth !== 'any' && !responses[403]) {
      addError(403, `Requires role: ${spec.auth.join(' or ')}`);
    }
  }
  if (!responses[429]) addError(429, 'Too many requests');

  const headerParams = Object.entries(spec.headers ?? {}).map(
    ([name, { description, required }]) => ({
      name,
      in: 'header',
      required: Boolean(required),
      description,
      schema: { type: 'string' },
    })
  );

  return {
    summary: spec.summary,
    ...(spec.description && { description: spec.description }),
    tags: spec.tags,
    ...(spec.auth && { security: [{ bearerAuth: [] }, { cookieAuth: [] }] }),
    parameters: [
      ...parametersFor(spec.params, 'path'),
      ...parametersFor(spec.query, 'query'),
      ...headerParams,
    ],
    ...(spec.body && {
      requestBody: { required: true, content: json(spec.body, 'input') },
    }),
    ...(spec.multipart && {
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: [spec.multipart.field],
              properties: {
                [spec.multipart.field]: {
                  type: 'string',
                  format: 'binary',
                  description: spec.multipart.description,
                },
              },
            },
          },
        },
      },
    }),
    responses,
  };
};

export type OpenApiDocument = {
  openapi: string;
  info: { title: string; version: string; description?: string };
  paths: Record<string, Record<string, unknown>>;
  tags?: { name: string; description?: string }[];
  components: Record<string, unknown>;
};

export const buildOpenApi = (
  api: Api,
  {
    title,
    version,
    description,
    basePath,
    tags,
  }: {
    title: string;
    version: string;
    description?: string;
    basePath: string;
    tags?: { name: string; description?: string }[];
  }
): OpenApiDocument => {
  const paths: OpenApiDocument['paths'] = {};
  for (const spec of api.specs()) {
    const path = openApiPath(basePath, spec.path);
    paths[path] = { ...paths[path], [spec.method]: operationFor(spec) };
  }
  return {
    openapi: '3.1.0',
    info: { title, version, ...(description && { description }) },
    ...(tags && { tags }),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'access_token',
          description: 'Set by the login endpoints (seller_access_token for sellers)',
        },
      },
    },
  };
};

// GET /openapi.json and a Swagger UI at /docs.
export const serveDocs = (app: Express, document: OpenApiDocument) => {
  app.get('/openapi.json', (_req, res) => res.json(document));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(document));
};
