# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

# node:20-alpine has libssl3 as a transitive dep but not the openssl CLI,
# which Prisma's engine-detection shells out to — without it, detection
# silently fails and Prisma guesses the wrong (openssl-1.1) engine variant.
RUN apk add --no-cache openssl

# Enable pnpm via corepack (ships with Node 20)
RUN corepack enable && corepack prepare pnpm@9 --activate

# Copy lockfile, package manifests, and the Prisma schema before installing —
# the postinstall hook (`prisma generate`) needs schema.prisma to exist at
# install time, or `pnpm install` fails outright.
COPY package.json pnpm-lock.yaml .npmrc ./
COPY prisma ./prisma

# Install ALL deps (including devDeps needed for the TypeScript build)
RUN pnpm install --frozen-lockfile

# Copy source and compile TypeScript → dist/
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm run build

# ── Stage 2: Production runtime ───────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app

# Needed for Prisma's runtime engine-detection to pick the right binary
# (see the matching comment in the builder stage above)
RUN apk add --no-cache openssl

# Reuse the builder's already-installed, already-generated node_modules
# wholesale instead of re-running `pnpm install --prod` here. pnpm's
# symlinked store puts the generated Prisma client inside a nested,
# hash-named .pnpm/ path (not a predictable top-level folder), so a second
# install + cherry-picking specific paths is fragile — this just reuses
# what already works.
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./package.json

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

EXPOSE 4000

# Default: run the API server
# To run the worker instead, override CMD:
#   docker run ... image node dist/worker.js
CMD ["node", "dist/index.js"]
