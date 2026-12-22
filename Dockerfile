# Single-stage image: full deps + built dist/. Used by both the `app` and the
# one-shot `migrate` compose services (migrate needs the dev-dep drizzle-kit).
# Image-size optimization (slim runtime, omit dev) is a Tier-2 refinement.
#
# Base image pinned by digest for reproducible builds (audit #9). To bump: pull
# node:24-bookworm-slim, `docker inspect --format '{{index .RepoDigests 0}}'`, and
# replace the digest below deliberately.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

WORKDIR /app

# Patch the base OS packages (clears the fixable HIGH/CRITICAL CVEs the Debian base
# ships with, e.g. gnutls), then add build tools so native modules (e.g. bcrypt)
# compile if no prebuilt binary exists. (audit #9)
RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# The pinned Node 24 image includes npm 11.21.3.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# The runtime user must be able to read every source file: the migrate step
# runs scripts with tsx from /app at runtime. COPY keeps the build host's file
# modes, and a checkout with owner-only (600) files made `ensure:trivia` fail
# with EACCES and stopped a deploy (2026-12-22). Normalise instead of trusting
# the host.
RUN chmod -R a+rX /app

# Client-side build-time vars are baked into the bundle here. They must be present
# at `npm run build` time (compose passes them as build args from .env.production).
# Empty is safe: analytics/web-push stay OFF when unset. (audit F-M08)
ARG VITE_GA4_MEASUREMENT_ID=""
ENV VITE_GA4_MEASUREMENT_ID=$VITE_GA4_MEASUREMENT_ID
RUN npm run build

ENV NODE_ENV=production
EXPOSE 5000

# The production logger (winston File transport, server/logger.ts) writes
# persistent app/security logs to /app/logs at runtime. /app is owned by root
# (COPY runs as root), so create the dir and hand it to the non-root runtime
# user — otherwise the server EACCES-crashes on mkdir after dropping privileges.
RUN mkdir -p /app/logs && chown node:node /app/logs

# Drop root for the runtime. The node base image ships a non-root `node` user
# (uid 1000); the build steps above need root, the running server does not
# (it only reads the world-readable app files and binds port 5000 > 1024).
USER node
CMD ["node", "dist/index.js"]
