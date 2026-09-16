# ---- Builder ----
FROM node:22-slim AS builder
WORKDIR /app

# Needed by Prisma's schema-engine and by `pg` build scripts on some platforms.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .

# Generates ./generated/prisma (the Prisma client), then builds the Nuxt/Nitro server bundle.
RUN pnpm exec prisma generate
RUN pnpm run build

# ---- Runner ----
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Nitro's node-server preset produces a fully self-contained bundle (deps included),
# so the runtime image only needs the built output — no node_modules, no source.
COPY --from=builder /app/.output ./.output

EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
