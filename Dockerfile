FROM oven/bun:1

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install

COPY . .

# Prisma client must exist before `next build` — route modules import
# @prisma/client via src/lib/db.ts, and the client is generated code.
# A build-time DATABASE_URL is set so module-scope PrismaClient
# instantiation does not throw during page-data collection.
ENV DATABASE_URL="file:/app/prod.db"
RUN bunx prisma generate && bun run build

# Project Poros Gate 1 (F-1), part 2/3: the Next standalone server chdirs
# to .next/standalone at boot, so NETWORKS_DIR in chain/network.ts resolves
# the deployment registry relative to .next/standalone — NOT /app.
# `COPY . .` above only lands deployments/ at /app/deployments, which is
# invisible after the chdir: getNetwork() ENOENTs on
# .next/standalone/deployments/<network>.json, which is why POST /api/wallets
# answers an empty 500 and POST /api/wallets/smart 503s
# SMART_WALLET_CREATE_FAILED on the live edge.
#
# Re-copy the canonical-set registries (including the Poros MVP1
# unichain-sepolia.json, chainId 1301) into the standalone output so the
# ACTIVE registry ships with the image. deployments/ is not .dockerignored,
# so the source is present in the build context. scripts/deploy-contracts.ts
# still writes to /deployments — rotate a registry, rebuild, and this layer
# refreshes. Gate 1 part 3 adds SKIA_DEPLOYMENTS_DIR as a config-only escape
# hatch if this layout ever changes again.
COPY deployments .next/standalone/deployments

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

EXPOSE 3000

# Single-stage on purpose: the standalone output does not trace the prisma
# CLI, so a slim runtime stage cannot create the SQLite schema. Keeping the
# full toolchain lets the container self-provision its database on every
# boot (ephemeral demo DB; add a Fly volume at /app for persistence later).
CMD bunx prisma db push && bun .next/standalone/server.js
