# syntax=docker/dockerfile:1
# Build context is the repository root:  docker build -f client/Dockerfile .

# ---- build stage: compile the React app to static files ----
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace=client --workspace=shared

COPY shared shared
COPY client client
RUN npm run build --workspace=client

# ---- runtime stage: nginx serves the files and forwards /api to the server ----
FROM nginx:stable-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1