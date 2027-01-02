# ─── Build stage ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder

# Runtime secrets are never accepted as image build arguments.
# A loopback-only fixture URL is supplied only to Prisma generation.
RUN apk add --no-cache ca-certificates openssl
RUN npm install --global pnpm@9.15.9 --no-audit --no-fund

WORKDIR /app

# Copy package files (including lockfiles for reproducible builds)
COPY backend/package.json ./backend/
COPY backend/package-lock.json ./backend/
COPY packages/db/package.json ./packages/db/
COPY packages/db/pnpm-lock.yaml ./packages/db/

# Copy source code preserving monorepo structure
COPY packages/db/src ./packages/db/src
COPY packages/db/prisma ./packages/db/prisma
COPY packages/db/prisma.config.ts ./packages/db/
COPY packages/spatial-core/package.json ./packages/spatial-core/
COPY packages/spatial-core/src ./packages/spatial-core/src
COPY packages/spatial-core/data ./packages/spatial-core/data
COPY backend/src ./backend/src

# Install strictly from the checked-in lockfiles.
RUN cd backend && npm ci --omit=dev --no-audit --no-fund
RUN cd packages/db && pnpm install --frozen-lockfile

# Generate Prisma client using a non-secret, non-production placeholder.
RUN cd packages/db && DATABASE_URL=postgresql://dummy:dummy@127.0.0.1:5432/dummy DIRECT_URL=postgresql://dummy:dummy@127.0.0.1:5432/dummy pnpm exec prisma generate --config prisma.config.ts

# ─── Runtime stage ────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
RUN apk add --no-cache ca-certificates openssl

WORKDIR /app

# Copy everything preserving the monorepo structure
COPY --from=builder --chown=node:node /app ./

# Switch to non-root user for security
USER node

# Expose the API port
ENV PORT=8080 NODE_OPTIONS=--dns-result-order=ipv4first
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=8s --start-period=30s --retries=3 \
  CMD ["node", "backend/src/readiness.cjs"]

# Start the server
CMD ["node", "backend/src/index.js"]
