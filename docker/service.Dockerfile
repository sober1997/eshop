# syntax=docker/dockerfile:1
#
# One Dockerfile for every Node.js backend service:
#
#   docker build -f docker/service.Dockerfile --build-arg SERVICE=order-service .
#
# Stages:
#   deps          all workspace dependencies (cached until the lockfile changes)
#   build         the Prisma client and the service's webpack bundle
#   runtime-deps  only the packages the bundle requires (scripts/docker/runtime-deps.mjs)
#   tools         migrations and scripts (docker compose's migrate job)
#   runtime       the bundle, its node_modules and the Prisma engine, run as a non-root user
#
# Debian slim, not Alpine: the Prisma engine and onnxruntime (the embedding
# model in product-service) ship glibc binaries.

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS base
# The Prisma query engine links against OpenSSL.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NX_DAEMON=false NX_NO_CLOUD=true

FROM base AS deps
COPY package.json package-lock.json .npmrc ./
COPY prisma/schema.prisma prisma/
# postinstall runs `prisma generate`, so the schema is copied first.
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM deps AS build
ARG SERVICE
COPY . .
RUN test -n "$SERVICE" || (echo "--build-arg SERVICE=<name> is required" && exit 1)
# The Prisma client is generated here, for Linux (the build context
# excludes one generated on the developer's machine). Nx infers the project
# from the directory it runs in.
RUN npx prisma generate \
  && (cd "apps/${SERVICE}" && npx nx build) \
  && node scripts/docker/runtime-deps.mjs "dist/apps/${SERVICE}/main.js" \
    > "dist/apps/${SERVICE}/package.json"

FROM base AS runtime-deps
ARG SERVICE
COPY --from=build /app/dist/apps/${SERVICE}/package.json ./
# The root lockfile pins the versions of transitive dependencies too.
COPY package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm \
  npm install --omit=dev --ignore-scripts --no-audit --no-fund

# Migrations and data scripts, with the full dependency set.
FROM deps AS tools
COPY migrate-mongo-config.js ./
COPY migrations migrations
COPY scripts scripts
CMD ["npm", "run", "db:migrate"]

FROM base AS runtime
ARG SERVICE
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=build /app/dist/apps/${SERVICE} ./
# The generated client looks for its engine where it was generated.
COPY --from=build /app/prisma/generated/*.node ./prisma/generated/
# Writable cache for downloaded models (product-service); mount a volume
# here to keep them across restarts.
RUN mkdir -p .cache && chown node:node .cache
USER node
CMD ["node", "main.js"]
