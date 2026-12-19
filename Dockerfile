# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

# ---- deps ----
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
# Cache mount, not a layer: npm's own download/extract cache persists across
# builds in BuildKit's cache store, keyed by the mount id below — independent
# of Docker's normal layer cache, which this COPY would only satisfy when
# package*.json are byte-identical to a previous build anyway.
RUN --mount=type=cache,target=/root/.npm npm ci

# ---- checks ----
# Reuses deps' node_modules and just runs lint + tsc — no bundling,
# minification, or page-data collection, so either one fails in
# seconds/minutes instead of the ~15min it'd take to hit the same error
# inside `next build`. scripts/rebuild.sh runs this stage on its own
# ahead of the real image build, as a fast pre-check. Next 16 no longer lints
# during a build, and next.config.ts sets typescript.ignoreBuildErrors so the real
# build never redoes this work — both checks still gate the deploy, they
# just run once, here, instead of a second time inside the heavier step.
FROM base AS checks
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Same fix as the builder stage below: Node sizes its default heap off
# physical RAM only, and on a small VPS that default is small enough that
# even bare lint/tsc (no bundling, just this repo's own source) OOMs
# without it — this isn't about needing extra headroom for a heavier step.
ARG BUILD_MAX_OLD_SPACE_MB=1536
ENV NODE_OPTIONS=--max-old-space-size=${BUILD_MAX_OLD_SPACE_MB}
RUN npm run lint
RUN npx tsc --noEmit

# ---- build ----
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Node sizes its default heap off physical RAM only, ignoring swap — on a
# small VPS (under ~1-2GB RAM) that default lands well under what's actually
# available once swap is counted, and `next build` dies with an "Ineffective
# mark-compacts near heap limit" OOM despite swap sitting mostly unused.
# Override explicitly so it can use the headroom harden.sh's swapfile
# provides. Bump via --build-arg / BUILD_MAX_OLD_SPACE_MB in .env if a given
# box still runs out.
ARG BUILD_MAX_OLD_SPACE_MB=1536
ENV NODE_OPTIONS=--max-old-space-size=${BUILD_MAX_OLD_SPACE_MB}
# `COPY . .` above changes on basically every build (any file, even a doc),
# which busts Docker's layer cache for this RUN every time regardless of
# whether the change actually touched app code. The cache mount sidesteps
# that entirely: Next.js's own incremental build cache lives in BuildKit's
# cache store instead of an image layer, so it survives even when the layer
# above it didn't — this is what actually makes rebuilds fast, not just
# skippable.
RUN --mount=type=cache,target=/app/.next/cache npm run build

# ---- runtime ----
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/scripts ./scripts
# migrate.mjs runs as a plain Node script (not webpacked like the app
# itself), so its two dependency-free deps need to physically exist here.
COPY --from=deps /app/node_modules/drizzle-orm ./node_modules/drizzle-orm
COPY --from=deps /app/node_modules/postgres ./node_modules/postgres
COPY --chown=nextjs:nodejs docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh
# The file store (src/lib/storage) writes here, and docker-compose.yml mounts
# the `uploads` volume on top. Creating it owned by the app's user means a
# new volume starts out writable: Docker copies a mount point's ownership
# into a volume that is empty when first mounted. A volume made before this
# line existed is root-owned; docker-entrypoint.sh says how to fix that.
RUN mkdir -p /app/uploads && chown nextjs:nodejs /app/uploads

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

ENTRYPOINT ["./docker-entrypoint.sh"]
