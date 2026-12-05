# syntax=docker/dockerfile:1.7
# LinenFlow API. On start it applies pending migrations, runs the idempotent bootstrap
# (permission catalog + subscription plans) and starts the server as a non-root user.
# Build from the repository root:  docker build -f apps/api/Dockerfile -t linenflow-api .

FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @linenflow/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @linenflow/shared build && pnpm --filter @linenflow/api build
# Self-contained production install (workspace package copied in, dev dependencies dropped).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @linenflow/api deploy --prod --legacy /out
RUN cd /out && ./node_modules/.bin/prisma generate

FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl tini && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=4000 UPLOAD_DIR=/app/uploads
WORKDIR /app
COPY --from=build --chown=node:node /out ./
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/scripts/bootstrap.js && exec node dist/server.js"]
