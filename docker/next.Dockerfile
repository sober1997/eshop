# syntax=docker/dockerfile:1
#
# The Next.js frontends:
#
#   docker build -f docker/next.Dockerfile --build-arg APP=user-ui .
#
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they are
# build arguments; the defaults suit docker compose on one machine. Server
# components reach the gateway at INTERNAL_API_URL, set at runtime.

ARG NODE_IMAGE=node:24-bookworm-slim

# The same first stages as service.Dockerfile, so BuildKit reuses one
# cached dependency install for every image.
FROM ${NODE_IMAGE} AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NX_DAEMON=false NX_NO_CLOUD=true

FROM base AS deps
COPY package.json package-lock.json .npmrc ./
COPY prisma/schema.prisma prisma/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM deps AS build
ARG APP
ARG NEXT_PUBLIC_SERVER_URI=http://localhost:8080
ARG NEXT_PUBLIC_USER_UI_LINK=http://localhost:3000
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID=
ARG MEDIA_URL=http://localhost:8333/product-images
ENV NEXT_TELEMETRY_DISABLED=1 \
  NEXT_PUBLIC_SERVER_URI=${NEXT_PUBLIC_SERVER_URI} \
  NEXT_PUBLIC_USER_UI_LINK=${NEXT_PUBLIC_USER_UI_LINK} \
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=${NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY} \
  NEXT_PUBLIC_GOOGLE_CLIENT_ID=${NEXT_PUBLIC_GOOGLE_CLIENT_ID} \
  MEDIA_URL=${MEDIA_URL}
COPY . .
RUN test -n "$APP" || (echo "--build-arg APP=<name> is required" && exit 1)
RUN cd "apps/${APP}" && npx next build

# The standalone server holds only the files it uses; static assets are
# copied beside it.
FROM ${NODE_IMAGE} AS runtime
ARG APP
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/${APP}/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/${APP}/.next/static ./apps/${APP}/.next/static
COPY --from=build --chown=node:node /app/apps/${APP}/public ./apps/${APP}/public
WORKDIR /app/apps/${APP}
USER node
EXPOSE 3000
CMD ["node", "server.js"]
