# syntax=docker/dockerfile:1.7
#
# WorkBot as 2 images from one dependency install (Day 34, docs/deploy.md):
#
#   web    the Next.js standalone server, with its static files and the
#          content folder it reads at run time
#   tools  the source and every dependency, for the realtime server
#          (pnpm realtime) and the operator's commands, such as the evals
#          and the load test
#
# An image holds code and the commit it was built from (COMMIT_SHA, which
# /api/health and the eval's records report), never a secret or a setting:
# every one arrives as an environment variable. Build with
#
#   docker build --target web --build-arg COMMIT_SHA=$(git rev-parse --short HEAD) .
#
# and add --platform linux/amd64 for Cloud Run, which runs x86-64 only.

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /repo
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/site/package.json apps/site/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    corepack install && pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
ARG COMMIT_SHA=local
# The customer a build serves, inlined by next.config.ts, as a tenant is a
# build.
ARG CUSTOMER=fieldstone-supply
# The build prerenders pages, which open no real database.
ENV NEXT_OUTPUT=standalone COMMIT_SHA=${COMMIT_SHA} CUSTOMER=${CUSTOMER} \
    DATABASE_URL=memory://
RUN pnpm --filter web build

FROM node:${NODE_VERSION}-bookworm-slim AS web
WORKDIR /app
ARG COMMIT_SHA=local
ENV NODE_ENV=production APP_ENV=production COMMIT_SHA=${COMMIT_SHA} \
    PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/content ./apps/web/content
WORKDIR /app/apps/web
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.js"]

FROM deps AS tools
COPY --chown=node:node . .
ARG COMMIT_SHA=local
ARG CUSTOMER=fieldstone-supply
ENV APP_ENV=production COMMIT_SHA=${COMMIT_SHA} CUSTOMER=${CUSTOMER}
WORKDIR /repo/apps/web
USER node
CMD ["node", "--import", "tsx", "cli/realtime.ts"]

# Playwright's browser server (Day 37), with Playwright installed here, at
# build: started with npx, it downloaded Playwright at every start, which
# the egress policy of Day 36 rightly refuses, so a fresh cluster's
# browser never started. Pinned to package.json's playwright-core, as the
# 2 must share a major and minor version.
FROM mcr.microsoft.com/playwright:v1.66.1-noble AS browser
RUN npm install -g playwright@1.66.1 && playwright --version
USER pwuser
EXPOSE 3000
CMD ["playwright", "run-server", "--port", "3000", "--host", "0.0.0.0"]
