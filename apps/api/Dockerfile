# syntax=docker/dockerfile:1
FROM node:20-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --workspaces --include-workspace-root

COPY . .
# The API imports its row types from the generated client, so it has to exist
# before tsc runs — generate first, then build.
RUN npx prisma generate --schema apps/api/prisma/schema.prisma \
  && npm run build -w @qisso/shared \
  && npm run build -w @qisso/api

WORKDIR /app/apps/api
ENV NODE_ENV=production
EXPOSE 4000
ENTRYPOINT ["./docker-entrypoint.sh"]
