# MailGeek inbox (INBOX_SPEC §4). Build context is the repo root:
#   docker build -f apps/mailgeek/inbox/Dockerfile .
# Separate from the relay image on purpose (§4: they share a folder, nothing else).

# ---------- build the PWA ----------
FROM node:20-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages ./packages
COPY apps/mailgeek/inbox/package.json ./apps/mailgeek/inbox/package.json
COPY apps/mailgeek/web ./apps/mailgeek/web
RUN pnpm install --frozen-lockfile --filter mailgeek-web...
WORKDIR /app/apps/mailgeek/web
RUN pnpm run build

# ---------- runtime ----------
FROM node:20-alpine AS prod
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages ./packages
COPY apps/mailgeek/inbox ./apps/mailgeek/inbox
RUN pnpm install --frozen-lockfile --prod --filter mailgeek-inbox...
WORKDIR /app/apps/mailgeek/inbox
COPY --from=build /app/apps/mailgeek/inbox/public ./public
# Readable by the node user whatever modes the build context had.
RUN chmod -R a+rX /app/apps/mailgeek/inbox /app/packages
ENV STATIC_DIR=/app/apps/mailgeek/inbox/public
USER node
EXPOSE 1860
CMD ["node", "server.js"]
