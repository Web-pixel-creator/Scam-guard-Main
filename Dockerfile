# syntax=docker/dockerfile:1

# ── Build stage (Bun — matches CI and bun.lock) ────────────────────────────
FROM oven/bun:1.3.14 AS build
WORKDIR /app

# Install deps from the committed bun.lock (reproducible, frozen).
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy source and build with the Nitro node-server preset.
COPY . .

# VITE_* vars are baked into the client bundle at build time by Vite.
# Railway passes service variables as build-time env automatically; for other
# platforms (manual docker build) pass them via --build-arg.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_SUPABASE_PROJECT_ID
ARG SUPABASE_URL
ARG SUPABASE_PUBLISHABLE_KEY

ENV NITRO_PRESET=node-server
RUN bun run build
RUN mkdir -p dist/ops \
  && bun build scripts/polling-resource-soak.ts --target=node --outfile=dist/ops/polling-resource-soak.mjs \
  && bun build scripts/qr-worker-resource-soak.ts --target=node --outfile=dist/ops/qr-worker-resource-soak.mjs \
  && bun build scripts/shared-rate-limit-failure-smoke.ts --target=node --outfile=dist/ops/shared-rate-limit-failure-smoke.mjs

# ── Runtime stage (Node — Nitro node-server is a plain Node bundle) ────────
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

# Refresh inherited Debian security packages:
# - perl-base >= 5.36.0-7+deb12u4 (2026-10-07 container gate)
# - linux-pam >= 1.5.2-6+deb12u3 (2026-11-27 CVE-2025-6020 High container gate)
# - libzstd1 >= 1.5.4+dfsg2-5+deb12u1 (2026-11-29 CVE-2026-124851 High container gate)
# - zlib1g >= 1:1.2.13.dfsg-1+deb12u1 (2026-12-07 CVE-2026-85091 High container gate)
# - util-linux >= 2.38.1-5+deb12u4 (2026-12-09 CVE-2026-53613 High container gate)
# - glibc (libc6/libc-bin) >= 2.36-9+deb12u15 (2026-12-09 CVE-2026-136270 High container gate)
# Fail the build if the security mirror cannot supply at least the fixed floor.
RUN apt-get update \
  && apt-get install -y --no-install-recommends --only-upgrade perl-base libpam-modules libpam-modules-bin libpam-runtime libpam0g libzstd1 zlib1g bsdutils libblkid1 libmount1 libsmartcols1 libuuid1 mount util-linux util-linux-extra libc-bin libc6 \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' perl-base)" ge 5.36.0-7+deb12u4 \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpam0g)" ge 1.5.2-6+deb12u3 \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge 1.5.4+dfsg2-5+deb12u1 \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' zlib1g)" ge 1:1.2.13.dfsg-1+deb12u1 \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' util-linux)" ge 2.38.1-5+deb12u4 \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.36-9+deb12u15 \
  && rm -rf /var/lib/apt/lists/*

# The application starts with Node directly. npm/Corepack and their transitive
# packages are unnecessary in production, so remove them from the runtime image
# instead of carrying an avoidable package-manager attack surface.
RUN rm -rf \
    /usr/local/lib/node_modules/npm \
    /usr/local/lib/node_modules/corepack \
    /opt/yarn-v1.22.22 \
  && rm -f \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack \
    /usr/local/bin/yarn \
    /usr/local/bin/yarnpkg \
    /usr/local/bin/pnpm \
    /usr/local/bin/pnpx

# The Nitro node-server bundle is self-contained (deps are bundled into
# dist/server). Copy just the build artifacts — no source, no devDeps.
COPY --from=build /app/dist ./dist

# The QR worker is created from an isolated eval source and resolves only these
# three decoders at runtime. Copy the minimal modules explicitly so production
# QR decoding cannot silently fail after the main server bundle is relocated.
COPY --from=build /app/node_modules/jsqr ./node_modules/jsqr
COPY --from=build /app/node_modules/jpeg-js ./node_modules/jpeg-js
COPY --from=build /app/node_modules/pngjs ./node_modules/pngjs

EXPOSE 3000
USER node
CMD ["node", "dist/server/index.mjs"]
