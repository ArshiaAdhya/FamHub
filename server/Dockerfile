# syntax=docker/dockerfile:1
# Build context is the repository root:  docker build -f server/Dockerfile .

# ---- build stage: install, compile, strip dev dependencies ----
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Dependency manifests first, so this layer is cached until a package.json changes.
COPY package.json package-lock.json tsconfig.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace=server --workspace=shared

COPY shared shared
COPY server server
# Project references: builds shared first, then server.
RUN npx tsc -b server
RUN npm prune --omit=dev

# ---- runtime stage: only what is needed to run ----
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/shared/package.json ./shared/package.json
COPY --from=build /app/shared/dist ./shared/dist
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist

USER node
WORKDIR /app/server
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]