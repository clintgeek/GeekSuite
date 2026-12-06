# Build context is the repo root (docker build -f apps/mailgeek/Dockerfile .).
# MailGeek has no frontend, so there is one stage and nothing to build.
FROM node:20-alpine

WORKDIR /app
RUN npm install -g pnpm@10

# Workspace manifests + shared packages + the backend.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages ./packages
COPY apps/mailgeek/backend ./apps/mailgeek/backend

# Production deps only (resolves workspace:* links). busybox wget (for the
# compose healthcheck) ships with alpine.
RUN pnpm install --frozen-lockfile --prod

WORKDIR /app/apps/mailgeek/backend

# 1850 = HTTP door (suite apps, admin API). 2525 = SMTP door (LAN).
EXPOSE 1850 2525
CMD ["node", "server.js"]
