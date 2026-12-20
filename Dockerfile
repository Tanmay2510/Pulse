# syntax=docker/dockerfile:1
# Earth Pulse production images (F13). ONE file builds every image:
#   a service:  docker build --target service --build-arg SERVICE=gateway --build-arg PORT=4000 -t ep-gateway .
#   the website: docker build --target web -t ep-web .
# Usually you don't run these by hand: `docker compose --profile app up --build` does it for you.
#
# Multi-stage = several short-lived build "rooms". Only the last one becomes the image you run,
# so compilers, dev tools and source code never ship.

ARG NODE_IMAGE=node:26.14.0-bookworm-slim

# --- 1. Just the package.json files (so the slow `npm ci` is cached until a dependency changes) ---
FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY . .
RUN find . -type f ! -name package.json ! -name package-lock.json -delete && find . -type d -empty -delete

# --- 2. Every dependency, dev tools included (tsup, vite) ---
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY --from=manifests /app ./
RUN npm ci --no-audit --no-fund

# --- 3. Bundle ONE service into dist/index.js (our code + @earth-pulse/common inlined) ---
FROM deps AS build
ARG SERVICE
COPY tsconfig.base.json tsconfig.json tsup.service.config.ts ./
COPY packages packages
COPY services services
RUN test -n "${SERVICE}" || (echo "Pass --build-arg SERVICE=<folder in services/>" && exit 1)
RUN npm run build -w @earth-pulse/${SERVICE}

# --- 4. The service image: slim Node + production dependencies + the bundle. Nothing else ---
FROM ${NODE_IMAGE} AS service
ARG SERVICE
ARG PORT=4000
ENV NODE_ENV=production \
    HEALTH_PORT=${PORT} \
    HF_CACHE_DIR=/data/hf
WORKDIR /app
COPY --from=manifests /app ./
RUN npm ci --omit=dev --no-audit --no-fund --workspace @earth-pulse/${SERVICE} --include-workspace-root=false \
    && npm cache clean --force \
    && mkdir -p /data/hf && chown node:node /data/hf
COPY --from=build /app/services/${SERVICE}/dist services/${SERVICE}/dist
WORKDIR /app/services/${SERVICE}
# Never run as root inside the container.
USER node
EXPOSE ${PORT}
# Docker asks /health every 15 s (no curl in a slim image, so Node does the request).
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.HEALTH_PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/index.js"]

# --- 5. Build the website (static files) ---
FROM deps AS web-build
COPY tsconfig.base.json ./
COPY apps/web apps/web
RUN npm run build -w @earth-pulse/web

# --- 6. The website image: nginx serves the files and forwards /api and /socket.io to the gateway ---
FROM nginx:1.28.1-alpine AS web
COPY infra/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
