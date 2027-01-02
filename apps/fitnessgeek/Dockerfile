# ---------- BUILD STAGE ----------
FROM node:20-alpine AS build

WORKDIR /app
RUN apk add --no-cache python3 make g++

# Copy workspace files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages ./packages
COPY apps/fitnessgeek ./apps/fitnessgeek

# Install ALL workspace deps (resolves workspace:* links + frontend/backend deps)
RUN npm install -g pnpm@10
RUN pnpm install --frozen-lockfile

# ---------- Build frontend ----------
WORKDIR /app/apps/fitnessgeek/frontend
RUN pnpm run build

# ---------- PRODUCTION STAGE ----------
FROM node:20-alpine AS prod

WORKDIR /app
RUN apk add --no-cache vips
RUN npm install -g pnpm@10

# Copy workspace manifests + shared packages + backend
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages ./packages
COPY apps/fitnessgeek/backend ./apps/fitnessgeek/backend

# Install production deps (resolves workspace:* links)
RUN pnpm install --frozen-lockfile --prod

# Copy built frontend into backend public folder
WORKDIR /app/apps/fitnessgeek/backend
COPY --from=build /app/apps/fitnessgeek/frontend/dist ./public

# Run as the image's `node` user (uid 1000). The one place the backend writes
# is data/body-comp-uploads under the working directory
# (services/bodyCompUploadStorage.js); everything else stays root-owned and
# read-only to it.
RUN mkdir -p data/body-comp-uploads && chown -R node:node data
# COPY keeps the modes of the checkout it was built from. A checkout whose
# folders are owner-only (this repo's are on the server and on Zephy; a fresh
# CI clone's are not) gave an image whose `node` user could not read src/, and
# the container died at start with "Cannot find module src/server.js".
# Readable by everyone, writable by nobody but root.
RUN chmod -R a+rX /app/packages /app/apps/fitnessgeek/backend /app/package.json /app/pnpm-workspace.yaml
USER node

EXPOSE 3001
CMD ["node", "src/server.js"]
